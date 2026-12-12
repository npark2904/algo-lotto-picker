import type { LottoDraw, PredictorContext, PredictorPeriodUsage } from '../types/lotto';

/**
 * Draws an algorithm learns from when it follows the reference period:
 * the last max(filteredDraws.length, minRounds) draws of allDraws.
 * An empty filteredDraws means "no period" → all draws.
 */
export function resolveLearningDraws(ctx: PredictorContext, minRounds: number): LottoDraw[] {
  if (ctx.allDraws.length === 0) return ctx.filteredDraws;
  if (ctx.filteredDraws.length === 0) return ctx.allDraws;
  const size = Math.max(ctx.filteredDraws.length, Math.max(0, Math.floor(minRounds)));
  return size >= ctx.allDraws.length ? ctx.allDraws : ctx.allDraws.slice(-size);
}

/** Recency half-life in rounds from the params; 0 = off. NaN, negative, < 1 and non-numbers mean off. */
export function resolveDecayHalfLife(params: { decayHalfLife?: number } | undefined): number {
  const h = params?.decayHalfLife;
  return typeof h === 'number' && Number.isFinite(h) && h >= 1 ? h : 0;
}

/** Weight of a draw `age` rounds before the latest one. Exactly 1 when the half-life is off (0). */
export function decayWeight(age: number, halfLife: number): number {
  return halfLife > 0 ? Math.pow(0.5, age / halfLife) : 1;
}

/** Short label shown next to each algorithm: how it uses the reference period. */
export function describePeriodUsage(usage: PredictorPeriodUsage | undefined): string {
  if (!usage || usage.kind === 'full') return '전체 이력 사용';
  return usage.minRounds > 13 ? `참고 기간 적용(최소 ${usage.minRounds}회)` : '참고 기간 적용';
}
