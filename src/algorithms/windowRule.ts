import type { LottoPredictor, PredictorContext, PredictorResult } from '../types/lotto';
import { buildHistoryTables, neutralResult } from './historyTables';
import { resolveLearningDraws } from './learningWindow';
import { normalizeScoresTo100 } from './normalize';

/** Features per number: constant + 11 described in FEATURE_RULES. */
const F = 12;
const RECENT_WINDOWS = [5, 10, 20, 50, 100] as const;
const MAX_TRAIN_ROUNDS = 300;
const MIN_ROUNDS = 26;
const MIN_HISTORY = 30;
const NEWTON_STEPS = 6;
const RIDGE_LAMBDA = 50;
const MAX_STEP = 2;

/** Plain words for "feature k helped" (index = feature, sign of the coefficient picks the phrase). */
const FEATURE_RULES: { up: string; down: string }[] = [
  { up: '', down: '' },
  ...RECENT_WINDOWS.map((w) => ({ up: `최근 ${w}회에 자주 나온`, down: `최근 ${w}회에 적게 나온` })),
  { up: '오래 안 나온', down: '최근에 나온' },
  { up: '직전 회차에 나온', down: '직전 회차에 안 나온' },
  { up: '2회 전에 나온', down: '2회 전에 안 나온' },
  { up: '직전 회차 번호와 이웃한(±1)', down: '직전 회차 번호와 이웃하지 않은' },
  { up: '직전 회차 번호와 끝자리가 같은', down: '직전 회차 번호와 끝자리가 다른' },
  { up: '직전 회차 번호와 십의 자리가 같은', down: '직전 회차 번호와 십의 자리가 다른' },
];

/** Solves A·x = b (m×m, row-major) by Gauss-Jordan with partial pivoting. */
function solveLinear(A: Float64Array, b: Float64Array, m: number): Float64Array {
  const M = Array.from({ length: m }, (_, r) => {
    const row = new Float64Array(m + 1);
    for (let c = 0; c < m; c += 1) row[c] = A[r * m + c];
    row[m] = b[r];
    return row;
  });
  for (let c = 0; c < m; c += 1) {
    let piv = c;
    for (let r = c + 1; r < m; r += 1) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c] || 1e-12;
    for (let k = c; k <= m; k += 1) M[c][k] /= d;
    for (let r = 0; r < m; r += 1) {
      if (r === c) continue;
      const f = M[r][c];
      if (f === 0) continue;
      for (let k = c; k <= m; k += 1) M[r][k] -= f * M[c][k];
    }
  }
  return Float64Array.from(M.map((row) => row[m]));
}

/**
 * 구간 규칙 학습: fits a ridge logistic regression on the learning window ("did number i come
 * out in round s", 12 features built from data before s) and scores the next round with it.
 */
export const windowRulePredictor: LottoPredictor = {
  id: 'windowRule',
  name: '구간 규칙 학습',
  shortName: '구간 규칙 학습',
  description:
    '설정한 기간의 회차에서 "최근 출현 수, 미출현 길이, 직전 회차와의 관계" 같은 특징이 어떻게 작용했는지 학습해 다음 회차 번호에 점수를 매깁니다.',
  defaultWeight: 0,
  periodUsage: { kind: 'window', minRounds: MIN_ROUNDS },

  evaluate(ctx: PredictorContext): PredictorResult {
    const draws = ctx.allDraws.length > 0 ? ctx.allDraws : ctx.filteredDraws;
    const n = draws.length;
    if (n < MIN_HISTORY) {
      return neutralResult(this.id, this.name, this.description, '이력이 짧아 중립 점수를 줍니다');
    }
    const trainRounds = Math.min(MAX_TRAIN_ROUNDS, resolveLearningDraws(ctx, MIN_ROUNDS).length);
    const start = Math.max(2, n - trainRounds);
    const P = (ctx.includeBonus ? 7 : 6) / 45;
    const { hit, prefix, gapAt } = buildHistoryTables(draws, ctx.includeBonus);

    const featAt = (t: number): Float64Array => {
      const x = new Float64Array(46 * F);
      const prev: number[] = [];
      if (t >= 1) for (let j = 1; j <= 45; j += 1) if (hit[t - 1][j]) prev.push(j);
      for (let i = 1; i <= 45; i += 1) {
        const b = i * F;
        x[b] = 1;
        RECENT_WINDOWS.forEach((W, k) => {
          const We = Math.min(W, t);
          const cnt = prefix[t][i] - prefix[t - We][i];
          x[b + 1 + k] = We > 0 ? (cnt - We * P) / Math.sqrt(We * P * (1 - P)) : 0;
        });
        x[b + 6] = Math.min(gapAt[t][i], 40) / 10;
        x[b + 7] = t >= 1 ? hit[t - 1][i] : 0;
        x[b + 8] = t >= 2 ? hit[t - 2][i] : 0;
        x[b + 9] = t >= 1 ? (i > 1 ? hit[t - 1][i - 1] : 0) + (i < 45 ? hit[t - 1][i + 1] : 0) : 0;
        let sameDigit = 0;
        let sameDecade = 0;
        for (const j of prev) {
          if (j === i) continue;
          if (j % 10 === i % 10) sameDigit += 1;
          if (Math.floor(j / 10) === Math.floor(i / 10)) sameDecade += 1;
        }
        x[b + 10] = sameDigit;
        x[b + 11] = sameDecade;
      }
      return x;
    };

    const feats: Float64Array[] = [];
    for (let s = start; s < n; s += 1) feats.push(featAt(s));

    const beta = new Float64Array(F);
    beta[0] = Math.log(P / (1 - P));
    for (let it = 0; it < NEWTON_STEPS; it += 1) {
      const g = new Float64Array(F);
      const H = new Float64Array(F * F);
      for (let s = start; s < n; s += 1) {
        const X = feats[s - start];
        for (let i = 1; i <= 45; i += 1) {
          const b = i * F;
          let z = 0;
          for (let k = 0; k < F; k += 1) z += beta[k] * X[b + k];
          const pr = 1 / (1 + Math.exp(-z));
          const r = hit[s][i] - pr;
          const wgt = pr * (1 - pr);
          for (let k = 0; k < F; k += 1) {
            const xk = X[b + k];
            if (xk === 0) continue;
            g[k] += r * xk;
            const wx = wgt * xk;
            for (let l = 0; l <= k; l += 1) H[k * F + l] += wx * X[b + l];
          }
        }
      }
      for (let k = 0; k < F; k += 1) for (let l = 0; l < k; l += 1) H[l * F + k] = H[k * F + l];
      for (let k = 1; k < F; k += 1) {
        g[k] -= RIDGE_LAMBDA * beta[k];
        H[k * F + k] += RIDGE_LAMBDA;
      }
      H[0] += 1e-6;
      const delta = solveLinear(H, g, F);
      for (let k = 0; k < F; k += 1) beta[k] += Math.max(-MAX_STEP, Math.min(MAX_STEP, delta[k]));
    }

    const X = featAt(n);
    const mean = new Float64Array(F);
    for (let i = 1; i <= 45; i += 1) for (let k = 1; k < F; k += 1) mean[k] += X[i * F + k] / 45;

    const raw: Record<number, number> = {};
    const reasons: Record<number, string> = {};
    for (let i = 1; i <= 45; i += 1) {
      let z = 0;
      let bestK = 0;
      let bestC = 0;
      for (let k = 0; k < F; k += 1) {
        z += beta[k] * X[i * F + k];
        if (k === 0) continue;
        // contribution relative to the average number: which learned rule lifts this number most
        const c = beta[k] * (X[i * F + k] - mean[k]);
        if (c > bestC) {
          bestC = c;
          bestK = k;
        }
      }
      raw[i] = z;
      if (bestK > 0) {
        const rule = beta[bestK] >= 0 ? FEATURE_RULES[bestK].up : FEATURE_RULES[bestK].down;
        reasons[i] = `이번 구간에서는 ${rule} 번호가 유리했습니다 (학습 ${n - start}회)`;
      } else {
        reasons[i] = `이번 구간에서 학습한 규칙에 잘 맞지 않는 번호입니다 (학습 ${n - start}회)`;
      }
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
