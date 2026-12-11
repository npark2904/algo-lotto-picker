/* Phase 9 연구용 순수 함수 모음 (연금복권). src/p720은 읽기만 한다.
 * - 이론 확률·기대 상금 (R0)
 * - 자리 맞히기 순위 통계량의 정확한 조건부 귀무분포 (R2)
 * - 끝자리 덮기 개수 D_k 와 "하나라도 당첨" 확률 (R3)
 * - Poisson-binomial 정확 분포, 카이제곱·정규 분포, Holm 보정, 시드 난수
 */
import { PENSION_PRIZES } from '../../src/p720/utils/pensionRules';

// ───────────────────────── R0 이론 확률 ─────────────────────────

/** 정확히 끝 m자리까지 이어서 일치할 확률 (m=0..5), m=6은 1e-6 (조 무관). */
export function exactSuffixProb(m: number): number {
  if (m < 0 || m > 6) throw new Error('m out of range');
  if (m === 6) return 1e-6;
  return 0.9 * Math.pow(10, -m);
}

/** 끝 k자리 이상 일치할 확률. */
export function atLeastSuffixProb(k: number): number {
  return Math.pow(10, -k);
}

export interface TheoryRow {
  label: string;
  suffixLen: number | null;
  prob: number;
  prize: number;
  expected: number;
}

/** 낱장 1장(조 고정)의 등수별 확률표. 보너스는 따로 둔다. */
export function singleTicketTheory(): { rows: TheoryRow[]; bonus: TheoryRow } {
  const rows: TheoryRow[] = [];
  const rankPrize = (m: number): number =>
    m === 5 ? PENSION_PRIZES[3] : m === 4 ? PENSION_PRIZES[4] : m === 3 ? PENSION_PRIZES[5] : m === 2 ? PENSION_PRIZES[6] : PENSION_PRIZES[7];
  rows.push({ label: '1등', suffixLen: 6, prob: exactSuffixProb(6) / 5, prize: PENSION_PRIZES[1], expected: (exactSuffixProb(6) / 5) * PENSION_PRIZES[1] });
  rows.push({ label: '2등', suffixLen: 6, prob: (exactSuffixProb(6) * 4) / 5, prize: PENSION_PRIZES[2], expected: ((exactSuffixProb(6) * 4) / 5) * PENSION_PRIZES[2] });
  for (const [m, label] of [[5, '3등'], [4, '4등'], [3, '5등'], [2, '6등'], [1, '7등']] as const) {
    rows.push({ label, suffixLen: m, prob: exactSuffixProb(m), prize: rankPrize(m), expected: exactSuffixProb(m) * rankPrize(m) });
  }
  const bonus: TheoryRow = {
    label: '보너스',
    suffixLen: null,
    prob: 1e-6,
    prize: PENSION_PRIZES.bonus,
    expected: 1e-6 * PENSION_PRIZES.bonus,
  };
  return { rows, bonus };
}

export function singleTicketExpectedPrize(): number {
  const { rows, bonus } = singleTicketTheory();
  return rows.reduce((a, r) => a + r.expected, 0) + bonus.expected;
}

/** 낱장 1장의 상금 분산 (본번호와 보너스는 독립). */
export function singleTicketPrizeVariance(includeMain1and2and3 = true): number {
  const { rows, bonus } = singleTicketTheory();
  let ex = 0;
  let ex2 = 0;
  for (const r of rows) {
    if (!includeMain1and2and3 && (r.label === '1등' || r.label === '2등')) continue;
    ex += r.prob * r.prize;
    ex2 += r.prob * r.prize * r.prize;
  }
  const varMain = ex2 - ex * ex;
  if (!includeMain1and2and3) return varMain;
  const varBonus = bonus.prob * bonus.prize * bonus.prize - Math.pow(bonus.prob * bonus.prize, 2);
  return varMain + varBonus;
}

// ───────────────────────── R3 끝자리 덮기 ─────────────────────────

/** 구매 번호들의 서로 다른 끝 k자리 개수 D_k (k=1..kmax). 반환 배열의 인덱스 k-1. */
export function distinctSuffixCounts(digitsList: readonly (readonly number[])[], kmax = 3): number[] {
  const out: number[] = [];
  for (let k = 1; k <= kmax; k += 1) {
    const set = new Set<string>();
    for (const d of digitsList) set.add(d.slice(6 - k).join(''));
    out.push(set.size);
  }
  return out;
}

/** n개 번호에서 끝 k자리 이상이 하나라도 일치할 확률 = D_k / 10^k. */
export function anyHitProbFromD(dk: number, k: number): number {
  return dk / Math.pow(10, k);
}

/** 제약이 없을 때 D_k 최댓값. */
export function maxDistinct(n: number, k: number): number {
  return Math.min(n, Math.pow(10, k));
}

/** 중첩 끝자리 구성: 장 i의 끝자리를 i의 10진 자릿수(일의 자리부터)로 놓는다. 끝 kmax자리만 돌려준다. */
export function nestedSuffixes(n: number, kmax = 3): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    const suffix: number[] = new Array(kmax).fill(0);
    let v = i;
    for (let p = kmax - 1; p >= 0; p -= 1) {
      suffix[p] = v % 10;
      v = Math.floor(v / 10);
    }
    out.push(suffix);
  }
  return out;
}

// ───────────────────────── R2 자리 맞히기 순위 통계량 ─────────────────────────

/**
 * 점수 벡터 scores(길이 K, 카테고리)에서 실제 카테고리 a의 순위 통계량
 * r(a) = (#{e: s_e < s_a} + 0.5·#{e≠a: s_e = s_a}) / (K-1).
 * 점수는 추첨 전에 정해지므로 귀무 아래 a는 균등이고, r 의 평균은 동점과 무관하게 정확히 0.5,
 * 분산은 V = mean(r(d)²) − 0.25 이다.
 */
export function rankStatTable(scores: readonly number[]): { r: number[]; variance: number } {
  const K = scores.length;
  const r: number[] = new Array(K).fill(0);
  for (let d = 0; d < K; d += 1) {
    let less = 0;
    let tie = 0;
    for (let e = 0; e < K; e += 1) {
      if (e === d) continue;
      if (scores[e] < scores[d]) less += 1;
      else if (scores[e] === scores[d]) tie += 1;
    }
    r[d] = (less + 0.5 * tie) / (K - 1);
  }
  let mean = 0;
  let mean2 = 0;
  for (const v of r) {
    mean += v;
    mean2 += v * v;
  }
  mean /= K;
  mean2 /= K;
  return { r, variance: mean2 - mean * mean };
}

// ───────────────────────── 분포 함수 ─────────────────────────

export function normalCdf(x: number): number {
  // Abramowitz-Stegun 7.1.26 대신 erf 급수/연분수 대신 고정밀 근사(Hart)
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p =
    d *
    t *
    (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

export function normalQuantile(p: number): number {
  // Acklam 근사
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425;
  if (p <= 0 || p >= 1) throw new Error('p out of range');
  if (p < plow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - plow) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** 양측 p값 (표준정규). */
export function twoSidedP(z: number): number {
  return Math.min(1, 2 * (1 - normalCdf(Math.abs(z))));
}

function lnGamma(x: number): number {
  const cof = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (const c of cof) {
    y += 1;
    ser += c / y;
  }
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

/** 정규화 상부 불완전 감마 Q(a, x). */
export function gammaQ(a: number, x: number): number {
  if (x <= 0) return 1;
  if (x < a + 1) {
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 0; n < 500; n += 1) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-14) break;
    }
    return 1 - sum * Math.exp(-x + a * Math.log(x) - lnGamma(a));
  }
  let b = x + 1 - a;
  let c = 1 / 1e-300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 500; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return Math.exp(-x + a * Math.log(x) - lnGamma(a)) * h;
}

/** 카이제곱 상부 꼬리 확률 P(X ≥ x), 자유도 df. */
export function chiSquareSf(x: number, df: number): number {
  return gammaQ(df / 2, x / 2);
}

/** Holm 보정 p값 (입력 순서 유지). */
export function holmAdjust(ps: readonly number[]): number[] {
  const m = ps.length;
  const order = ps.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const adj = new Array<number>(m).fill(1);
  let running = 0;
  order.forEach((o, rank) => {
    const v = Math.min(1, (m - rank) * o.p);
    running = Math.max(running, v);
    adj[o.i] = running;
  });
  return adj;
}

/** Poisson-binomial pmf (동적 계획법). 길이 n+1. */
export function poissonBinomialPmf(ps: readonly number[]): number[] {
  let pmf = [1];
  for (const p of ps) {
    const next = new Array<number>(pmf.length + 1).fill(0);
    for (let k = 0; k < pmf.length; k += 1) {
      next[k] += pmf[k] * (1 - p);
      next[k + 1] += pmf[k] * p;
    }
    pmf = next;
  }
  return pmf;
}

/** P(X ≥ x) */
export function poissonBinomialUpperTail(pmf: readonly number[], x: number): number {
  let s = 0;
  for (let k = Math.max(0, x); k < pmf.length; k += 1) s += pmf[k];
  return Math.min(1, s);
}

// ───────────────────────── 난수 ─────────────────────────

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function quantile(sortedAsc: readonly number[], q: number): number {
  if (sortedAsc.length === 0) return NaN;
  const pos = (sortedAsc.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (pos - lo);
}
