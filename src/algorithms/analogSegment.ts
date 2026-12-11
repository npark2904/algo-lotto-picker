import type { LottoPredictor, PredictorContext, PredictorResult } from '../types/lotto';
import { buildHistoryTables, neutralResult } from './historyTables';
import { resolveLearningDraws } from './learningWindow';
import { normalizeScoresTo100 } from './normalize';

const MIN_W = 13;
const MAX_W = 52;
const MIN_HISTORY = 30;
/** Criterion A: how many look-alike rounds vote. */
const K_COMPOSITION = 25;
/** Criterion B: how many look-alike rounds vote. */
const K_FLOW = 40;
const FINGERPRINT_SIZE = 6;
const LONG_GAP = 15;

function zScores(v: Float64Array): Float64Array {
  let m = 0;
  for (let i = 1; i <= 45; i += 1) m += v[i];
  m /= 45;
  let ss = 0;
  for (let i = 1; i <= 45; i += 1) ss += (v[i] - m) ** 2;
  const sd = Math.sqrt(ss / 45);
  const out = new Float64Array(46);
  if (sd <= 1e-12) return out;
  for (let i = 1; i <= 45; i += 1) out[i] = (v[i] - m) / sd;
  return out;
}

/**
 * 유사 구간 탐색: looks for past rounds whose recent W-round situation resembles now and scores
 * numbers by what came out right after them.
 * - A (composition): per-number counts over the last W rounds, as a unit vector; the 25 most
 *   similar past states vote for the numbers drawn next. States overlapping the current window
 *   are left out, or the method collapses into "recently frequent".
 * - B (flow): a 6-value fingerprint of the recent draws; the 40 closest rounds tell how often each
 *   rank (by recent count) was drawn, and each number takes the value of its rank now.
 */
export const analogSegmentPredictor: LottoPredictor = {
  id: 'analogSegment',
  name: '유사 구간 탐색',
  shortName: '유사 구간 탐색',
  description:
    '최근 구간과 번호 구성·흐름이 닮은 과거 구간을 찾아, 그 직후 회차에 나온 번호를 참고해 점수를 매깁니다.',
  defaultWeight: 0,
  periodUsage: { kind: 'window', minRounds: MIN_W },

  evaluate(ctx: PredictorContext): PredictorResult {
    const draws = ctx.allDraws.length > 0 ? ctx.allDraws : ctx.filteredDraws;
    const n = draws.length;
    if (n < MIN_HISTORY) {
      return neutralResult(this.id, this.name, this.description, '이력이 짧아 중립 점수를 줍니다');
    }
    const W = Math.max(MIN_W, Math.min(MAX_W, resolveLearningDraws(ctx, MIN_W).length));
    const { hit, prefix, gapAt } = buildHistoryTables(draws, ctx.includeBonus);
    const countAt = (s: number, i: number) => prefix[s][i] - prefix[Math.max(0, s - W)][i];

    // ---- A: composition ----
    const unitState = (s: number): Float64Array => {
      const u = new Float64Array(46);
      let m = 0;
      for (let i = 1; i <= 45; i += 1) {
        u[i] = countAt(s, i);
        m += u[i];
      }
      m /= 45;
      let ss = 0;
      for (let i = 1; i <= 45; i += 1) {
        u[i] -= m;
        ss += u[i] * u[i];
      }
      const norm = Math.sqrt(ss) || 1;
      for (let i = 1; i <= 45; i += 1) u[i] /= norm;
      return u;
    };
    const now = unitState(n);
    const sims: { s: number; v: number }[] = [];
    for (let s = W; s <= n - W - 1; s += 1) {
      const us = unitState(s);
      let d = 0;
      for (let i = 1; i <= 45; i += 1) d += now[i] * us[i];
      sims.push({ s, v: d });
    }
    sims.sort((a, b) => b.v - a.v || b.s - a.s);
    const topA = sims.slice(0, K_COMPOSITION);
    const scoreA = new Float64Array(46);
    const timesA = new Int32Array(46);
    const exampleA = new Int32Array(46).fill(-1);
    for (const { s, v } of topA) {
      for (let i = 1; i <= 45; i += 1) {
        if (!hit[s][i]) continue;
        scoreA[i] += Math.max(0, v);
        timesA[i] += 1;
        if (exampleA[i] < 0) exampleA[i] = s;
      }
    }

    // ---- B: flow ----
    const firstB = Math.max(W, 2);
    const finger: Float64Array[] = [];
    for (let s = firstB; s <= n; s += 1) {
      const g = new Float64Array(FINGERPRINT_SIZE);
      let rep = 0;
      let sum = 0;
      let odd = 0;
      let lo = 46;
      let hi = 0;
      for (let j = 1; j <= 45; j += 1) {
        if (!hit[s - 1][j]) continue;
        rep += hit[s - 2][j];
        sum += j;
        odd += j % 2;
        if (j < lo) lo = j;
        if (j > hi) hi = j;
      }
      let m = 0;
      for (let i = 1; i <= 45; i += 1) m += countAt(s, i);
      m /= 45;
      let ss = 0;
      let longGap = 0;
      for (let i = 1; i <= 45; i += 1) {
        ss += (countAt(s, i) - m) ** 2;
        if (gapAt[s][i] >= LONG_GAP) longGap += 1;
      }
      g[0] = rep;
      g[1] = sum;
      g[2] = odd;
      g[3] = Math.sqrt(ss / 45);
      g[4] = longGap;
      g[5] = hi >= lo ? hi - lo : 0;
      finger.push(g);
    }
    // standardize over every fingerprint up to now (all of it is past data)
    for (let k = 0; k < FINGERPRINT_SIZE; k += 1) {
      let m = 0;
      for (const g of finger) m += g[k];
      m /= finger.length;
      let ss = 0;
      for (const g of finger) ss += (g[k] - m) ** 2;
      const sd = Math.sqrt(ss / finger.length) || 1;
      for (const g of finger) g[k] = (g[k] - m) / sd;
    }
    const rankOrder = (s: number): number[] =>
      Array.from({ length: 45 }, (_, k) => k + 1).sort(
        (a, b) => countAt(s, b) - countAt(s, a) || gapAt[s][a] - gapAt[s][b] || a - b,
      );
    const gNow = finger[n - firstB];
    const dists: { s: number; v: number }[] = [];
    for (let s = firstB; s < n; s += 1) {
      const g = finger[s - firstB];
      let d = 0;
      for (let k = 0; k < FINGERPRINT_SIZE; k += 1) d += (gNow[k] - g[k]) ** 2;
      dists.push({ s, v: d });
    }
    dists.sort((a, b) => a.v - b.v || b.s - a.s);
    const topB = dists.slice(0, K_FLOW);
    const rankHit = new Float64Array(45);
    for (const { s } of topB) {
      const order = rankOrder(s);
      for (let r = 0; r < 45; r += 1) rankHit[r] += hit[s][order[r]];
    }
    const smooth = new Float64Array(45);
    for (let r = 0; r < 45; r += 1) {
      let acc = 0;
      let wsum = 0;
      for (let d = -3; d <= 3; d += 1) {
        const rr = r + d;
        if (rr < 0 || rr >= 45) continue;
        const w = 4 - Math.abs(d);
        acc += w * rankHit[rr];
        wsum += w;
      }
      smooth[r] = acc / wsum;
    }
    const rankNow = new Int32Array(46);
    rankOrder(n).forEach((num, r) => {
      rankNow[num] = r;
    });
    const scoreB = new Float64Array(46);
    for (let i = 1; i <= 45; i += 1) scoreB[i] = smooth[rankNow[i]];

    // ---- combine ----
    const zA = zScores(scoreA);
    const zB = zScores(scoreB);
    const raw: Record<number, number> = {};
    const reasons: Record<number, string> = {};
    for (let i = 1; i <= 45; i += 1) {
      raw[i] = zA[i] + zB[i];
      const partA =
        timesA[i] > 0
          ? `지금과 닮은 과거 구간 ${topA.length}곳(예: ${draws[exampleA[i]].round}회 직전) 뒤에 ${timesA[i]}번 나왔습니다`
          : `지금과 닮은 과거 구간 ${topA.length}곳 뒤에 나온 적이 없습니다`;
      reasons[i] = `${partA} · 흐름이 닮은 ${topB.length}개 회차에서 같은 순위(${rankNow[i] + 1}위) 번호 출현 ${scoreB[i].toFixed(1)}회`;
    }

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      scores: normalizeScoresTo100(raw),
      reasons,
    };
  },
};
