/* Phase 9 R3(끝자리 덮기: 현재 생성기 대 이론 최대값) + R4(종단 간 정확 검정, 구현 점검).
 * bundle: node_modules/.bin/esbuild scripts/research/p720_research_arrangement.ts --bundle --platform=node --format=esm --outfile=<tmp>/p720_arr.mjs
 * usage:  node <tmp>/p720_arr.mjs data/p720_draws.json > scripts/research/p720_arrangement_report.md
 * 환경변수: SEEDS(무작위 점수 시드 수, 기본 8), NS(장 수 목록, 기본 5,10,15,20,30,50,100)
 *
 * 핵심 식: 구매 번호 n개에서 끝 k자리 이상이 하나라도 일치할 확률 = D_k / 10^k (D_k = 서로 다른 끝 k자리 개수).
 * 생성은 앱과 같은 generatePensionTickets(samplingMode 'top')를 쓰고, 회차 t 의 점수는 t-1 까지의 자료만 쓴다.
 * 점수 평가는 회차·전략마다 한 번만 계산해 장 수·설정 사이에 재사용한다(앱 백테스트와 같은 평가 함수).
 */
import fs from 'node:fs';
import { buildAdjacentDigitMatrix } from '../../src/p720/algorithms/markovSynergy';
import { PREDICTOR_LIST, PREDICTOR_PRESETS, evaluateComposite, evaluateCompositeFromResults } from '../../src/p720/algorithms/registry';
import { generatePensionTickets } from '../../src/p720/algorithms/ticketGenerator';
import { runWalkForwardBacktest } from '../../src/p720/analytics/backtest';
import { analyzeConvergence } from '../../src/p720/analytics/convergence';
import { filterDrawsByPeriod } from '../../src/p720/analytics/frequency';
import type {
  CompositeEvaluation,
  PensionAlgorithmParams,
  PensionDraw,
  PensionFilterConfig,
  PredictorEnabledMap,
  PredictorId,
  PredictorResult,
  PredictorWeights,
  PurchasePlan,
  PurchaseSlotPlan,
} from '../../src/p720/types/p720';
import { DEFAULT_PENSION_FILTER } from '../../src/p720/utils/pensionRules';
import { DEFAULT_PERSONAL_INPUT } from '../../src/p720/utils/personalInput';
import { anyHitProbFromD, distinctSuffixCounts, mulberry32, poissonBinomialPmf, poissonBinomialUpperTail } from './p720_stats';

const file = process.argv[2] ?? 'data/p720_draws.json';
const SEEDS = Number(process.env.SEEDS ?? 8);
const NS = (process.env.NS ?? '5,10,15,20,30,50,100').split(',').map(Number);
const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { draws: PensionDraw[] };
const draws = [...raw.draws].sort((a, b) => a.round - b.round);
const N = draws.length;
const minHistory = Math.min(80, Math.max(30, Math.floor(N * 0.25)));
const T = N - minHistory;

const PARAMS: PensionAlgorithmParams = { tolerancePct: 2.5, convergenceWindowOverride: null, emaHalfLife: 12, markovBlend: 0.7 };
const ALL_IDS = PREDICTOR_LIST.map((p) => p.id) as PredictorId[];
const zeroW = (): PredictorWeights => Object.fromEntries(ALL_IDS.map((id) => [id, 0])) as PredictorWeights;
const offE = (): PredictorEnabledMap => Object.fromEntries(ALL_IDS.map((id) => [id, false])) as PredictorEnabledMap;
const FILTER_ON: PensionFilterConfig = { ...DEFAULT_PENSION_FILTER };
const FILTER_OFF: PensionFilterConfig = { ...DEFAULT_PENSION_FILTER, enabled: false };

// ───────── 구매 계획 ─────────
interface Scenario {
  id: string;
  label: string;
  mode: 'allGroupsSet' | 'singleTicket';
  filter: PensionFilterConfig;
  /** 자리 6(끝자리)에서 제외할 숫자 */
  excludeLast?: number[];
}
function makePlan(n: number, sc: Scenario): PurchasePlan {
  const slots: PurchaseSlotPlan[] = [];
  let left = n;
  let i = 1;
  while (left > 0) {
    const c = Math.min(10, left);
    const slot: PurchaseSlotPlan = { id: `slot-${i}`, mode: sc.mode, count: c, allowSameNumbersWithOtherSets: false };
    if (sc.excludeLast && sc.excludeLast.length > 0) slot.excludedByPos = [[], [], [], [], [], [...sc.excludeLast]];
    slots.push(slot);
    left -= c;
    i += 1;
  }
  return { slots };
}
/** 제약이 있을 때 D_k 최댓값 = min(n, 끝 k자리 허용 조합 수). */
function maxD(n: number, k: number, sc: Scenario): number {
  const lastAllowed = 10 - (sc.excludeLast?.length ?? 0);
  const combos = lastAllowed * Math.pow(10, k - 1);
  return Math.min(n, combos);
}

// ───────── 전략별 회차 평가 ─────────
type StrategyKey = string;
interface Strategy {
  key: StrategyKey;
  label: string;
  random: boolean;
  weights?: PredictorWeights;
  enabled?: PredictorEnabledMap;
}
const single = (id: PredictorId): Strategy => {
  const w = zeroW();
  w[id] = 100;
  const e = offE();
  e[id] = true;
  return { key: `only-${id}`, label: `${id} 단독`, random: false, weights: w, enabled: e };
};
const balancedPreset = PREDICTOR_PRESETS.find((p) => p.id === 'balanced')!;
const balancedStat: Strategy = {
  key: 'balanced-stat',
  label: 'balanced(통계 4종, 직감 번호 없음)',
  random: false,
  weights: { ...balancedPreset.weights, personalCondenser: 0 },
  enabled: { ...balancedPreset.enabled, personalCondenser: false },
};
const STRATEGIES: Strategy[] = [
  { key: 'random', label: `무작위 점수(${SEEDS}시드)`, random: true },
  single('meanReversion'),
  single('gapHazard'),
  single('emaMomentum'),
  single('markovSynergy'),
  single('metaAdaptive'),
  balancedStat,
];

const predictors = new Map(PREDICTOR_LIST.map((p) => [p.id, p]));
const evalCache = new Map<string, CompositeEvaluation>(); // `${key}|${idx}`
const historyAdjCache = new Map<number, true>();
function getEval(st: Strategy, idx: number): CompositeEvaluation {
  const ck = `${st.key}|${idx}`;
  const hit = evalCache.get(ck);
  if (hit) return hit;
  const history = draws.slice(0, idx);
  const conv = analyzeConvergence(history, false, PARAMS.tolerancePct, PARAMS.convergenceWindowOverride);
  const ctx = {
    allDraws: history,
    filteredDraws: filterDrawsByPeriod(history, { preset: '1y' }),
    includeBonus: false,
    convergence: conv,
    personalInput: { ...DEFAULT_PERSONAL_INPUT, enabled: false },
    personalLuck: null,
    params: PARAMS,
  };
  const ev = evaluateComposite(ctx, st.weights!, st.enabled!, { skipDisabled: true });
  evalCache.set(ck, ev);
  historyAdjCache.set(idx, true);
  return ev;
}
function randomEval(rng: () => number): CompositeEvaluation {
  const mk = () => Object.fromEntries(Array.from({ length: 10 }, (_, d) => [d, rng() * 100])) as Record<number, number>;
  const group = Object.fromEntries([1, 2, 3, 4, 5].map((g) => [g, rng() * 100])) as Record<number, number>;
  const fake = { scores: { group, digits: [mk(), mk(), mk(), mk(), mk(), mk()] } } as unknown as PredictorResult;
  const w = zeroW();
  w.meanReversion = 100;
  const e = offE();
  e.meanReversion = true;
  return evaluateCompositeFromResults({ meanReversion: fake }, w, e);
}

// ───────── 측정 ─────────
interface Agg {
  rounds: number;
  sumD: number[]; // k=1..3
  sumProb: number[]; // 실현 하나라도 당첨 확률 합
  sumMaxProb: number[];
  d1Below: number;
  d2Below: number;
  d3Below: number;
  perRound: { p: number[]; hit: number[] }[]; // R4용 (k=1..3)
}
const newAgg = (): Agg => ({ rounds: 0, sumD: [0, 0, 0], sumProb: [0, 0, 0], sumMaxProb: [0, 0, 0], d1Below: 0, d2Below: 0, d3Below: 0, perRound: [] });

function recordRound(agg: Agg, tickets: readonly (readonly number[])[], actual: PensionDraw, n: number, sc: Scenario): void {
  const d = distinctSuffixCounts(tickets, 3);
  const hit: number[] = [];
  const p: number[] = [];
  for (let k = 1; k <= 3; k += 1) {
    const dk = d[k - 1];
    const mx = maxD(n, k, sc);
    agg.sumD[k - 1] += dk;
    agg.sumProb[k - 1] += anyHitProbFromD(dk, k);
    agg.sumMaxProb[k - 1] += anyHitProbFromD(mx, k);
    p.push(anyHitProbFromD(dk, k));
    const suffixes = new Set(tickets.map((t) => t.slice(6 - k).join('')));
    hit.push(suffixes.has(actual.digits.slice(6 - k).join('')) ? 1 : 0);
  }
  if (d[0] < maxD(n, 1, sc)) agg.d1Below += 1;
  if (d[1] < maxD(n, 2, sc)) agg.d2Below += 1;
  if (d[2] < maxD(n, 3, sc)) agg.d3Below += 1;
  agg.rounds += 1;
  agg.perRound.push({ p, hit });
}

function runScenario(sc: Scenario, st: Strategy, n: number): Agg {
  const agg = newAgg();
  const plan = makePlan(n, sc);
  const seeds = st.random ? SEEDS : 1;
  for (let s = 1; s <= seeds; s += 1) {
    for (let idx = minHistory; idx < N; idx += 1) {
      const target = draws[idx];
      const history = draws.slice(0, idx);
      const rng = st.random ? mulberry32(5_000_000 + s * 1000 + idx) : mulberry32(Math.imul(target.round, 1103515245) ^ 0x517cc1b7);
      const ev = st.random ? randomEval(rng) : getEval(st, idx);
      const genRng = mulberry32(Math.imul(target.round, 1103515245) ^ 0x517cc1b7);
      const tickets = generatePensionTickets(ev, { ...DEFAULT_PERSONAL_INPUT, enabled: false }, sc.filter, {
        samplingMode: 'top',
        rng: genRng,
        drawsForSynergy: history,
        includeBonus: false,
        purchasePlan: plan,
      });
      recordRound(agg, tickets.map((t) => t.digits), target, n, sc);
    }
  }
  return agg;
}

const out: string[] = [];
const P = (s = '') => out.push(s);
const f = (x: number, d = 2) => x.toFixed(d);
const pc = (x: number, d = 2) => `${(x * 100).toFixed(d)}%`;

P('# 연금복권 R3·R4 보고서 (끝자리 덮기: 현재 생성기 대 이론 최대값)');
P();
P(`입력 ${N}회, 평가 ${T}회(${draws[minHistory].round}~${draws[N - 1].round}회), 참고 기간 1y, 생성은 앱과 같은 \`generatePensionTickets\`(top 모드). 장 수 n: ${NS.join(', ')}.`);
P('값은 회차 평균이다. "부족분"은 이론 최대값 − 실현 값의 하나라도 당첨 확률(%p). n≤10 구성은 한 항목, 그 이상은 항목당 10개씩 여러 항목(같은 번호 허용 끔).');
P();
P('- D_k: 서로 다른 끝 k자리 개수. 하나라도 당첨될 확률(끝 k자리 이상) = D_k/10^k (정확).');
P('- D1<최대, D2<최대: 해당 장 수에서 D_1(또는 D_2)이 최대값보다 작았던 회차 비율.');
P();

const SCENARIOS: Scenario[] = [
  { id: 'S1', label: 'S1 기본(필터 켬, 제약 없음, 세트)', mode: 'allGroupsSet', filter: FILTER_ON },
  { id: 'S2', label: 'S2 필터 끔(세트)', mode: 'allGroupsSet', filter: FILTER_OFF },
  { id: 'S3', label: 'S3 끝자리 0·1·2 제외(필터 켬, 세트)', mode: 'allGroupsSet', filter: FILTER_ON, excludeLast: [0, 1, 2] },
  { id: 'S4', label: 'S4 낱장 모드(필터 켬)', mode: 'singleTicket', filter: FILTER_ON },
];
const strategiesFor = (sc: Scenario): Strategy[] => (sc.id === 'S1' ? STRATEGIES : STRATEGIES.filter((s) => s.key === 'random' || s.key === 'balanced-stat'));
const nsFor = (sc: Scenario): number[] => (sc.id === 'S1' ? NS : NS.filter((n) => [5, 10, 20, 50].includes(n)));

interface R4Row { scenario: string; strategy: string; n: number; agg: Agg }
const r4rows: R4Row[] = [];
const summaryBelow: { scenario: string; strategy: string; n: number; d1: number; d2: number; k1: number; k2: number; k3: number }[] = [];

for (const sc of SCENARIOS) {
  P(`## ${sc.label}`);
  P();
  P('| 전략 | n | D1 평균(최대) | D2 평균(최대) | D3 평균(최대) | 끝1자리 부족분 | 끝2자리 부족분 | 끝3자리 부족분 | D1<최대 회차 | D2<최대 회차 |');
  P('|---|---|---|---|---|---|---|---|---|---|');
  for (const st of strategiesFor(sc)) {
    for (const n of nsFor(sc)) {
      const agg = runScenario(sc, st, n);
      const r = agg.rounds;
      const mean = (a: number[]) => a.map((v) => v / r);
      const d = mean(agg.sumD);
      const pr = mean(agg.sumProb);
      const mp = mean(agg.sumMaxProb);
      P(
        `| ${st.label} | ${n} | ${f(d[0])} (${maxD(n, 1, sc)}) | ${f(d[1])} (${maxD(n, 2, sc)}) | ${f(d[2])} (${maxD(n, 3, sc)}) | ${f((mp[0] - pr[0]) * 100, 2)}%p | ${f((mp[1] - pr[1]) * 100, 3)}%p | ${f((mp[2] - pr[2]) * 100, 3)}%p | ${pc(agg.d1Below / r, 1)} | ${pc(agg.d2Below / r, 1)} |`,
      );
      summaryBelow.push({ scenario: sc.id, strategy: st.label, n, d1: agg.d1Below / r, d2: agg.d2Below / r, k1: (mp[0] - pr[0]) * 100, k2: (mp[1] - pr[1]) * 100, k3: (mp[2] - pr[2]) * 100 });
      if (sc.id === 'S1' && !st.random) r4rows.push({ scenario: sc.id, strategy: st.label, n, agg });
    }
  }
  P();
}

// 마스크가 자리를 고정한 티켓은 그 숫자만 쓸 수 있다. 그 제약 안에서 서로 다른 끝 k자리가 최대 몇 개 가능한지(이분 매칭).
function maxDistinctWithMask(tickets: { digits: number[]; masked: number[] }[], k: 1 | 2): number {
  const all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const opts = tickets.map((t) => {
    const o5 = t.masked.includes(5) ? [t.digits[5]] : all;
    if (k === 1) return o5;
    const o4 = t.masked.includes(4) ? [t.digits[4]] : all;
    const out: number[] = [];
    for (const a of o4) for (const b of o5) out.push(a * 10 + b);
    return out;
  });
  const owner = new Map<number, number>();
  const tryAssign = (i: number, seen: Set<number>): boolean => {
    for (const v of opts[i]) {
      if (seen.has(v)) continue;
      seen.add(v);
      const cur = owner.get(v);
      if (cur === undefined || tryAssign(cur, seen)) {
        owner.set(v, i);
        return true;
      }
    }
    return false;
  };
  let matched = 0;
  for (let i = 0; i < tickets.length; i += 1) if (tryAssign(i, new Set())) matched += 1;
  return matched;
}

// ───────── 직감 번호(마스크)가 켜진 앱 기본 설정: 백테스트 경로 ─────────
P('## S5 앱 기본 설정(balanced, 직감 번호 없음 → 회차마다 합성 직감 번호가 마스크를 건다), 백테스트 경로');
P();
P('`runWalkForwardBacktest`(앱 백테스트 그대로)로 생성된 번호를 읽어 같은 방식으로 센다. 필터 켬, 세트.');
P();
P('마스크가 자리를 고정한 티켓은 그 숫자만 쓸 수 있으므로, 같은 회차의 마스크 제약 안에서 가능한 최대(이분 매칭)도 함께 계산한다. "마스크 안 부족분"이 0이면 생성기는 허용된 범위의 최대를 달성한 것이다.');
P();
P('| n | D1 평균(최대) | D2 평균(최대) | D3 평균(최대) | 끝1자리 부족분 | 끝2자리 부족분 | 끝3자리 부족분 | D1<최대 회차 | D2<최대 회차 | 마스크 안 D1 최대 평균 | 마스크 안 D2 최대 평균 | 마스크 안 끝1자리 부족분 | 마스크 안 끝2자리 부족분 | D1<마스크 최대 회차 | D2<마스크 최대 회차 |');
P('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
const sc1 = SCENARIOS[0];
const r4Primary: { n: number; agg: Agg }[] = [];
for (const n of [5, 10, 15, 20]) {
  const res = runWalkForwardBacktest({
    allDraws: draws,
    testRoundCount: T,
    combosPerRound: n,
    unitMode: 'allGroupsSet',
    includeBonus: false,
    periodPreset: '1y',
    weights: balancedPreset.weights,
    enabledMap: balancedPreset.enabled,
    params: PARAMS,
    filter: FILTER_ON,
    ...(n > 10 ? { purchasePlan: makePlan(n, sc1) } : {}),
  });
  const agg = newAgg();
  let sumM1 = 0;
  let sumM2 = 0;
  let sumD1 = 0;
  let sumD2 = 0;
  let belowM1 = 0;
  let belowM2 = 0;
  for (const dt of [...res.details].sort((a, b) => a.round - b.round)) {
    const actual = draws.find((x) => x.round === dt.round)!;
    recordRound(agg, dt.generatedTickets.map((t) => t.digits), actual, n, sc1);
    const tk = dt.generatedTickets.map((t) => ({ digits: [...t.digits], masked: [...(t.maskedPositions ?? [])] as number[] }));
    const d1 = new Set(tk.map((t) => t.digits[5])).size;
    const d2 = new Set(tk.map((t) => t.digits[4] * 10 + t.digits[5])).size;
    const m1 = maxDistinctWithMask(tk, 1);
    const m2 = maxDistinctWithMask(tk, 2);
    sumM1 += m1; sumM2 += m2; sumD1 += d1; sumD2 += d2;
    if (d1 < m1) belowM1 += 1;
    if (d2 < m2) belowM2 += 1;
  }
  const r = agg.rounds;
  const d = agg.sumD.map((v) => v / r);
  const pr = agg.sumProb.map((v) => v / r);
  const mp = agg.sumMaxProb.map((v) => v / r);
  P(`| ${n} | ${f(d[0])} (${maxD(n, 1, sc1)}) | ${f(d[1])} (${maxD(n, 2, sc1)}) | ${f(d[2])} (${maxD(n, 3, sc1)}) | ${f((mp[0] - pr[0]) * 100, 2)}%p | ${f((mp[1] - pr[1]) * 100, 3)}%p | ${f((mp[2] - pr[2]) * 100, 3)}%p | ${pc(agg.d1Below / r, 1)} | ${pc(agg.d2Below / r, 1)} | ${f(sumM1 / r)} | ${f(sumM2 / r)} | ${f(((sumM1 - sumD1) / r) * 10, 2)}%p | ${f(((sumM2 - sumD2) / r), 3)}%p | ${pc(belowM1 / r, 1)} | ${pc(belowM2 / r, 1)} |`);
  summaryBelow.push({ scenario: 'S5', strategy: 'balanced(앱 기본, 마스크 포함)', n, d1: agg.d1Below / r, d2: agg.d2Below / r, k1: (mp[0] - pr[0]) * 100, k2: (mp[1] - pr[1]) * 100, k3: (mp[2] - pr[2]) * 100 });
  r4Primary.push({ n, agg });
}
P();

// ───────── 판정(명세 R3) ─────────
P('## R3 판정 (명세 4절 R3)');
P();
P('기준: (1) 어떤 장 수·설정에서 D_1 이 최대값보다 한 번이라도 작다, 또는 (2) 끝 2자리 이상 확률의 평균 부족분이 0.5%p 이상. 하나라도 해당하면 배치 개선(I2).');
P();
const hit1 = summaryBelow.filter((r) => r.d1 > 0);
const hit2 = summaryBelow.filter((r) => r.k2 >= 0.5);
P(`- 기준 (1) 해당 행: ${hit1.length}개 / 전체 ${summaryBelow.length}개`);
for (const r of hit1.slice(0, 40)) P(`  - ${r.scenario} · ${r.strategy} · n=${r.n}: D1<최대 ${pc(r.d1, 1)} 회차, 끝1자리 부족분 ${f(r.k1)}%p`);
P(`- 기준 (2) 해당 행: ${hit2.length}개`);
for (const r of hit2.slice(0, 40)) P(`  - ${r.scenario} · ${r.strategy} · n=${r.n}: 끝2자리 부족분 ${f(r.k2, 3)}%p`);
P();
P(`- 판정: ${hit1.length > 0 || hit2.length > 0 ? '**배치 개선 필요(I2 진행)**' : '개선 불필요(현행 유지)'}`);
P();

// ───────── R4 ─────────
P('## R4 종단 간 정확 검정 (구현 점검 겸용)');
P();
P('각 회차의 귀무 확률 p_t = D_k/10^k(그 회차에 만든 번호 집합의 값)로 "하나라도 당첨 횟수"의 정확한 분포(Poisson-binomial)를 만들고, 관측 횟수의 단측 p(더 많이 맞았을 확률)를 낸다. **1차 구성(사전 지정): 앱 기본 설정(S5), n=10, 끝 2자리 이상.** 나머지는 탐색적이다.');
P();
const primary = r4Primary.find((x) => x.n === 10)!;
{
  const ps = primary.agg.perRound.map((r) => r.p[1]);
  const obs = primary.agg.perRound.reduce((a, r) => a + r.hit[1], 0);
  const pmf = poissonBinomialPmf(ps);
  P(`- 1차: 기대 ${f(ps.reduce((a, b) => a + b, 0), 1)}회, 관측 ${obs}회, 단측 p=${f(poissonBinomialUpperTail(pmf, obs), 4)}`);
}
P();
P('탐색적 표(단측 p, 보정 없음): 기대 / 관측 / p');
P();
P('| 전략 | n | 끝1자리 | 끝2자리 | 끝3자리 |');
P('|---|---|---|---|---|');
for (const row of r4rows.filter((r) => [5, 10, 20].includes(r.n))) {
  const cells = [0, 1, 2].map((ki) => {
    const ps = row.agg.perRound.map((r) => r.p[ki]);
    const obs = row.agg.perRound.reduce((a, r) => a + r.hit[ki], 0);
    const exp = ps.reduce((a, b) => a + b, 0);
    const pv = poissonBinomialUpperTail(poissonBinomialPmf(ps), obs);
    return `${f(exp, 1)} / ${obs} / ${f(pv, 3)}`;
  });
  P(`| ${row.strategy} | ${row.n} | ${cells.join(' | ')} |`);
}
P();
P('n=10 에서 끝 3자리는 평가 회차 약 264회 동안 기대 2~3회라 검정이 되지 않는다. 표는 기대 사건 수와 관측 수를 보여 주기 위한 것이다.');
process.stdout.write(out.join('\n') + '\n');
