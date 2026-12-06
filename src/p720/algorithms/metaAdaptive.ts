import {
  DIGIT_POSITIONS,
  GROUP_NUMBERS,
  type PensionDraw,
  type PensionPredictor,
  type PredictorContext,
  type PredictorResult,
  type SlotReasons,
  type SlotScores,
} from '../types/p720';
import { createEmptySlotScores, normalizeSlotScores } from './normalize';

/**
 * AI 메타 적응형 앙상블 (Walk-Forward Online Meta-Learner + Cross-Lag & Suffix Pattern AI)
 *
 * 1) 인과적 온라인 메타 학습 (Multiplicative Weights / Hedge):
 *    과거 평가 구간(최근 최대 36회차)에서 매 회차 t 이전까지의 이력만으로
 *    4가지 기초 신호(장기 회귀, 갭 위험률, 단기 EMA 모멘텀, 직전 전이)의
 *    자리별 예측 순위/확률 정확도를 측정하여, 각 자리(조, 십만~일)마다
 *    가장 적중률이 높았던 신호 조합에 지수 가중치를 자동 학습합니다.
 * 2) 교차 시차 상관 (Cross-Lag Mutual Affinity):
 *    직전 회차 본번호 6자리·보너스 6자리 전체가 다음 회차 특정 자리 숫자에 미치는
 *    교차 전이 리프트(Lift)를 반영합니다.
 * 3) 끝자리 모듈러 스텝 & 끝 2자리 공출현 압력:
 *    연속 회차 간 일의 자리 차분((d5_t - d5_{t-1} + 10) % 10) 전이와
 *    끝 2자리(십의 자리·일의 자리) 결합 미출현 보정을 결합합니다.
 */
export const metaAdaptivePredictor: PensionPredictor = {
  id: 'metaAdaptive',
  name: 'AI 메타 적응형 앙상블',
  shortName: 'AI 메타 적응형',
  description:
    '자리별 자기교정 메타 학습(Walk-Forward) + 전회차 교차 시차 + 끝자리 모듈러 패턴을 결합한 차세대 예측 엔진입니다.',
  defaultWeight: 0,

  evaluate(ctx: PredictorContext): PredictorResult {
    const draws = [...(ctx.allDraws.length > 0 ? ctx.allDraws : ctx.filteredDraws)].sort(
      (a, b) => a.round - b.round,
    );
    const n = draws.length;

    if (n < 15) {
      const scores = createEmptySlotScores(50);
      const reasons: SlotReasons = { group: {}, digits: [{}, {}, {}, {}, {}, {}] };
      for (const g of GROUP_NUMBERS) reasons.group[g] = '메타 학습 이력 부족 (최소 15회차 필요)';
      for (const pos of DIGIT_POSITIONS) {
        for (let d = 0; d <= 9; d += 1) {
          reasons.digits[pos][d] = '메타 학습 이력 부족 (최소 15회차 필요)';
        }
      }
      return {
        id: this.id,
        name: this.name,
        description: this.description,
        scores,
        reasons,
      };
    }

    const includeBonus = ctx.includeBonus;
    const emaHalfLife = Math.max(4, Math.min(52, ctx.params.emaHalfLife || 16));
    const decay = Math.pow(0.5, 1 / emaHalfLife);

    // Online incremental state across chronological draws
    const groupCounts = new Float64Array(6); // 1..5
    const groupLastSeen = new Int32Array(6).fill(-1);
    const groupEma = new Float64Array(6);

    const posCounts: Float64Array[] = Array.from({ length: 6 }, () => new Float64Array(10));
    const posLastSeen: Int32Array[] = Array.from({ length: 6 }, () => new Int32Array(10).fill(-1));
    const posEma: Float64Array[] = Array.from({ length: 6 }, () => new Float64Array(10));
    const posTrans: Float64Array[][] = Array.from({ length: 6 }, () =>
      Array.from({ length: 10 }, () => new Float64Array(10)),
    );
    const groupTrans: Float64Array[] = Array.from({ length: 6 }, () => new Float64Array(6));

    // Cross-lag: from prevDraw slot (0..5 main, 6..11 bonus) digit a -> nextDraw pos digit b
    const crossLag: Float64Array[][][] = Array.from({ length: 12 }, () =>
      Array.from({ length: 6 }, () => Array.from({ length: 10 }, () => new Float64Array(10))),
    );
    const suffixDeltaTrans: Float64Array[] = Array.from({ length: 10 }, () => new Float64Array(10));
    const suffixPairCounts = Array.from({ length: 10 }, () => new Float64Array(10));

    // 4 expert log-weights per slot: [0: meanRev, 1: gapHazard, 2: ema, 3: trans]
    const groupLogW = new Float64Array(4);
    const posLogW: Float64Array[] = Array.from({ length: 6 }, () => new Float64Array(4));

    const evalStart = Math.max(12, n - 36);
    const eta = 0.28;
    let totalObs = 0;

    const computeGroupExpertProbs = (
      tIdx: number,
      prevDraw: PensionDraw | null,
    ): [number[], number[], number[], number[]] => {
      const obs = Math.max(1, tIdx);
      const expP = 0.2;
      const e0 = new Array<number>(6).fill(0);
      const e1 = new Array<number>(6).fill(0);
      const e2 = new Array<number>(6).fill(0);
      const e3 = new Array<number>(6).fill(0);

      for (let g = 1; g <= 5; g += 1) {
        const deficit = obs * expP - groupCounts[g];
        e0[g] = Math.exp(Math.max(-2, Math.min(2, deficit / Math.sqrt(obs * 0.16 + 1))));

        const gap = groupLastSeen[g] >= 0 ? tIdx - groupLastSeen[g] : tIdx + 1;
        e1[g] = Math.exp(Math.min(2.2, gap * 0.22));

        e2[g] = Math.max(0.05, groupEma[g] + 0.05);

        if (prevDraw) {
          const pg = prevDraw.group;
          const rowSum = groupTrans[pg].reduce((a, b) => a + b, 0);
          e3[g] = (groupTrans[pg][g] + 0.5) / (rowSum + 2.5);
        } else {
          e3[g] = 0.2;
        }
      }

      for (const arr of [e0, e1, e2, e3]) {
        const s = arr[1] + arr[2] + arr[3] + arr[4] + arr[5];
        for (let g = 1; g <= 5; g += 1) arr[g] = s > 0 ? arr[g] / s : 0.2;
      }
      return [e0, e1, e2, e3];
    };

    const computePosExpertProbs = (
      pos: number,
      tIdx: number,
      obsCount: number,
      prevDraw: PensionDraw | null,
    ): [number[], number[], number[], number[]] => {
      const obs = Math.max(1, obsCount);
      const e0 = new Array<number>(10);
      const e1 = new Array<number>(10);
      const e2 = new Array<number>(10);
      const e3 = new Array<number>(10);

      const prevD = prevDraw ? prevDraw.digits[pos] : -1;
      let rowSum = 0;
      if (prevD >= 0) {
        for (let d = 0; d <= 9; d += 1) rowSum += posTrans[pos][prevD][d];
      }

      for (let d = 0; d <= 9; d += 1) {
        const deficit = obs * 0.1 - posCounts[pos][d];
        e0[d] = Math.exp(Math.max(-2, Math.min(2, deficit / Math.sqrt(obs * 0.09 + 1))));

        const gap = posLastSeen[pos][d] >= 0 ? tIdx - posLastSeen[pos][d] : tIdx + 1;
        e1[d] = Math.exp(Math.min(2.2, gap * 0.12));

        e2[d] = Math.max(0.02, posEma[pos][d] + 0.02);

        e3[d] = prevD >= 0 ? (posTrans[pos][prevD][d] + 0.4) / (rowSum + 4.0) : 0.1;
      }

      for (const arr of [e0, e1, e2, e3]) {
        const s = arr.reduce((a, b) => a + b, 0);
        for (let d = 0; d <= 9; d += 1) arr[d] = s > 0 ? arr[d] / s : 0.1;
      }
      return [e0, e1, e2, e3];
    };

    for (let i = 0; i < n; i += 1) {
      const cur = draws[i];
      const prev = i > 0 ? draws[i - 1] : null;
      const prev2 = i > 1 ? draws[i - 2] : null;

      // Strictly causal meta-update BEFORE observing draw i
      if (i >= evalStart && prev) {
        const [g0, g1, g2, g3] = computeGroupExpertProbs(i, prev);
        const gExperts = [g0, g1, g2, g3];
        for (let k = 0; k < 4; k += 1) {
          const p = Math.max(0.01, gExperts[k][cur.group]);
          groupLogW[k] += eta * (p - 0.2) * 5;
        }

        for (let pos = 0; pos < 6; pos += 1) {
          const experts = computePosExpertProbs(pos, i, totalObs, prev);
          const actualD = cur.digits[pos];
          for (let k = 0; k < 4; k += 1) {
            const p = Math.max(0.01, experts[k][actualD]);
            posLogW[pos][k] += eta * (p - 0.1) * 10;
          }
        }
      }

      // Observe draw i into incremental history
      groupCounts[cur.group] += 1;
      groupLastSeen[cur.group] = i;
      for (let g = 1; g <= 5; g += 1) {
        groupEma[g] = groupEma[g] * decay + (g === cur.group ? 1 : 0);
      }
      if (prev) {
        groupTrans[prev.group][cur.group] += 1;
      }

      const observeDigits = (digits: readonly number[]) => {
        totalObs += 1;
        for (let pos = 0; pos < 6; pos += 1) {
          const d = digits[pos];
          posCounts[pos][d] += 1;
          posLastSeen[pos][d] = i;
          for (let x = 0; x <= 9; x += 1) {
            posEma[pos][x] = posEma[pos][x] * decay + (x === d ? 1 : 0);
          }
        }
      };

      observeDigits(cur.digits);
      if (includeBonus) observeDigits(cur.bonusDigits);

      suffixPairCounts[cur.digits[4]][cur.digits[5]] += 1;
      if (prev) {
        for (let pos = 0; pos < 6; pos += 1) {
          posTrans[pos][prev.digits[pos]][cur.digits[pos]] += 1;
        }
        // Cross-lag from prev main (0..5) and prev bonus (6..11)
        for (let src = 0; src < 6; src += 1) {
          const aMain = prev.digits[src];
          const aBonus = prev.bonusDigits[src];
          for (let dst = 0; dst < 6; dst += 1) {
            const b = cur.digits[dst];
            crossLag[src][dst][aMain][b] += 1;
            crossLag[src + 6][dst][aBonus][b] += 1;
          }
        }
        if (prev2) {
          const deltaPrev = (prev.digits[5] - prev2.digits[5] + 10) % 10;
          const deltaCur = (cur.digits[5] - prev.digits[5] + 10) % 10;
          suffixDeltaTrans[deltaPrev][deltaCur] += 1;
        }
      }
    }

    const softmaxWeights = (logW: Float64Array): number[] => {
      let maxV = -Infinity;
      for (let k = 0; k < 4; k += 1) if (logW[k] > maxV) maxV = logW[k];
      const exps = [0, 0, 0, 0];
      let sum = 0;
      for (let k = 0; k < 4; k += 1) {
        exps[k] = Math.exp(Math.max(-6, Math.min(6, logW[k] - maxV)));
        sum += exps[k];
      }
      return exps.map((v) => (sum > 0 ? v / sum : 0.25));
    };

    const lastDraw = draws[n - 1];
    const prevLastDraw = draws[n - 2];

    const rawScores: SlotScores = {
      group: {},
      digits: [{}, {}, {}, {}, {}, {}],
    };
    const reasons: SlotReasons = {
      group: {},
      digits: [{}, {}, {}, {}, {}, {}],
    };

    const expertNames = ['수렴회귀', '미출현갭', '단기추세', '직전전이'];

    // Group scores
    const gw = softmaxWeights(groupLogW);
    const gExperts = computeGroupExpertProbs(n, lastDraw);
    const gTopIdx = gw.indexOf(Math.max(...gw));
    for (const g of GROUP_NUMBERS) {
      const p =
        gw[0] * gExperts[0][g] +
        gw[1] * gExperts[1][g] +
        gw[2] * gExperts[2][g] +
        gw[3] * gExperts[3][g];
      rawScores.group[g] = p * 100;
      reasons.group[g] = `조 메타학습 우위(${expertNames[gTopIdx]} ${(gw[gTopIdx] * 100).toFixed(0)}%)`;
    }

    // Digit scores per position
    const lastDelta = (lastDraw.digits[5] - prevLastDraw.digits[5] + 10) % 10;
    const deltaRowSum = suffixDeltaTrans[lastDelta].reduce((a, b) => a + b, 0);

    for (const pos of DIGIT_POSITIONS) {
      const pw = softmaxWeights(posLogW[pos]);
      const pExperts = computePosExpertProbs(pos, n, totalObs, lastDraw);
      const pTopIdx = pw.indexOf(Math.max(...pw));

      // Cross-lag affinity from all 12 previous slots (main 0..5 + bonus 6..11)
      const crossScores = new Array<number>(10).fill(0);
      for (let src = 0; src < 12; src += 1) {
        const srcDigit = src < 6 ? lastDraw.digits[src] : lastDraw.bonusDigits[src - 6];
        let rowS = 0;
        for (let d = 0; d <= 9; d += 1) rowS += crossLag[src][pos][srcDigit][d];
        for (let d = 0; d <= 9; d += 1) {
          crossScores[d] += (crossLag[src][pos][srcDigit][d] + 0.3) / (rowS + 3.0);
        }
      }
      for (let d = 0; d <= 9; d += 1) crossScores[d] /= 12;

      for (let d = 0; d <= 9; d += 1) {
        const metaP =
          pw[0] * pExperts[0][d] +
          pw[1] * pExperts[1][d] +
          pw[2] * pExperts[2][d] +
          pw[3] * pExperts[3][d];

        let combined = 0.72 * metaP + 0.28 * crossScores[d];

        if (pos === 5) {
          const targetDelta = (d - lastDraw.digits[5] + 10) % 10;
          const deltaProb =
            (suffixDeltaTrans[lastDelta][targetDelta] + 0.4) / (deltaRowSum + 4.0);
          combined = 0.8 * combined + 0.2 * deltaProb;
        } else if (pos === 4) {
          // Suffix-2 under-represented pair pressure boost
          let maxDeficit = 0;
          const expectedPair = Math.max(0.5, n / 100);
          for (let d5 = 0; d5 <= 9; d5 += 1) {
            const def = (expectedPair - suffixPairCounts[d][d5]) / expectedPair;
            if (def > maxDeficit) maxDeficit = def;
          }
          combined = combined * (1 + Math.max(-0.1, Math.min(0.18, maxDeficit * 0.15)));
        }

        rawScores.digits[pos][d] = combined * 100;
        reasons.digits[pos][d] = `메타학습(${expertNames[pTopIdx]} ${(pw[pTopIdx] * 100).toFixed(0)}%) · 교차시차`;
      }
    }

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      scores: normalizeSlotScores(rawScores, 18, 92),
      reasons,
    };
  },
};
