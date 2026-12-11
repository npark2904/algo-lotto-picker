import { drawContainsNumber } from '../analytics/frequency';
import type { LottoDraw, PredictorId, PredictorResult } from '../types/lotto';

/** Shared helpers for the history-table algorithms (windowRule, analogSegment). */

export function neutralResult(
  id: PredictorId,
  name: string,
  description: string,
  reason: string,
): PredictorResult {
  const scores: Record<number, number> = {};
  const reasons: Record<number, string> = {};
  for (let num = 1; num <= 45; num += 1) {
    scores[num] = 50;
    reasons[num] = reason;
  }
  return { id, name, description, scores, reasons };
}

/** Per-round hit table, prefix counts and "rounds since last seen" for rounds 0..n. */
export function buildHistoryTables(draws: LottoDraw[], includeBonus: boolean) {
  const n = draws.length;
  const hit: Uint8Array[] = [];
  const prefix: Int32Array[] = [new Int32Array(46)];
  const gapAt: Int32Array[] = [];
  const last = new Int32Array(46).fill(-1);
  for (let t = 0; t <= n; t += 1) {
    const gap = new Int32Array(46);
    for (let i = 1; i <= 45; i += 1) gap[i] = last[i] < 0 ? t : t - 1 - last[i];
    gapAt.push(gap);
    if (t === n) break;
    const h = new Uint8Array(47);
    for (let i = 1; i <= 45; i += 1) if (drawContainsNumber(draws[t], i, includeBonus)) h[i] = 1;
    hit.push(h);
    const next = prefix[t].slice();
    for (let i = 1; i <= 45; i += 1) {
      next[i] += h[i];
      if (h[i]) last[i] = t;
    }
    prefix.push(next);
  }
  return { hit, prefix, gapAt };
}
