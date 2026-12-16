import { drawContainsNumber } from '../analytics/frequency';
import type { LottoPredictor, PredictorContext, PredictorResult } from '../types/lotto';
import { neutralResult } from './historyTables';
import { decayWeight, resolveDecayHalfLife, resolveLearningDraws } from './learningWindow';
import { normalizeScoresTo100 } from './normalize';

const MIN_ROUNDS = 30;
const MAX_ROUNDS = 120;
const CHAIN_WINDOW = 4;
const STEP_WEIGHTS = [0.55, 0.75, 1.0, 1.35] as const;
const STEP_WEIGHT_SUM = 3.65;

interface PairRelation {
  ks: number[];
  labels: Record<number, string>;
}

/**
 * 로또 용지 색상 구간 기준 (1~10: 0, 11~20: 10, 21~30: 20, 31~40: 30, 41~45: 40).
 */
export function colorBase(x: number): number {
  return Math.floor((x - 1) / 10) * 10;
}

/**
 * 1..45의 모든 서로 다른 번호 쌍 (a, b)에 대한 교정분리 연산 간격수 매핑 테이블을 사전 계산합니다.
 * - 일반 차: |a - b|
 * - 같은 구간(colorBase 동일 & > 0): 교정분리 덧셈(a + b - D), 교정분리 뺄셈(|a - b| + D)
 * - 0구간 + 10구간 교차 덧셈: a + b
 */
const PAIR_RELATIONS: PairRelation[][] = (() => {
  const table: PairRelation[][] = Array.from({ length: 46 }, () =>
    Array.from({ length: 46 }, () => ({ ks: [], labels: {} })),
  );

  for (let a = 1; a <= 45; a += 1) {
    const da = colorBase(a);
    for (let b = 1; b <= 45; b += 1) {
      if (a === b) continue;
      const db = colorBase(b);
      const ks: number[] = [];
      const labels: Record<number, string> = {};
      const addK = (k: number, label: string) => {
        if (k < 1 || k > 45 || labels[k] !== undefined) return;
        ks.push(k);
        labels[k] = label;
      };

      addK(Math.abs(a - b), '일반 차');

      if (da === db && da > 0) {
        addK(a + b - da, '교정분리 합');
        addK(Math.abs(a - b) + da, '교정분리 차');
      } else if ((da === 0 && db === 10) || (da === 10 && db === 0)) {
        addK(a + b, '0·10 교차합');
      }

      table[a][b] = { ks, labels };
    }
  }

  return table;
})();

function zScore45(arr: Float64Array): Float64Array {
  let mean = 0;
  for (let i = 1; i <= 45; i += 1) mean += arr[i];
  mean /= 45;

  let sq = 0;
  for (let i = 1; i <= 45; i += 1) {
    const d = arr[i] - mean;
    sq += d * d;
  }
  const std = Math.sqrt(sq / 45);
  const out = new Float64Array(46);
  if (std <= 1e-9) return out;
  for (let i = 1; i <= 45; i += 1) {
    out[i] = Math.max(-3.5, Math.min(3.5, (arr[i] - mean) / std));
  }
  return out;
}

/**
 * 교정분리 연쇄 분석:
 * - 로또 색상 구간 기반 교정분리 덧셈·뺄셈·0·10 교차합과 일반 차로 회차 간 관계 간격수를 추출합니다.
 * - 학습 구간(최소 30회, 최대 120회) 대비 직전 4개 전이의 연쇄 간격수(사슬) 강도를 z-score로 평가합니다.
 * - 2회 전 내부 집중 간격수 중 직전 회차에서 이어지지 않은 징검다리 패턴을 보정합니다.
 * - 9=0 순환 동치(±9) 공명 및 직전 전이 종착지 소진 번호에 대한 소폭 감쇠를 반영합니다.
 */
export const separatedChainPredictor: LottoPredictor = {
  id: 'separatedChain',
  name: '교정분리 연쇄 분석',
  shortName: '교정분리 연쇄',
  description:
    '같은 색상 구간의 십의 자리를 분리해 계산하는 교정분리 연산과 직전 회차 간 연쇄 간격수(사슬)·징검다리 패턴·9=0 동치 공명을 결합해 다음 회차 후보를 점수화합니다.',
  defaultWeight: 0,
  periodUsage: { kind: 'window', minRounds: MIN_ROUNDS },

  evaluate(ctx: PredictorContext): PredictorResult {
    const learning = resolveLearningDraws(ctx, MIN_ROUNDS);
    if (learning.length < MIN_ROUNDS) {
      return neutralResult(
        this.id,
        this.name,
        this.description,
        '교정분리 연쇄 학습을 위한 회차 이력이 부족합니다 (최소 30회 필요)',
      );
    }

    const subRaw = learning.length > MAX_ROUNDS ? learning.slice(-MAX_ROUNDS) : learning;
    let isSorted = true;
    for (let i = 1; i < subRaw.length; i += 1) {
      if (subRaw[i].round < subRaw[i - 1].round) {
        isSorted = false;
        break;
      }
    }
    const sub = isSorted ? subRaw : [...subRaw].sort((a, b) => a.round - b.round);
    const m = sub.length;

    // 1. 회차별 번호 추출 (drawContainsNumber 규약 준수)
    const drawNums: number[][] = new Array(m);
    const hasNum: Uint8Array[] = new Array(m);
    for (let t = 0; t < m; t += 1) {
      const nums: number[] = [];
      const flags = new Uint8Array(46);
      const d = sub[t];
      for (let num = 1; num <= 45; num += 1) {
        if (drawContainsNumber(d, num, ctx.includeBonus)) {
          nums.push(num);
          flags[num] = 1;
        }
      }
      drawNums[t] = nums;
      hasNum[t] = flags;
    }

    // 2. 전이 간격수 카운트(t = 1..m-1) 및 회차 내부 간격수 카운트(t = 0..m-1)
    const transCount: Int32Array[] = Array.from({ length: m }, () => new Int32Array(46));
    const intraCount: Int32Array[] = Array.from({ length: m }, () => new Int32Array(46));

    for (let t = 0; t < m; t += 1) {
      const curr = drawNums[t];
      const intra = intraCount[t];
      for (let i = 0; i < curr.length; i += 1) {
        const a = curr[i];
        for (let j = i + 1; j < curr.length; j += 1) {
          const ks = PAIR_RELATIONS[a][curr[j]].ks;
          for (let q = 0; q < ks.length; q += 1) {
            intra[ks[q]] += 1;
          }
        }
      }

      if (t >= 1) {
        const prev = drawNums[t - 1];
        const trans = transCount[t];
        for (let i = 0; i < prev.length; i += 1) {
          const a = prev[i];
          for (let j = 0; j < curr.length; j += 1) {
            const b = curr[j];
            if (a === b) continue;
            const ks = PAIR_RELATIONS[a][b].ks;
            for (let q = 0; q < ks.length; q += 1) {
              trans[ks[q]] += 1;
            }
          }
        }
      }
    }

    // 3. 학습 구간 기저 대비 직전 4개 전이의 연쇄 간격수(사슬) 강도 z-score 계산
    const halfLife = resolveDecayHalfLife(ctx.params);
    const baseTransEnd = m - CHAIN_WINDOW; // t = 1 .. baseTransEnd - 1 (최소 25개 전이)
    const chainScore = new Float64Array(46);

    for (let k = 1; k <= 45; k += 1) {
      let wSum = 0;
      let sumVal = 0;
      let sumHit = 0;
      for (let t = 1; t < baseTransEnd; t += 1) {
        const w = decayWeight(m - 1 - t, halfLife);
        const v = transCount[t][k];
        wSum += w;
        sumVal += w * v;
        if (v > 0) sumHit += w;
      }
      const mu = wSum > 0 ? sumVal / wSum : 0;
      const pActive = wSum > 0 ? sumHit / wSum : 0;

      let varSum = 0;
      for (let t = 1; t < baseTransEnd; t += 1) {
        const w = decayWeight(m - 1 - t, halfLife);
        const diff = transCount[t][k] - mu;
        varSum += w * diff * diff;
      }
      const sd = Math.sqrt((wSum > 0 ? varSum / wSum : 0) + 0.08);

      let intensitySum = 0;
      let recentHitW = 0;
      for (let j = 0; j < CHAIN_WINDOW; j += 1) {
        const t = m - CHAIN_WINDOW + j;
        const v = transCount[t][k];
        intensitySum += STEP_WEIGHTS[j] * ((v - mu) / sd);
        if (v > 0) recentHitW += STEP_WEIGHTS[j];
      }
      const intensityZ = intensitySum / STEP_WEIGHT_SUM;
      const recentActive = recentHitW / STEP_WEIGHT_SUM;
      const continuityZ =
        (recentActive - pActive) / Math.sqrt((pActive * (1 - pActive)) / 2.5 + 0.03);

      // 최근 전이로부터 끊기지 않은 연속 길이 계산
      let streak = 0;
      for (let t = m - 1; t >= m - CHAIN_WINDOW; t -= 1) {
        if (transCount[t][k] > 0) streak += 1;
        else break;
      }

      // 실제 번호가 사슬로 이어진 노드 연쇄 수 집계 (m-4..m-1 구간)
      let nodeChainLinks = 0;
      let prevTargets = new Uint8Array(46);
      for (let t = m - CHAIN_WINDOW; t < m; t += 1) {
        const nextTargets = new Uint8Array(46);
        const prev = drawNums[t - 1];
        const curr = drawNums[t];
        for (let i = 0; i < prev.length; i += 1) {
          const a = prev[i];
          const wasTarget = prevTargets[a] === 1;
          for (let j = 0; j < curr.length; j += 1) {
            const b = curr[j];
            if (a === b) continue;
            if (PAIR_RELATIONS[a][b].labels[k] !== undefined) {
              nextTargets[b] = 1;
              if (wasTarget) nodeChainLinks += 1;
            }
          }
        }
        prevTargets = nextTargets;
      }

      const streakBonus = streak >= 2 ? 0.25 * (streak - 1) : 0;
      const nodeBonus = Math.min(0.6, nodeChainLinks * 0.15);
      chainScore[k] = 0.62 * intensityZ + 0.38 * continuityZ + streakBonus + nodeBonus;
    }

    // 상위 활성 간격수 k 추출
    const kOrder = Array.from({ length: 45 }, (_, idx) => idx + 1).sort(
      (a, b) =>
        chainScore[b] - chainScore[a] || transCount[m - 1][b] - transCount[m - 1][a] || a - b,
    );
    const positiveKs = kOrder.filter((k) => chainScore[k] > 0).slice(0, 6);
    const activeKs = positiveKs.length >= 3 ? positiveKs : kOrder.slice(0, 3);
    const activeWeight = new Float64Array(46);
    let activeWeightSum = 0;
    activeKs.forEach((k, idx) => {
      const s = chainScore[k];
      const compressed = s <= 2.5 ? s : 2.5 + (s - 2.5) / (1 + 0.25 * (s - 2.5));
      const w =
        s > 0
          ? Math.max(0.2, compressed)
          : Math.max(0.1, 0.25 - idx * 0.05);
      activeWeight[k] = w;
      activeWeightSum += w;
    });
    const meanActiveWeight = activeKs.length > 0 ? activeWeightSum / activeKs.length : 0.2;

    // 4. 활성 간격수를 직전 회차(sub[m-1]) 번호에서 다음 후보 번호(1..45)로 투영
    const lastDraw = sub[m - 1];
    const lastNums = drawNums[m - 1];
    const chainProj = new Float64Array(46);
    const bestChainFrom = new Int32Array(46);
    const bestChainK = new Int32Array(46);
    const bestChainLabel: string[] = new Array(46).fill('');
    const bestChainContrib = new Float64Array(46);

    for (let num = 1; num <= 45; num += 1) {
      for (let i = 0; i < lastNums.length; i += 1) {
        const a = lastNums[i];
        if (a === num) continue;
        const rel = PAIR_RELATIONS[a][num];
        for (let q = 0; q < rel.ks.length; q += 1) {
          const k = rel.ks[q];
          const w = activeWeight[k];
          if (w <= 0) continue;
          chainProj[num] += w;
          if (w > bestChainContrib[num]) {
            bestChainContrib[num] = w;
            bestChainFrom[num] = a;
            bestChainK[num] = k;
            bestChainLabel[num] = rel.labels[k];
          }
        }
      }
    }

    // 5. 징검다리(뒤바뀜) 패턴 보정:
    // 2회 전(sub[m-2]) 내부에서 유독 강했으나 직전 회차(sub[m-1])에서 이어지지 않은 내부 간격수 k 탐색
    const prev2Idx = m - 2;
    const prev2Draw = sub[prev2Idx];
    const prev2Nums = drawNums[prev2Idx];
    const intraZ = new Float64Array(46);

    for (let k = 1; k <= 45; k += 1) {
      if (intraCount[prev2Idx][k] === 0 || transCount[m - 1][k] > 0) continue;
      let wSum = 0;
      let sumVal = 0;
      for (let t = 0; t < prev2Idx; t += 1) {
        const w = decayWeight(m - 1 - t, halfLife);
        wSum += w;
        sumVal += w * intraCount[t][k];
      }
      const mu = wSum > 0 ? sumVal / wSum : 0;
      let varSum = 0;
      for (let t = 0; t < prev2Idx; t += 1) {
        const w = decayWeight(m - 1 - t, halfLife);
        const diff = intraCount[t][k] - mu;
        varSum += w * diff * diff;
      }
      const sd = Math.sqrt((wSum > 0 ? varSum / wSum : 0) + 0.06);
      intraZ[k] = (intraCount[prev2Idx][k] - mu) / sd;
    }

    const bridgeKs = Array.from({ length: 45 }, (_, idx) => idx + 1)
      .filter((k) => intraCount[prev2Idx][k] >= 1 && transCount[m - 1][k] === 0 && intraZ[k] > 0.25)
      .sort((a, b) => intraZ[b] - intraZ[a] || a - b)
      .slice(0, 4);

    const bridgeScore = new Float64Array(46);
    const bestBridgeK = new Int32Array(46);
    const bestBridgeContrib = new Float64Array(46);

    for (let bi = 0; bi < bridgeKs.length; bi += 1) {
      const k = bridgeKs[bi];
      const silenceBoost = intraCount[m - 1][k] === 0 ? 1.15 : 1.0;
      const bw = Math.min(2.8, intraZ[k]) * silenceBoost;

      // sub[m-2] 내부에서 해당 간격수 k를 직접 이룬 핵심 원소 표시
      const pairMember = new Uint8Array(46);
      for (let i = 0; i < prev2Nums.length; i += 1) {
        const u = prev2Nums[i];
        for (let j = i + 1; j < prev2Nums.length; j += 1) {
          const v = prev2Nums[j];
          if (PAIR_RELATIONS[u][v].labels[k] !== undefined) {
            pairMember[u] = 1;
            pairMember[v] = 1;
          }
        }
      }

      // sub[m-2] 원소 자체 가산 (직전 회차 미출현 번호 우대)
      for (let i = 0; i < prev2Nums.length; i += 1) {
        const u = prev2Nums[i];
        const baseFactor = pairMember[u] ? 1.05 : 0.35;
        const skipFactor = hasNum[m - 1][u] === 0 ? 1.2 : 0.45;
        const add = bw * baseFactor * skipFactor;
        bridgeScore[u] += add;
        if (add > bestBridgeContrib[u]) {
          bestBridgeContrib[u] = add;
          bestBridgeK[u] = k;
        }
      }

      // sub[m-2] 원소로부터 k로 연결되는 대상 번호 가산
      for (let num = 1; num <= 45; num += 1) {
        let linkAdd = 0;
        for (let i = 0; i < prev2Nums.length; i += 1) {
          const a = prev2Nums[i];
          if (a === num) continue;
          if (PAIR_RELATIONS[a][num].labels[k] !== undefined) {
            linkAdd += bw * (pairMember[a] ? 0.85 : 0.55);
          }
        }
        if (linkAdd > 0) {
          bridgeScore[num] += linkAdd;
          if (linkAdd > bestBridgeContrib[num]) {
            bestBridgeContrib[num] = linkAdd;
            bestBridgeK[num] = k;
          }
        }
      }
    }

    // 6. 9=0 순환 동치(±9) 공명 반영
    const res9Weight = new Float64Array(46);
    for (let idx = 0; idx < activeKs.length; idx += 1) {
      const k = activeKs[idx];
      const w = activeWeight[k];
      if (k - 9 >= 1) res9Weight[k - 9] += 0.35 * w;
      if (k + 9 <= 45) res9Weight[k + 9] += 0.35 * w;
    }

    const res9Score = new Float64Array(46);
    const hasRes9 = new Uint8Array(46);
    for (let num = 1; num <= 45; num += 1) {
      for (let i = 0; i < lastNums.length; i += 1) {
        const a = lastNums[i];
        if (a === num) continue;
        const rel = PAIR_RELATIONS[a][num];
        for (let q = 0; q < rel.ks.length; q += 1) {
          const kp = rel.ks[q];
          if (res9Weight[kp] > 0) {
            res9Score[num] += res9Weight[kp];
            hasRes9[num] = 1;
          }
        }
        if (Math.abs(a - num) === 9 && activeWeight[9] === 0) {
          res9Score[num] += 0.2 * meanActiveWeight;
          hasRes9[num] = 1;
        }
      }
    }

    // 7. 직전 전이(sub[m-2] -> sub[m-1])에서 이미 연쇄 종착지로 소진된 sub[m-1] 번호 감쇠
    const exhaustPenalty = new Float64Array(46);
    for (let i = 0; i < lastNums.length; i += 1) {
      const b = lastNums[i];
      let exh = 0;
      for (let j = 0; j < prev2Nums.length; j += 1) {
        const a = prev2Nums[j];
        if (a === b) continue;
        const rel = PAIR_RELATIONS[a][b];
        for (let q = 0; q < rel.ks.length; q += 1) {
          const w = activeWeight[rel.ks[q]];
          if (w > 0) exh += w;
        }
      }
      if (exh > 0) {
        exhaustPenalty[b] = Math.min(0.65, 0.25 * exh);
      }
    }

    // 8. 신호 통합 및 5~98 정규화
    const zChain = zScore45(chainProj);
    const zBridge = zScore45(bridgeScore);
    const zRes9 = zScore45(res9Score);

    const raw: Record<number, number> = {};
    const reasons: Record<number, string> = {};
    const topKSummary = activeKs.slice(0, 3).join(',');

    for (let num = 1; num <= 45; num += 1) {
      raw[num] = 1.0 * zChain[num] + 0.55 * zBridge[num] + 0.35 * zRes9[num] - exhaustPenalty[num];

      const parts: string[] = [];
      if (bestChainK[num] > 0) {
        parts.push(
          `직전 ${lastDraw.round}회 [${bestChainFrom[num]}번]과 ${bestChainLabel[num]}로 활성 간격수 k=${bestChainK[num]} 연결`,
        );
      }
      if (bestBridgeK[num] > 0) {
        parts.push(`${prev2Draw.round}회 징검다리 k=${bestBridgeK[num]} 보정`);
      }
      if (hasRes9[num] === 1) {
        parts.push('9=0 동치(±9) 공명');
      }
      if (exhaustPenalty[num] > 0) {
        parts.push('직전 전이 종착지 소진 감쇠');
      }

      reasons[num] =
        parts.length > 0
          ? `${parts.join(' · ')} (학습 ${m}회)`
          : `최근 ${m}회 기준 직접 교정분리 연쇄 신호 없음 (상위 활성 k=${topKSummary})`;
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
