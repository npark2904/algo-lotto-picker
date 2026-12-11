import type { LottoPredictor, PredictorContext, PredictorResult } from '../types/lotto';
import { normalizeScoresTo100 } from './normalize';

const EXP_AGE = new Float64Array(400);
for (let a = 0; a < 400; a += 1) {
  EXP_AGE[a] = Math.exp(-a / 140);
}

function toZ45(arr: Float64Array): Float64Array {
  let mean = 0;
  for (let i = 1; i <= 45; i += 1) mean += arr[i];
  mean /= 45;
  let sq = 0;
  for (let i = 1; i <= 45; i += 1) {
    const d = arr[i] - mean;
    sq += d * d;
  }
  const std = Math.sqrt(sq / 45);
  const z = new Float64Array(46);
  if (std > 1e-9) {
    for (let i = 1; i <= 45; i += 1) {
      z[i] = Math.max(-3.5, Math.min(3.5, (arr[i] - mean) / std));
    }
  }
  return z;
}

function pop32(v: number): number {
  let x = v - ((v >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function formatSignedSigma(val: number): string {
  return `${val >= 0 ? '+' : ''}${val.toFixed(1)}σ`;
}

/**
 * AI 정보기하·변곡점 공명 분석 (Amari Information-Geometric Hurst-PMI + BOCPD)
 *
 * 1) 1차 주변부 (BOCPD 온라인 허스트 자기상관 장):
 *    과거 추첨 이력에서 매 회차 직전까지의 상태로 단기(12회)·중기(48회) 빈도 편차의
 *    실제 당첨 적중 자기상관을 인과적으로 추적하고, 베이즈 변곡점 감쇠(BOCPD)로
 *    모멘텀 체제(+)와 평균 회귀 체제(-) 전환을 사전 편향 없이 자동 포착합니다.
 * 2) 2차 상호작용부 (심플리셜 하이퍼그래프 2-Hop PMI 확산):
 *    반감기 90회차 공출현·시차1·시차2 인접 행렬을 송·수신 양측 주변 질량으로
 *    이중 정규화(PMI)해 주변 빈도 오염 없이 순수 공출현·전이 공명만 추출합니다.
 * 3) 3차 고차 궤적부 (존슨 스킴 J(45,6) 3단계 궤적 어텐션 PMI):
 *    직전 3개 회차 궤적과 유사한 과거 궤적의 후속 당첨 분포를 기저 최신성 대비
 *    로그 우도비(PMI)로 계산합니다.
 * 4) 비모수 갱신 위상 위험률:
 *    미출현 간격별 경험적 위험률(g=0, 1 정확 반영 + g>=2 국소 스무딩)을 직교 결합합니다.
 */
export const hurstSpectralPredictor: LottoPredictor = {
  id: 'hurstSpectral',
  name: 'AI 흐름 전환·공명 분석',
  shortName: 'AI 변곡점·공명',
  description:
    '과거 당첨 흐름의 국면 전환을 자동으로 포착하고 번호 간 복합 공명 신호를 입체적으로 결합해 다음 번호를 예측합니다.',
  defaultWeight: 0,
  periodUsage: { kind: 'full' },

  evaluate(ctx: PredictorContext): PredictorResult {
    const source = ctx.allDraws.length > 0 ? ctx.allDraws : ctx.filteredDraws;
    const history = [...source].sort((a, b) => a.round - b.round);
    const N = history.length;

    if (N < 8) {
      const scores: Record<number, number> = {};
      const reasons: Record<number, string> = {};
      for (let num = 1; num <= 45; num += 1) {
        scores[num] = 50;
        reasons[num] = '변곡점·공명 학습을 위한 회차 이력 부족 (최소 8회차 필요)';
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
    const ballsPerDraw = includeBonus ? 7 : 6;
    const p0 = ballsPerDraw / 45;
    const meanGap0 = (45 - ballsPerDraw) / ballsPerDraw;
    const overlapScale = 6 / ballsPerDraw;
    const nullHitStd = Math.sqrt(ballsPerDraw * ((45 - ballsPerDraw) / 44));

    const scanStart = Math.max(0, N - 450);
    const hurstStart = Math.max(scanStart + 35, N - 260);
    const maskStart = Math.max(0, scanStart - 3);

    const drawNums: number[][] = new Array(N);
    const maskLo = new Int32Array(N);
    const maskHi = new Int32Array(N);
    for (let t = 0; t < N; t += 1) {
      const d = history[t];
      const nums = includeBonus ? [...d.numbers, d.bonus] : d.numbers;
      drawNums[t] = nums;
      if (t >= maskStart) {
        let lo = 0;
        let hi = 0;
        for (let j = 0; j < nums.length; j += 1) {
          const x = nums[j];
          if (x >= 1 && x <= 30) lo |= 1 << x;
          else if (x >= 31 && x <= 45) hi |= 1 << (x - 31);
        }
        maskLo[t] = lo;
        maskHi[t] = hi;
      }
    }

    const decay12 = Math.pow(0.5, 1 / 12);
    const decay48 = Math.pow(0.5, 1 / 48);
    const ema12 = new Float64Array(46);
    const ema48 = new Float64Array(46);
    let m12 = 0;
    let m48 = 0;

    const lastSeen = new Int32Array(46).fill(-1);
    const avgGap = new Float64Array(46).fill(meanGap0);
    for (let t = 0; t < scanStart; t += 1) {
      const nums = drawNums[t];
      for (let j = 0; j < nums.length; j += 1) {
        const x = nums[j];
        if (x < 1 || x > 45) continue;
        if (lastSeen[x] >= 0) {
          avgGap[x] = 0.85 * avgGap[x] + 0.15 * (t - 1 - lastSeen[x]);
        }
        lastSeen[x] = t;
      }
    }

    const MAX_GAP_BIN = 24;
    const gapExposures = new Float64Array(MAX_GAP_BIN + 1);
    const gapHits = new Float64Array(MAX_GAP_BIN + 1);
    const gapDecay = Math.pow(0.5, 1 / 260);

    const invGraphDecay = Math.pow(2, 1 / 90);
    let graphScale = 1.0;
    let totalGraphMass = 0.0;
    const nodeMass = new Float64Array(46);
    const coMat: Float64Array[] = Array.from({ length: 46 }, () => new Float64Array(46));
    const lag1Mat: Float64Array[] = Array.from({ length: 46 }, () => new Float64Array(46));
    const lag2Mat: Float64Array[] = Array.from({ length: 46 }, () => new Float64Array(46));

    const hurstGamma = Math.pow(0.5, 1 / 52);
    const shortGamma = Math.pow(0.5, 1 / 16);
    let hurstNumFast = 0;
    let hurstNumSlow = 0;
    let hurstDen = 0;
    let shortFast = 0;
    let shortSlow = 0;
    const tmpFreqFast = new Float64Array(46);
    const tmpFreqSlow = new Float64Array(46);

    for (let s = scanStart; s < N; s += 1) {
      const nums = drawNums[s];
      const lo = maskLo[s];
      const hi = maskHi[s];

      // Strictly causal BOCPD Hurst autocorrelation measurement BEFORE observing draw s
      if (s >= hurstStart && m12 > 1 && m48 > 1) {
        for (let i = 1; i <= 45; i += 1) {
          tmpFreqFast[i] = ema12[i] / m12;
          const g = lastSeen[i] >= 0 ? s - 1 - lastSeen[i] : meanGap0;
          tmpFreqSlow[i] = ema48[i] / m48 - p0 - 0.04 * Math.tanh((g - avgGap[i]) / 6);
        }
        const zFast = toZ45(tmpFreqFast);
        const zSlow = toZ45(tmpFreqSlow);
        let hitFast = 0;
        let hitSlow = 0;
        for (let j = 0; j < nums.length; j += 1) {
          const x = nums[j];
          if (x >= 1 && x <= 45) {
            hitFast += zFast[x];
            hitSlow += zSlow[x];
          }
        }
        const rF = hitFast / nullHitStd;
        const rS = hitSlow / nullHitStd;
        shortFast = shortGamma * shortFast + rF;
        shortSlow = shortGamma * shortSlow + rS;

        let effGamma = hurstGamma;
        if (hurstDen > 15) {
          if (shortFast * hurstNumFast < -1.5 || shortSlow * hurstNumSlow < -1.5) {
            effGamma *= 0.9;
          }
        }
        hurstNumFast = effGamma * hurstNumFast + rF;
        hurstNumSlow = effGamma * hurstNumSlow + rS;
        hurstDen = effGamma * hurstDen + 1;
      }

      if (s >= 15) {
        for (let g = 0; g <= MAX_GAP_BIN; g += 1) {
          gapExposures[g] *= gapDecay;
          gapHits[g] *= gapDecay;
        }
        for (let i = 1; i <= 45; i += 1) {
          if (lastSeen[i] >= 0) {
            const g = Math.min(MAX_GAP_BIN, s - 1 - lastSeen[i]);
            gapExposures[g] += 1;
            const hit = i <= 30 ? (lo & (1 << i)) !== 0 : (hi & (1 << (i - 31))) !== 0;
            if (hit) gapHits[g] += 1;
          }
        }
      }

      for (let j = 0; j < nums.length; j += 1) {
        const x = nums[j];
        if (x < 1 || x > 45) continue;
        if (lastSeen[x] >= 0) {
          avgGap[x] = 0.85 * avgGap[x] + 0.15 * (s - 1 - lastSeen[x]);
        }
        lastSeen[x] = s;
      }

      m12 = m12 * decay12 + 1;
      m48 = m48 * decay48 + 1;
      for (let i = 1; i <= 45; i += 1) {
        ema12[i] *= decay12;
        ema48[i] *= decay48;
      }
      for (let j = 0; j < nums.length; j += 1) {
        const x = nums[j];
        if (x >= 1 && x <= 45) {
          ema12[x] += 1;
          ema48[x] += 1;
        }
      }

      graphScale *= invGraphDecay;
      totalGraphMass += graphScale;
      for (let a = 0; a < nums.length; a += 1) {
        const na = nums[a];
        if (na < 1 || na > 45) continue;
        nodeMass[na] += graphScale;
        for (let b = a + 1; b < nums.length; b += 1) {
          const nb = nums[b];
          if (nb < 1 || nb > 45) continue;
          coMat[na][nb] += graphScale;
          coMat[nb][na] += graphScale;
        }
      }
      if (s >= 1) {
        const prev1 = drawNums[s - 1];
        for (let a = 0; a < prev1.length; a += 1) {
          const p = prev1[a];
          if (p < 1 || p > 45) continue;
          const row = lag1Mat[p];
          for (let b = 0; b < nums.length; b += 1) {
            const c = nums[b];
            if (c >= 1 && c <= 45) row[c] += graphScale;
          }
        }
      }
      if (s >= 2) {
        const prev2 = drawNums[s - 2];
        for (let a = 0; a < prev2.length; a += 1) {
          const p = prev2[a];
          if (p < 1 || p > 45) continue;
          const row = lag2Mat[p];
          for (let b = 0; b < nums.length; b += 1) {
            const c = nums[b];
            if (c >= 1 && c <= 45) row[c] += graphScale;
          }
        }
      }
    }

    // 1. 1st-Order Foliation: BOCPD Hurst-Adaptive Marginal Field
    const rhoFast = hurstNumFast / (hurstDen + 16);
    const rhoSlow = hurstNumSlow / (hurstDen + 16);
    for (let i = 1; i <= 45; i += 1) {
      tmpFreqFast[i] = m12 > 0 ? ema12[i] / m12 : p0;
      const g = lastSeen[i] >= 0 ? N - 1 - lastSeen[i] : meanGap0;
      const ratio = g / Math.max(3.5, avgGap[i]);
      const cadence = Math.exp(-Math.pow(ratio - 1.0, 2) / 0.55);
      tmpFreqSlow[i] = (m48 > 0 ? ema48[i] / m48 - p0 : 0) - 0.045 * cadence;
    }
    const zFastFinal = toZ45(tmpFreqFast);
    const zSlowFinal = toZ45(tmpFreqSlow);
    const gainFast = Math.tanh(rhoFast * 7.5);
    const gainSlow = Math.tanh(rhoSlow * 7.5);
    const marginalField = new Float64Array(46);
    for (let i = 1; i <= 45; i += 1) {
      marginalField[i] = 0.45 * gainFast * zFastFinal[i] + 0.55 * gainSlow * zSlowFinal[i];
    }
    const zMarg = toZ45(marginalField);
    const margConfidence = Math.min(1.0, 0.35 + 0.65 * Math.hypot(gainFast, gainSlow));

    // 2. 2nd-Order Foliation: Margin-Free Simplicial Hypergraph 2-Hop PMI Diffusion
    const pmiSpec = new Float64Array(46);
    if (N >= 3 && totalGraphMass > 0) {
      const priorNode = 3.0 * p0 * totalGraphMass;
      const effTotal = 4.0 * totalGraphMass;
      const prev1 = drawNums[N - 1];
      const prev2 = drawNums[N - 2];
      const step1 = new Float64Array(46);
      for (let dst = 1; dst <= 45; dst += 1) {
        const massDst = nodeMass[dst] + priorNode;
        let liftSum = 0;
        for (let a = 0; a < prev1.length; a += 1) {
          const src = prev1[a];
          if (src === dst || src < 1 || src > 45) continue;
          const expectedPair = ((nodeMass[src] + priorNode) * massDst) / effTotal;
          const obs = 0.58 * lag1Mat[src][dst] + 0.42 * coMat[src][dst];
          liftSum += (0.6 * ((obs + 0.5 * expectedPair) / (1.5 * expectedPair))) / prev1.length;
        }
        for (let a = 0; a < prev2.length; a += 1) {
          const src = prev2[a];
          if (src === dst || src < 1 || src > 45) continue;
          const expectedPair = ((nodeMass[src] + priorNode) * massDst) / effTotal;
          const obs = 0.62 * lag2Mat[src][dst] + 0.38 * coMat[src][dst];
          liftSum += (0.4 * ((obs + 0.5 * expectedPair) / (1.5 * expectedPair))) / prev2.length;
        }
        step1[dst] = Math.log(Math.max(0.25, liftSum));
      }
      const zStep1 = toZ45(step1);
      for (let dst = 1; dst <= 45; dst += 1) {
        const massDst = nodeMass[dst] + priorNode;
        let hop2 = 0;
        for (let mid = 1; mid <= 45; mid += 1) {
          if (mid === dst || zStep1[mid] <= 0) continue;
          const expectedPair = ((nodeMass[mid] + priorNode) * massDst) / effTotal;
          const coLift = (coMat[mid][dst] + 0.5 * expectedPair) / (1.5 * expectedPair);
          hop2 += zStep1[mid] * (coLift - 1.0);
        }
        pmiSpec[dst] = 0.75 * step1[dst] + 0.25 * (hop2 / 15);
      }
    }
    const zSpec = toZ45(pmiSpec);

    // 3. 3rd-Order Foliation: Margin-Free Johnson-Scheme J(45,6) 3-Step Trajectory PMI
    const pmiAttn = new Float64Array(46);
    if (N >= 4) {
      const p1Lo = maskLo[N - 1];
      const p1Hi = maskHi[N - 1];
      const p2Lo = maskLo[N - 2];
      const p2Hi = maskHi[N - 2];
      const p3Lo = maskLo[N - 3];
      const p3Hi = maskHi[N - 3];
      const lookStart = Math.max(3, N - 360);
      const condHits = new Float64Array(46).fill((6 / 45) * 1.5);
      const baseHits = new Float64Array(46).fill((6 / 45) * 1.5);
      let condSum = 1.5;
      let baseSum = 1.5;

      for (let s = lookStart; s < N; s += 1) {
        const o11 = (pop32(maskLo[s - 1] & p1Lo) + pop32(maskHi[s - 1] & p1Hi)) * overlapScale;
        const o22 = (pop32(maskLo[s - 2] & p2Lo) + pop32(maskHi[s - 2] & p2Hi)) * overlapScale;
        const oCross =
          (pop32(maskLo[s - 1] & p2Lo) +
            pop32(maskHi[s - 1] & p2Hi) +
            pop32(maskLo[s - 2] & p1Lo) +
            pop32(maskHi[s - 2] & p1Hi)) *
          overlapScale;
        const o33 = (pop32(maskLo[s - 3] & p3Lo) + pop32(maskHi[s - 3] & p3Hi)) * overlapScale;
        const ageIdx = Math.min(399, Math.max(0, N - 1 - s));
        const recW = EXP_AGE[ageIdx];
        const simGain = Math.exp(0.55 * o11 + 0.45 * o22 + 0.28 * oCross + 0.2 * o33 - 1.2);
        const w = recW * simGain;
        condSum += w;
        baseSum += recW;
        const mainNums = history[s].numbers;
        for (let j = 0; j < mainNums.length; j += 1) {
          const x = mainNums[j];
          if (x >= 1 && x <= 45) {
            condHits[x] += w;
            baseHits[x] += recW;
          }
        }
      }
      for (let i = 1; i <= 45; i += 1) {
        pmiAttn[i] = Math.log(condHits[i] / condSum / Math.max(1e-6, baseHits[i] / baseSum));
      }
    }
    const zAttn = toZ45(pmiAttn);

    // 4. Non-Parametric Renewal Phase Hazard
    const priorStrength = 18;
    const binHaz = new Float64Array(MAX_GAP_BIN + 1);
    for (let g = 0; g <= MAX_GAP_BIN; g += 1) {
      binHaz[g] = (gapHits[g] + priorStrength * p0) / (gapExposures[g] + priorStrength);
    }
    const hazRaw = new Float64Array(46);
    for (let i = 1; i <= 45; i += 1) {
      const g = lastSeen[i] >= 0 ? Math.min(MAX_GAP_BIN, N - 1 - lastSeen[i]) : MAX_GAP_BIN;
      if (g <= 1) {
        hazRaw[i] = binHaz[g];
      } else if (g < MAX_GAP_BIN) {
        hazRaw[i] = 0.2 * binHaz[g - 1] + 0.6 * binHaz[g] + 0.2 * binHaz[g + 1];
      } else {
        hazRaw[i] = binHaz[MAX_GAP_BIN];
      }
    }
    const zHaz = toZ45(hazRaw);

    // 5. Information-Geometric Orthogonal Synthesis
    const wMarg = 0.48 * margConfidence;
    const rem = 1.0 - wMarg;
    const rawOut: Record<number, number> = {};
    const reasons: Record<number, string> = {};
    const regimeLabel =
      rhoSlow < -0.015 ? '회귀체제' : rhoFast > 0.015 ? '모멘텀체제' : '중립전환';

    for (let i = 1; i <= 45; i += 1) {
      rawOut[i] = wMarg * zMarg[i] + rem * (0.4 * zSpec[i] + 0.38 * zAttn[i] + 0.22 * zHaz[i]);
      const curGap = lastSeen[i] >= 0 ? N - 1 - lastSeen[i] : N;
      reasons[i] =
        `흐름추적(${regimeLabel}) · 복합공명 ${formatSignedSigma(zSpec[i])} · 패턴공명 ${formatSignedSigma(zAttn[i])} (미출현 ${curGap}회)`;
    }

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      scores: normalizeScoresTo100(rawOut),
      reasons,
    };
  },
};
