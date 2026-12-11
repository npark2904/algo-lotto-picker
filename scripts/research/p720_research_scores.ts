/* Phase 9 R2: 연금복권 점수 전략이 무작위보다 나은가 (자리 맞히기 순위 통계량).
 * bundle: node_modules/.bin/esbuild scripts/research/p720_research_scores.ts --bundle --platform=node --format=esm --outfile=<tmp>/p720_scores.mjs
 * usage:  node <tmp>/p720_scores.mjs data/p720_draws.json > scripts/research/p720_scores_report.md
 * 환경변수: SEEDS(무작위 점수 시드 수, 기본 200)
 *
 * 통계량(명세 R2): 회차 t, 자리 p 에서 점수 벡터 s 와 실제 숫자 a 에 대해 r = (#{s_e<s_a} + 0.5·#{e≠a, s_e=s_a})/(K-1).
 * 점수는 추첨 전에 과거만으로 정해지고 귀무 아래 a 는 균등이므로 E[r]=0.5(동점 무관), Var[r]=V_t(점수 벡터에서 계산).
 * z = Σ(r-0.5)/sqrt(ΣV_t). 인과: 회차 idx 의 점수는 draws.slice(0, idx) 만 쓴다(앱 백테스트와 같다).
 */
import fs from 'node:fs';
import { buildAdjacentDigitMatrix } from '../../src/p720/algorithms/markovSynergy';
import { PREDICTOR_LIST, evaluateCompositeFromResults } from '../../src/p720/algorithms/registry';
import { analyzeConvergence } from '../../src/p720/analytics/convergence';
import { filterDrawsByPeriod } from '../../src/p720/analytics/frequency';
import type {
  PensionAlgorithmParams,
  PensionDraw,
  PredictorEnabledMap,
  PredictorId,
  PredictorResult,
  PredictorWeights,
} from '../../src/p720/types/p720';
import { DEFAULT_PERSONAL_INPUT } from '../../src/p720/utils/personalInput';
import {
  holmAdjust,
  mulberry32,
  normalQuantile,
  quantile,
  rankStatTable,
  twoSidedP,
} from './p720_stats';

const file = process.argv[2] ?? 'data/p720_draws.json';
const SEEDS = Number(process.env.SEEDS ?? 200);
const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { draws: PensionDraw[] };
const draws = [...raw.draws].sort((a, b) => a.round - b.round);
const N = draws.length;
const minHistory = Math.min(80, Math.max(30, Math.floor(N * 0.25)));
const T = N - minHistory;

const PARAMS: PensionAlgorithmParams = {
  tolerancePct: 2.5,
  convergenceWindowOverride: null,
  emaHalfLife: 12,
  markovBlend: 0.7,
};

const STAT_IDS: PredictorId[] = ['meanReversion', 'gapHazard', 'emaMomentum', 'markovSynergy', 'metaAdaptive'];
const PERIODS = ['1y', 'all'] as const;

interface Acc {
  /** 자리별 Σ(r-0.5), ΣV (자리 0..5) */
  d: number[];
  v: number[];
  /** 조 슬롯 */
  gd: number;
  gv: number;
  /** 생성기처럼 오른쪽 숫자를 실제 값으로 넣은 조건부 점수(자리 0..4) */
  cd: number[];
  cv: number[];
  n: number;
}
const newAcc = (): Acc => ({ d: new Array(6).fill(0), v: new Array(6).fill(0), gd: 0, gv: 0, cd: new Array(5).fill(0), cv: new Array(5).fill(0), n: 0 });

function digitsToArr(rec: Record<number, number>): number[] {
  return Array.from({ length: 10 }, (_, d) => rec[d] ?? 50);
}
function groupToArr(rec: Record<number, number>): number[] {
  return [1, 2, 3, 4, 5].map((g) => rec[g] ?? 50);
}

function accumulate(acc: Acc, target: PensionDraw, result: Pick<PredictorResult, 'scores'>, adj: Float64Array[][] | null): void {
  for (let pos = 0; pos < 6; pos += 1) {
    const s = digitsToArr(result.scores.digits[pos]);
    const { r, variance } = rankStatTable(s);
    acc.d[pos] += r[target.digits[pos]] - 0.5;
    acc.v[pos] += variance;
    if (pos < 5 && adj) {
      const right = target.digits[pos + 1];
      const s2 = s.map((x, d) => x + (adj[pos][d][right] - 1) * 12);
      const t2 = rankStatTable(s2);
      acc.cd[pos] += t2.r[target.digits[pos]] - 0.5;
      acc.cv[pos] += t2.variance;
    } else if (pos < 5) {
      acc.cd[pos] += r[target.digits[pos]] - 0.5;
      acc.cv[pos] += variance;
    }
  }
  const g = rankStatTable(groupToArr(result.scores.group));
  acc.gd += g.r[target.group - 1] - 0.5;
  acc.gv += g.variance;
  acc.n += 1;
}

const sum = (a: number[], idx: number[]): number => idx.reduce((s, i) => s + a[i], 0);
const zOf = (delta: number, v: number): number => (v > 0 ? delta / Math.sqrt(v) : 0);

type Key = string; // `${period}|${alg}`
const accs = new Map<Key, Acc>();
const getAcc = (k: Key): Acc => {
  let a = accs.get(k);
  if (!a) {
    a = newAcc();
    accs.set(k, a);
  }
  return a;
};

const COMPOSITE_W: PredictorWeights = { meanReversion: 35, gapHazard: 25, emaMomentum: 15, markovSynergy: 15, metaAdaptive: 0, personalCondenser: 0 };
const COMPOSITE_E: PredictorEnabledMap = { meanReversion: true, gapHazard: true, emaMomentum: true, markovSynergy: true, metaAdaptive: false, personalCondenser: false };
const predictors = new Map(PREDICTOR_LIST.map((p) => [p.id, p]));

const t0 = Date.now();
for (let idx = minHistory; idx < N; idx += 1) {
  const target = draws[idx];
  const history = draws.slice(0, idx); // 엄격한 인과
  const conv = analyzeConvergence(history, false, PARAMS.tolerancePct, PARAMS.convergenceWindowOverride);
  const adj = buildAdjacentDigitMatrix(history, false);
  for (const period of PERIODS) {
    const filtered = filterDrawsByPeriod(history, { preset: period });
    const ctx = {
      allDraws: history,
      filteredDraws: filtered,
      includeBonus: false,
      convergence: conv,
      personalInput: { ...DEFAULT_PERSONAL_INPUT, enabled: false },
      personalLuck: null,
      params: PARAMS,
    };
    const results: Partial<Record<PredictorId, PredictorResult>> = {};
    for (const id of STAT_IDS) {
      const res = predictors.get(id)!.evaluate(ctx);
      results[id] = res;
      accumulate(getAcc(`${period}|${id}`), target, res, adj);
    }
    const comp = evaluateCompositeFromResults(results, COMPOSITE_W, COMPOSITE_E);
    accumulate(getAcc(`${period}|balanced(통계4종)`), target, { scores: comp.compositeScores } as Pick<PredictorResult, 'scores'>, adj);
  }
}
const elapsed = (Date.now() - t0) / 1000;

// ───────── 무작위 점수 경험적 밴드 (귀무가 정확하므로 확인용) ─────────
const randZ: number[] = [];
const randLast3: number[] = [];
for (let seed = 1; seed <= SEEDS; seed += 1) {
  const rng = mulberry32(900_000 + seed);
  let dAll = 0;
  let vAll = 0;
  let d3 = 0;
  let v3 = 0;
  for (let idx = minHistory; idx < N; idx += 1) {
    for (let pos = 0; pos < 6; pos += 1) {
      const s = Array.from({ length: 10 }, () => rng());
      const { r, variance } = rankStatTable(s);
      const dd = r[draws[idx].digits[pos]] - 0.5;
      dAll += dd;
      vAll += variance;
      if (pos >= 3) {
        d3 += dd;
        v3 += variance;
      }
    }
  }
  randZ.push(zOf(dAll, vAll));
  randLast3.push(zOf(d3, v3));
}
randZ.sort((a, b) => a - b);
randLast3.sort((a, b) => a - b);
const sdOf = (a: number[]): number => {
  const m = a.reduce((x, y) => x + y, 0) / a.length;
  return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / (a.length - 1));
};

// ───────── 보고서 ─────────
const out: string[] = [];
const P = (s = '') => out.push(s);
const f = (x: number, d = 3) => x.toFixed(d);

P('# 연금복권 R2 보고서 (점수 전략 대 무작위, 자리 맞히기 순위 통계량)');
P();
P(`입력 ${N}회, 최소 이력 ${minHistory}회, 평가 ${T}회(${draws[minHistory].round}~${draws[N - 1].round}회). 계산 ${elapsed.toFixed(1)}초. 참고 기간 1y(앱 기본)가 1차, all(전체 이력)은 2차.`);
P('통계량: r = 실제 숫자의 점수 순위(0~1, 동점은 반). 귀무 평균 0.5, 분산은 점수 벡터에서 정확히 계산. z = Σ(r−0.5)/√ΣV (양측).');
P();

const primaryIds = STAT_IDS;
const primaryP = primaryIds.map((id) => {
  const a = getAcc(`1y|${id}`);
  return twoSidedP(zOf(sum(a.d, [0, 1, 2, 3, 4, 5]), sum(a.v, [0, 1, 2, 3, 4, 5])));
});
const primaryAdj = holmAdjust(primaryP);

P('## 1차 검정: 6자리 합산 (참고 기간 1y, 단독 100%)');
P();
P('| 알고리즘 | 평균 r−0.5 | z | p(양측) | Holm p(5개) |');
P('|---|---|---|---|---|');
primaryIds.forEach((id, i) => {
  const a = getAcc(`1y|${id}`);
  const dl = sum(a.d, [0, 1, 2, 3, 4, 5]);
  const vl = sum(a.v, [0, 1, 2, 3, 4, 5]);
  P(`| ${id} | ${f(dl / (6 * a.n), 4)} | ${f(zOf(dl, vl), 2)} | ${f(primaryP[i], 4)} | ${f(primaryAdj[i], 4)} |`);
});
P();

P('## 2차(탐색적, 보정 없음)');
P();
P('각 칸은 z (p). |z|>1.96 인 칸에 *표.');
P();
const header = ['기간|알고리즘', '6자리', '끝 3자리', '자리1', '자리2', '자리3', '자리4', '자리5', '자리6(끝)', '조', '조건부 5자리', '조건부 자리5|6'];
P(`| ${header.join(' | ')} |`);
P(`|${header.map(() => '---').join('|')}|`);
const cell = (z: number) => `${f(z, 2)}${Math.abs(z) > 1.96 ? '*' : ''} (${f(twoSidedP(z), 3)})`;
for (const period of PERIODS) {
  for (const id of [...STAT_IDS, 'balanced(통계4종)']) {
    const a = getAcc(`${period}|${id}`);
    const cells = [
      cell(zOf(sum(a.d, [0, 1, 2, 3, 4, 5]), sum(a.v, [0, 1, 2, 3, 4, 5]))),
      cell(zOf(sum(a.d, [3, 4, 5]), sum(a.v, [3, 4, 5]))),
      ...[0, 1, 2, 3, 4, 5].map((p) => cell(zOf(a.d[p], a.v[p]))),
      cell(zOf(a.gd, a.gv)),
      cell(zOf(sum(a.cd, [0, 1, 2, 3, 4]), sum(a.cv, [0, 1, 2, 3, 4]))),
      cell(zOf(a.cd[4], a.cv[4])),
    ];
    P(`| ${period}|${id} | ${cells.join(' | ')} |`);
  }
}
P();
const tests2 = PERIODS.length * (STAT_IDS.length + 1) * 11;
P(`2차 검정은 ${tests2}개라 우연히 |z|>1.96 인 칸이 약 ${(tests2 * 0.05).toFixed(0)}개 나오는 것이 정상이다(서로 상관이 있다).`);
P();

P('## 무작위 점수 경험적 밴드 (확인용)');
P();
P(`무작위 점수 ${SEEDS}시드로 6자리 합산 z 를 구했다. 귀무가 정확하면 표준정규다.`);
P(`- 6자리 z: 평균 ${f(randZ.reduce((a, b) => a + b, 0) / randZ.length, 3)}, 표준편차 ${f(sdOf(randZ), 3)}, 2.5%/50%/97.5% 분위수 ${f(quantile(randZ, 0.025), 2)} / ${f(quantile(randZ, 0.5), 2)} / ${f(quantile(randZ, 0.975), 2)}, |z|>1.96 비율 ${(randZ.filter((z) => Math.abs(z) > 1.96).length / randZ.length * 100).toFixed(1)}%`);
P(`- 끝 3자리 z: 표준편차 ${f(sdOf(randLast3), 3)}, 분위수 ${f(quantile(randLast3, 0.025), 2)} / ${f(quantile(randLast3, 0.5), 2)} / ${f(quantile(randLast3, 0.975), 2)}`);
P();

P('## 검정력 (탐지 가능한 최소 효과)');
P();
{
  const a = getAcc('1y|meanReversion');
  const vAll = sum(a.v, [0, 1, 2, 3, 4, 5]);
  const v3 = sum(a.v, [3, 4, 5]);
  const v1 = a.v[5];
  const zA = normalQuantile(1 - 0.05 / (2 * 5)); // Holm 첫 단계(5개), 양측
  const z80 = normalQuantile(0.8);
  P(`회차 ${T}개, 실제 점수 벡터의 분산 사용(meanReversion 기준). Holm 첫 단계 α=0.05/5(양측) z=${f(zA, 3)}, 검정력 80% z=${f(z80, 3)}.`);
  P();
  P('| 합산 범위 | 평균 r의 표준오차 | 80% 검정력 최소 이동량 Δ | "1위 숫자 적중률" 환산(10% →) |');
  P('|---|---|---|---|');
  for (const [name, v, cnt] of [['자리 1개(끝자리)', v1, T], ['끝 3자리', v3, 3 * T], ['6자리', vAll, 6 * T]] as const) {
    const se = Math.sqrt(v) / cnt;
    const delta = (zA + z80) * se;
    P(`| ${name} | ${f(se, 4)} | ${f(delta, 4)} | ${(10 + (delta * 9 / 5) * 100).toFixed(1)}% |`);
  }
  P();
  P('Δ 는 평균 r(귀무 0.5)의 이동량이다. "1위 숫자만 δ 더 나온다"는 대안에서 Δ = δ×5/9.');
}
P();
P('## 해석 규칙');
P('- 1차 가족(5개)의 Holm p 가 모두 0.05 이상이면 "무작위와 구별되지 않았다"고만 쓴다. 효과가 없다는 증명이 아니다.');
P('- 위 검정력보다 작은 효과는 이 표본(344회)으로 탐지할 수 없다.');
process.stdout.write(out.join('\n') + '\n');
