/* Phase 9 R5(축소): 자동 비율 찾기의 학습 1위가 검증 구간에서 무작위 비율보다 나은가 (소규모 시연).
 * bundle: node_modules/.bin/esbuild scripts/research/p720_research_ratio_overfit.ts --bundle --platform=node --format=esm --outfile=<tmp>/p720_overfit.mjs
 * usage:  node <tmp>/p720_overfit.mjs data/p720_draws.json > scripts/research/p720_ratio_overfit_report.md
 * env: K(알고리즘 수, 기본 4), N(회차당 조합, 기본 10), TRAIN(50), VALID(50), ORIGINS("150,200,250,294"), RANDOMS(200)
 *
 * 설계: 학습 구간 = cutoff 까지의 회차에서 마지막 TRAIN 회, 검증 구간 = cutoff 다음 VALID 회(겹치지 않는 원점).
 * 지표: 끝 2자리 이상 "하나라도 당첨" 회차 수의 덮기 보정 초과분 Σ(hit_t − p_t), p_t = D_2/100 (그 회차에 만든 번호 집합).
 *   귀무 아래 기대값 0. 상금 합계는 잡음이 커서 쓰지 않는다.
 * 비교: (a) 현행 최적화기 학습 1위, (b) 무작위 5% 단위 비율 RANDOMS 개의 분포, (c) 학습 최고 단독 알고리즘, (d) 균등 비율.
 */
import fs from 'node:fs';
import { PREDICTOR_PRESETS } from '../../src/p720/algorithms/registry';
import { runWalkForwardBacktest } from '../../src/p720/analytics/backtest';
import { optimizeP720RatiosAsync } from '../../src/p720/analytics/ratioOptimizer';
import type {
  PensionAlgorithmParams,
  PensionDraw,
  PredictorEnabledMap,
  PredictorId,
  PredictorWeights,
} from '../../src/p720/types/p720';
import { DEFAULT_PENSION_FILTER } from '../../src/p720/utils/pensionRules';
import { anyHitProbFromD, distinctSuffixCounts, mulberry32 } from './p720_stats';

const file = process.argv[2] ?? 'data/p720_draws.json';
const K = Number(process.env.K ?? 4);
const NCOMBO = Number(process.env.N ?? 10);
const TRAIN = Number(process.env.TRAIN ?? 50);
const VALID = Number(process.env.VALID ?? 50);
const ORIGINS = (process.env.ORIGINS ?? '150,200,250,294').split(',').map(Number);
const RANDOMS = Number(process.env.RANDOMS ?? 200);

const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { draws: PensionDraw[] };
const draws = [...raw.draws].sort((a, b) => a.round - b.round);
const PARAMS: PensionAlgorithmParams = { tolerancePct: 2.5, convergenceWindowOverride: null, emaHalfLife: 12, markovBlend: 0.7 };
const ALL_IDS = PREDICTOR_PRESETS[0] ? (Object.keys(PREDICTOR_PRESETS[0].weights) as PredictorId[]) : [];
const IDS = (['meanReversion', 'gapHazard', 'emaMomentum', 'markovSynergy', 'metaAdaptive'] as PredictorId[]).slice(0, K);

const toWE = (units: number[]): { w: PredictorWeights; e: PredictorEnabledMap } => {
  const w = Object.fromEntries(ALL_IDS.map((id) => [id, 0])) as PredictorWeights;
  const e = Object.fromEntries(ALL_IDS.map((id) => [id, false])) as PredictorEnabledMap;
  IDS.forEach((id, i) => {
    w[id] = units[i] * 5;
    e[id] = units[i] > 0;
  });
  return { w, e };
};

/** 구간(마지막 rounds 회)에서 덮기 보정 초과분과 끝 2자리 이상 당첨 회차 수. */
function evalWindow(cutoff: number, rounds: number, units: number[]): { excess: number; hitRounds: number; expected: number } {
  const { w, e } = toWE(units);
  const res = runWalkForwardBacktest({
    allDraws: draws.filter((d) => d.round <= cutoff),
    testRoundCount: rounds,
    combosPerRound: NCOMBO,
    unitMode: 'allGroupsSet',
    includeBonus: false,
    periodPreset: '1y',
    weights: w,
    enabledMap: e,
    params: PARAMS,
    filter: DEFAULT_PENSION_FILTER,
  });
  let excess = 0;
  let hitRounds = 0;
  let expected = 0;
  for (const dt of res.details) {
    const d2 = distinctSuffixCounts(dt.generatedTickets.map((t) => t.digits), 2)[1];
    const p = anyHitProbFromD(d2, 2);
    const set = new Set(dt.generatedTickets.map((t) => t.digits.slice(4).join('')));
    const hit = set.has(dt.actualDigits.slice(4).join('')) ? 1 : 0;
    excess += hit - p;
    hitRounds += hit;
    expected += p;
  }
  return { excess, hitRounds, expected };
}

const randomUnits = (rng: () => number): number[] => {
  const u = new Array(K).fill(0);
  for (let i = 0; i < 20; i += 1) u[Math.floor(rng() * K)] += 1;
  return u;
};

const out: string[] = [];
const P = (s = '') => out.push(s);
const f = (x: number, d = 2) => x.toFixed(d);
P('# 연금복권 R5 보고서 (자동 비율 찾기 학습 1위의 검증 성적, 소규모 시연)');
P();
P(`알고리즘 ${K}개(${IDS.join(', ')}), 5% 단위, 회차당 ${NCOMBO}조합(세트), 학습 ${TRAIN}회 → 검증 ${VALID}회, 겹치지 않는 원점 ${ORIGINS.join(', ')}회. 무작위 비율 ${RANDOMS}개.`);
P('지표: 끝 2자리 이상 "하나라도 당첨" 회차 수의 덮기 보정 초과분 Σ(hit−p) (귀무 기대 0). 표본이 작아 원점별 기술 통계만 낸다.');
P();
P('| 원점(cutoff) | 학습 1위 비율 | 학습 1위 학습 초과분 | **학습 1위 검증 초과분** | 무작위 비율 검증 초과분 평균(분위: 학습 1위 위치) | 학습 최고 단독 검증 | 균등 검증 | 검증 기대 당첨 회차 / 관측(1위) |');
P('|---|---|---|---|---|---|---|---|');
const firstOverall: number[] = [];
const randMeans: number[] = [];
for (const cutoff of ORIGINS) {
  const t0 = Date.now();
  const trainDraws = draws.filter((d) => d.round <= cutoff);
  const opt = await optimizeP720RatiosAsync({
    allDraws: trainDraws,
    testRoundCount: TRAIN,
    combosPerRound: NCOMBO,
    unitMode: 'allGroupsSet',
    includeBonus: false,
    periodPreset: '1y',
    params: PARAMS,
    filter: DEFAULT_PENSION_FILTER,
    selectedPredictorIds: IDS,
    skipTimeGuard: true,
  });
  if (opt.status !== 'completed' || opt.topResults.length === 0) {
    P(`| ${cutoff} | (최적화기 실패: ${opt.status}) | | | | | | |`);
    continue;
  }
  const top = opt.topResults[0];
  const topUnits = IDS.map((id) => Math.round((top.weights[id] ?? 0) / 5));
  const trainEx = evalWindow(cutoff, TRAIN, topUnits);
  const validCut = cutoff + VALID;
  const valTop = evalWindow(validCut, VALID, topUnits);

  const rng = mulberry32(31_000 + cutoff);
  const vals: number[] = [];
  for (let i = 0; i < RANDOMS; i += 1) vals.push(evalWindow(validCut, VALID, randomUnits(rng)).excess);
  vals.sort((a, b) => a - b);
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const below = vals.filter((v) => v < valTop.excess).length / vals.length;

  // 학습 최고 단독
  let bestSingle = { i: 0, ex: -Infinity };
  for (let i = 0; i < K; i += 1) {
    const u = new Array(K).fill(0);
    u[i] = 20;
    const ex = evalWindow(cutoff, TRAIN, u).hitRounds;
    if (ex > bestSingle.ex) bestSingle = { i, ex };
  }
  const su = new Array(K).fill(0);
  su[bestSingle.i] = 20;
  const valSingle = evalWindow(validCut, VALID, su);
  const valUniform = evalWindow(validCut, VALID, new Array(K).fill(20 / K));

  P(
    `| ${cutoff} | ${IDS.map((id, i) => `${id.slice(0, 4)}${topUnits[i] * 5}`).join(' ')} | ${f(trainEx.excess)} | **${f(valTop.excess)}** | ${f(mean)} (${f(below * 100, 0)}%) | ${IDS[bestSingle.i].slice(0, 4)} ${f(valSingle.excess)} | ${f(valUniform.excess)} | ${f(valTop.expected, 1)} / ${valTop.hitRounds} |`,
  );
  firstOverall.push(valTop.excess);
  randMeans.push(mean);
  console.error(`origin ${cutoff} done in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
P();
const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
P(`- 원점 평균: 학습 1위 검증 초과분 ${f(avg(firstOverall))}, 무작위 비율 평균 ${f(avg(randMeans))}.`);
P('- 해석: 학습 1위가 무작위 비율보다 일관되게 높지 않으면, 학습 구간 성적으로 비율을 고르는 것이 검증 구간에서 이득을 주지 않는다는 뜻이다(표본이 작아 작은 이득은 탐지되지 않는다). 초과분의 표준편차는 대략 √(Σp(1−p)) ≈ 1.5~2다.');
process.stdout.write(out.join('\n') + '\n');
