import type { CombinationFilterConfig } from '../types/lotto';
import { getDecadeIndex } from './ballColors';

export const DEFAULT_COMBINATION_FILTER: CombinationFilterConfig = {
  enabled: true,
  minSum: 100,
  maxSum: 175,
  minOdd: 2,
  maxOdd: 4,
  minHigh: 2,
  maxHigh: 4,
  maxConsecutive: 2,
  maxSameDecade: 3,
  minAC: 7,
};

export interface TicketMetrics {
  sum: number;
  oddCount: number;
  highCount: number;
  maxConsecutive: number;
  maxSameDecade: number;
  ac: number;
}

export function calculateAC(numbers: number[]): number {
  const sorted = [...numbers].sort((a, b) => a - b);
  const diffs = new Set<number>();
  for (let i = 0; i < sorted.length; i += 1) {
    for (let j = i + 1; j < sorted.length; j += 1) {
      diffs.add(sorted[j] - sorted[i]);
    }
  }
  return diffs.size - (sorted.length - 1);
}

export function computeTicketMetrics(numbers: number[]): TicketMetrics {
  const sorted = [...numbers].sort((a, b) => a - b);
  let sum = 0;
  let oddCount = 0;
  let highCount = 0;
  let maxConsecutive = 1;
  let curConsecutive = 1;
  const decadeCounts = [0, 0, 0, 0, 0];

  for (let i = 0; i < sorted.length; i += 1) {
    const n = sorted[i];
    sum += n;
    if (n % 2 === 1) oddCount += 1;
    if (n >= 23) highCount += 1;
    decadeCounts[getDecadeIndex(n)] += 1;
    if (i > 0) {
      if (sorted[i] === sorted[i - 1] + 1) {
        curConsecutive += 1;
        if (curConsecutive > maxConsecutive) {
          maxConsecutive = curConsecutive;
        }
      } else {
        curConsecutive = 1;
      }
    }
  }

  return {
    sum,
    oddCount,
    highCount,
    maxConsecutive,
    maxSameDecade: Math.max(...decadeCounts),
    ac: calculateAC(sorted),
  };
}

export function passesCombinationFilter(
  numbers: number[],
  filter: CombinationFilterConfig,
): boolean {
  if (!filter.enabled) return true;
  const m = computeTicketMetrics(numbers);
  if (m.sum < filter.minSum || m.sum > filter.maxSum) return false;
  if (m.oddCount < filter.minOdd || m.oddCount > filter.maxOdd) return false;
  if (m.highCount < filter.minHigh || m.highCount > filter.maxHigh) return false;
  if (m.maxConsecutive > filter.maxConsecutive) return false;
  if (m.maxSameDecade > filter.maxSameDecade) return false;
  if (m.ac < filter.minAC) return false;
  return true;
}

export function evaluateMatchRank(
  ticketNumbers: number[],
  actualNumbers: number[],
  actualBonus: number,
): { matchCount: number; bonusMatch: boolean; rank: 1 | 2 | 3 | 4 | 5 | 0; label: string } {
  const actualSet = new Set(actualNumbers);
  let matchCount = 0;
  let bonusMatch = false;
  for (const n of ticketNumbers) {
    if (actualSet.has(n)) matchCount += 1;
    else if (n === actualBonus) bonusMatch = true;
  }

  if (matchCount === 6) return { matchCount, bonusMatch, rank: 1, label: '1등' };
  if (matchCount === 5 && bonusMatch) return { matchCount, bonusMatch, rank: 2, label: '2등' };
  if (matchCount === 5) return { matchCount, bonusMatch, rank: 3, label: '3등' };
  if (matchCount === 4) return { matchCount, bonusMatch, rank: 4, label: '4등' };
  if (matchCount === 3) return { matchCount, bonusMatch, rank: 5, label: '5등' };
  return { matchCount, bonusMatch, rank: 0, label: `${matchCount}개 일치` };
}
