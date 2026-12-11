/* Benchmark: "자동 전략 찾기" (optimizeLottoRatiosAsync) on the real history, single thread.
 * Phase 7 item 1: baseline phase times, candidate counts, per-algorithm precompute cost and how
 * many distinct spread pools (= real arrangements) the candidate ratios produce per round.
 * Read-only against the project; prints a report to stdout.
 * bundle: node_modules/.bin/esbuild scripts/research/ratio_search_bench.ts --bundle --platform=node --format=esm --outfile=<tmp>/bench.mjs
 * usage:  node <tmp>/bench.mjs data/lotto_draws.json
 * env: CASES (default "5:5,5:30,6:5,6:30,7:5,7:30" = K:games), POOL (28), TRAIN (50), VALID (30)
 * Node numbers are for finding the bottleneck; they are not comparable with in-browser timings.
 */
import fs from 'node:fs';
import { PREDICTOR_LIST } from '../../src/algorithms/registry';
import {
  generateCoarseTenPctVectors,
  generateFivePctVectors,
  countFivePctSimplexCombos,
  optimizeLottoRatiosAsync,
  type RatioOptimizerPhase,
} from '../../src/analytics/ratioOptimizer';
import { analyzeConvergence } from '../../src/analytics/convergence';
import { filterDrawsByPeriod } from '../../src/analytics/frequency';
import { DEFAULT_PARAMS } from '../../src/utils/defaults';
import { DEFAULT_COMBINATION_FILTER } from '../../src/utils/combinatorics';
import { normalizePurchasePlan } from '../../src/utils/purchasePlan';
import type { LottoDraw, PersonalCondenserInput, PredictorId } from '../../src/types/lotto';

const DATA_PATH = process.argv[2];
const CASES = (process.env.CASES ?? '5:5,5:30,6:5,6:30,7:5,7:30').split(',').map((c) => {
  const [k, g] = c.split(':').map(Number);
  return { k, games: g };
});
const POOL = Number(process.env.POOL ?? 28);
const TRAIN = Number(process.env.TRAIN ?? 50);
const VALID = Number(process.env.VALID ?? 30);

const payload = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
const allDraws: LottoDraw[] = [...payload.draws].sort((a: LottoDraw, b: LottoDraw) => a.round - b.round);
const latest = allDraws[allDraws.length - 1].round;
const cutoff = latest - VALID;
const scoped = allDraws.filter((d) => d.round <= cutoff);

// K=5: the default selection without step-1 marks; 6 and 7 add the two newer algorithms
const BASE: PredictorId[] = ['meanReversion', 'gapHazard', 'emaMomentum', 'markovSynergy', 'hurstSpectral'];
const idsFor = (k: number): PredictorId[] =>
  [...BASE, 'windowRule' as PredictorId, 'analogSegment' as PredictorId].slice(0, k);

const NO_PERSONAL: PersonalCondenserInput = {
  enabled: false,
  groupA: [],
  groupB: [],
  excluded: [],
  pickMinA: 1,
  pickMaxA: 2,
  pickMinB: 1,
  pickMaxB: 2,
  condensedLines: 0,
  hedgeLines: 5,
};

function planFor(games: number) {
  const slips = Array.from({ length: Math.ceil(games / 5) }, (_, i) => ({
    id: `slip-${i + 1}`,
    rows: ['A', 'B', 'C', 'D', 'E'].slice(0, Math.min(5, games - i * 5)),
  }));
  const plan = normalizePurchasePlan({ slips, arrangement: { mode: 'spread', poolSize: POOL } });
  const total = plan.slips.reduce((a, s) => a + s.rows.length, 0);
  if (total !== games || plan.arrangement?.mode !== 'spread' || plan.arrangement.poolSize !== POOL) {
    throw new Error(`plan mismatch: ${total} games, ${JSON.stringify(plan.arrangement)}`);
  }
  return plan;
}

/** Same per-round inputs as the optimizer's precompute (no step-1 marks). */
function precompute(ids: PredictorId[]) {
  const startIdx = scoped.length - TRAIN;
  const perAlgoMs = new Map<PredictorId, number>(ids.map((id) => [id, 0]));
  const rounds: Float64Array[][] = [];
  for (let r = 0; r < TRAIN; r += 1) {
    const history = scoped.slice(0, startIdx + r);
    const ctx = {
      allDraws: history,
      filteredDraws: filterDrawsByPeriod(history, { preset: '1y' }),
      includeBonus: false,
      convergence: ids.includes('meanReversion')
        ? analyzeConvergence(history, false, DEFAULT_PARAMS.tolerancePct, DEFAULT_PARAMS.convergenceWindowOverride)
        : analyzeConvergence([], false, DEFAULT_PARAMS.tolerancePct, null),
      personalInput: NO_PERSONAL,
      personalLuck: null,
      params: DEFAULT_PARAMS,
    };
    rounds.push(
      ids.map((id) => {
        const pred = PREDICTOR_LIST.find((p) => p.id === id)!;
        const t0 = performance.now();
        const res = pred.evaluate(ctx);
        perAlgoMs.set(id, perAlgoMs.get(id)! + performance.now() - t0);
        const arr = new Float64Array(46);
        for (let n = 1; n <= 45; n += 1) arr[n] = res.scores[n] ?? 50;
        return arr;
      }),
    );
  }
  return { rounds, perAlgoMs };
}

/** Distinct top-POOL sets per round over the vectors the search evaluates (first pass only for zoom). */
function distinctPools(k: number, rounds: Float64Array[][]) {
  const vecs = countFivePctSimplexCombos(k) <= 20_000 ? generateFivePctVectors(k) : generateCoarseTenPctVectors(k, 4);
  const perRound: number[] = [];
  for (const raw of rounds) {
    const keys = new Set<string>();
    for (const vec of vecs) {
      const s = new Array<number>(46).fill(0);
      for (let n = 1; n <= 45; n += 1) {
        let w = 0;
        for (let i = 0; i < k; i += 1) if (vec[i] > 0) w += raw[i][n] * vec[i];
        s[n] = Number((w / 100).toFixed(6));
      }
      const order = Array.from({ length: 45 }, (_, i) => i + 1).sort((a, b) => {
        const d = s[b] - s[a];
        return Math.abs(d) > 1e-9 ? d : a - b;
      });
      keys.add(order.slice(0, POOL).sort((a, b) => a - b).join('.'));
    }
    perRound.push(keys.size);
  }
  perRound.sort((a, b) => a - b);
  const avg = perRound.reduce((a, b) => a + b, 0) / perRound.length;
  return { vectors: vecs.length, avg, median: perRound[Math.floor(perRound.length / 2)], max: perRound[perRound.length - 1] };
}

async function runCase(k: number, games: number) {
  const ids = idsFor(k);
  const plan = planFor(games);
  const phaseMs: Partial<Record<RatioOptimizerPhase, number>> = {};
  let phase: RatioOptimizerPhase | null = null;
  let tPhase = performance.now();
  const t0 = tPhase;
  const out = await optimizeLottoRatiosAsync(
    {
      allDraws: scoped,
      testRoundCount: TRAIN,
      gamesPerRound: games,
      includeBonus: false,
      periodPreset: '1y',
      params: { ...DEFAULT_PARAMS },
      filter: { ...DEFAULT_COMBINATION_FILTER },
      personalInput: NO_PERSONAL,
      manualPickHistory: [],
      selectedPredictorIds: ids,
      purchasePlan: plan,
    },
    (p) => {
      if (p.phase !== phase) {
        const now = performance.now();
        if (phase) phaseMs[phase] = (phaseMs[phase] ?? 0) + now - tPhase;
        phase = p.phase;
        tPhase = now;
      }
    },
  );
  const end = performance.now();
  if (phase) phaseMs[phase] = (phaseMs[phase] ?? 0) + end - tPhase;
  if (out.status !== 'completed') throw new Error(`status ${out.status}`);
  const top = out.topResults[0];
  return {
    totalMs: end - t0,
    phaseMs,
    mode: out.mode,
    evaluated: out.evaluatedCount,
    top: `${top.summaryParts.map((s) => `${s.label} ${s.weight}`).join(' · ')} → ${top.backtestResult.hitRounds}/${top.backtestResult.testedRounds}`,
  };
}

const fmt = (ms: number | undefined) => (ms === undefined ? '-' : `${(ms / 1000).toFixed(2)}s`);

async function main() {
  console.log(`# 자동 전략 찾기 기준 측정 (Node ${process.version}, 단일 스레드)`);
  console.log(`데이터 1~${latest}회, 학습 ${cutoff - TRAIN + 1}~${cutoff}회(${TRAIN}회), 분산 배치 후보 ${POOL}개, 참고 기간 1y, 마킹 없음\n`);

  console.log('## 알고리즘별 사전 계산 시간 (학습 50회 합계)');
  const pre = precompute(idsFor(7));
  for (const [id, ms] of pre.perAlgoMs) console.log(`- ${id}: ${fmt(ms)}`);
  console.log('');

  console.log('## 회차당 서로 다른 후보 번호 집합 수 (= 실제 배치 계산 수, 1차 탐색 벡터 기준)');
  for (const k of [5, 6, 7]) {
    const d = distinctPools(k, pre.rounds.map((r) => r.slice(0, k)));
    console.log(`- K=${k}: 벡터 ${d.vectors}개 → 회차당 평균 ${d.avg.toFixed(0)}개, 중앙값 ${d.median}, 최대 ${d.max} (캐시 적중률 약 ${(100 * (1 - d.avg / d.vectors)).toFixed(1)}%)`);
  }
  console.log('');

  console.log('## 전체 실행');
  console.log('| K | 게임 | 모드 | 평가 후보 | 사전 계산 | 탐색 | 상위 10 재채점 | 합계 | 1순위 (학습 당첨 회차) |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const c of CASES) {
    const r = await runCase(c.k, c.games);
    console.log(
      `| ${c.k} | ${c.games} | ${r.mode} | ${r.evaluated.toLocaleString()} | ${fmt(r.phaseMs.precompute)} | ${fmt(r.phaseMs.search)} | ${fmt(r.phaseMs.validate)} | ${fmt(r.totalMs)} | ${r.top} |`,
    );
  }
}

void main();
