import type {
  GeneratedPensionTicket,
  PensionDraw,
  PensionFilterConfig,
  PensionRank,
  SingleTicketEvalResult,
  SixDigits,
  TicketSetEvalResult,
} from '../types/p720';

/**
 * 연금복권 720+ 공식 당첨금 (세전 환산 기준)
 * - 1등: 월 700만원 × 20년 = 1,680,000,000원
 * - 2등 / 보너스: 월 100만원 × 10년 = 120,000,000원
 */
export const PENSION_PRIZES: Record<1 | 2 | 3 | 4 | 5 | 6 | 7 | 'bonus', number> = {
  1: 1680000000,
  2: 120000000,
  3: 1000000,
  4: 100000,
  5: 50000,
  6: 5000,
  7: 1000,
  bonus: 120000000,
};

export const DEFAULT_PENSION_FILTER: PensionFilterConfig = {
  enabled: true,
  minSum: 15,
  maxSum: 39,
  minOdd: 1,
  maxOdd: 5,
  minHigh: 1,
  maxHigh: 5,
  maxRepeatDigit: 3,
  maxConsecutiveSame: 2,
  maxConsecutiveRun: 3,
};

export interface PensionTicketMetrics {
  sum: number;
  oddCount: number;
  highCount: number;
  maxRepeatDigit: number;
  maxConsecutiveSame: number;
  maxConsecutiveRun: number;
}

export function computePensionMetrics(digits: SixDigits | number[]): PensionTicketMetrics {
  let sum = 0;
  let oddCount = 0;
  let highCount = 0;
  const counts = new Array(10).fill(0);

  let maxConsecutiveSame = 1;
  let curSame = 1;
  let maxConsecutiveRun = 1;
  let curAsc = 1;
  let curDesc = 1;

  for (let i = 0; i < digits.length; i += 1) {
    const d = digits[i];
    sum += d;
    if (d % 2 === 1) oddCount += 1;
    if (d >= 5) highCount += 1;
    if (d >= 0 && d <= 9) counts[d] += 1;

    if (i > 0) {
      const prev = digits[i - 1];
      if (d === prev) {
        curSame += 1;
        if (curSame > maxConsecutiveSame) maxConsecutiveSame = curSame;
      } else {
        curSame = 1;
      }

      if (d === prev + 1) {
        curAsc += 1;
        curDesc = 1;
        if (curAsc > maxConsecutiveRun) maxConsecutiveRun = curAsc;
      } else if (d === prev - 1) {
        curDesc += 1;
        curAsc = 1;
        if (curDesc > maxConsecutiveRun) maxConsecutiveRun = curDesc;
      } else {
        curAsc = 1;
        curDesc = 1;
      }
    }
  }

  return {
    sum,
    oddCount,
    highCount,
    maxRepeatDigit: Math.max(...counts),
    maxConsecutiveSame,
    maxConsecutiveRun,
  };
}

export function passesPensionFilter(
  digits: SixDigits | number[],
  filter: PensionFilterConfig,
): boolean {
  if (!filter.enabled) return true;
  const m = computePensionMetrics(digits);
  if (m.sum < filter.minSum || m.sum > filter.maxSum) return false;
  if (m.oddCount < filter.minOdd || m.oddCount > filter.maxOdd) return false;
  if (m.highCount < filter.minHigh || m.highCount > filter.maxHigh) return false;
  if (m.maxRepeatDigit > filter.maxRepeatDigit) return false;
  if (m.maxConsecutiveSame > filter.maxConsecutiveSame) return false;
  if (m.maxConsecutiveRun > filter.maxConsecutiveRun) return false;
  return true;
}

export function countSuffixMatches(a: readonly number[], b: readonly number[]): number {
  let matched = 0;
  for (let i = 5; i >= 0; i -= 1) {
    if (a[i] === b[i]) {
      matched += 1;
    } else {
      break;
    }
  }
  return matched;
}

export function countPositionMatches(a: readonly number[], b: readonly number[]): number {
  let matched = 0;
  for (let i = 0; i < 6; i += 1) {
    if (a[i] === b[i]) matched += 1;
  }
  return matched;
}

export function evaluateSinglePensionTicket(
  ticketGroup: number,
  ticketDigits: SixDigits | number[],
  actualDraw: PensionDraw,
): SingleTicketEvalResult {
  const suffixMatchLen = countSuffixMatches(ticketDigits, actualDraw.digits);
  const posMatchedCount = countPositionMatches(ticketDigits, actualDraw.digits);
  const bonusMatched = countSuffixMatches(ticketDigits, actualDraw.bonusDigits) === 6;

  let mainRank: PensionRank = 0;
  let mainLabel = '낙첨';
  let mainPrize = 0;

  if (suffixMatchLen === 6) {
    if (ticketGroup === actualDraw.group) {
      mainRank = 1;
      mainLabel = '1등';
      mainPrize = PENSION_PRIZES[1];
    } else {
      mainRank = 2;
      mainLabel = '2등';
      mainPrize = PENSION_PRIZES[2];
    }
  } else if (suffixMatchLen === 5) {
    mainRank = 3;
    mainLabel = '3등';
    mainPrize = PENSION_PRIZES[3];
  } else if (suffixMatchLen === 4) {
    mainRank = 4;
    mainLabel = '4등';
    mainPrize = PENSION_PRIZES[4];
  } else if (suffixMatchLen === 3) {
    mainRank = 5;
    mainLabel = '5등';
    mainPrize = PENSION_PRIZES[5];
  } else if (suffixMatchLen === 2) {
    mainRank = 6;
    mainLabel = '6등';
    mainPrize = PENSION_PRIZES[6];
  } else if (suffixMatchLen === 1) {
    mainRank = 7;
    mainLabel = '7등';
    mainPrize = PENSION_PRIZES[7];
  }

  const bonusPrize = bonusMatched ? PENSION_PRIZES.bonus : 0;

  return {
    mainRank,
    mainLabel,
    mainPrize,
    bonusMatched,
    bonusPrize,
    totalPrize: mainPrize + bonusPrize,
    suffixMatchLen,
    posMatchedCount,
  };
}

export function evaluateGeneratedTicket(
  ticket: Pick<GeneratedPensionTicket, 'mode' | 'group' | 'groups' | 'digits'>,
  actualDraw: PensionDraw,
): TicketSetEvalResult {
  const groupsToEval =
    ticket.groups && ticket.groups.length > 0
      ? ticket.groups
      : ticket.mode === 'allGroupsSet'
        ? [1, 2, 3, 4, 5]
        : [ticket.group ?? 1];

  const rankCounts: Record<1 | 2 | 3 | 4 | 5 | 6 | 7 | 'bonus', number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0,
    7: 0,
    bonus: 0,
  };

  let bestMainRank: PensionRank = 0;
  let hasBonus = false;
  let totalPrize = 0;
  let suffixMatchLen = 0;

  for (const g of groupsToEval) {
    const res = evaluateSinglePensionTicket(g, ticket.digits, actualDraw);
    suffixMatchLen = Math.max(suffixMatchLen, res.suffixMatchLen);
    if (res.mainRank > 0) {
      const rankKey = res.mainRank as 1 | 2 | 3 | 4 | 5 | 6 | 7;
      rankCounts[rankKey] += 1;
      if (bestMainRank === 0 || res.mainRank < bestMainRank) {
        bestMainRank = res.mainRank;
      }
    }
    if (res.bonusMatched) {
      hasBonus = true;
      rankCounts.bonus += 1;
    }
    totalPrize += res.totalPrize;
  }

  const totalCost = groupsToEval.length * 1000;
  const parts: string[] = [];
  for (const r of [1, 2, 3, 4, 5, 6, 7] as const) {
    if (rankCounts[r] > 0) {
      parts.push(rankCounts[r] > 1 ? `${r}등 ${rankCounts[r]}매` : `${r}등`);
    }
  }
  if (rankCounts.bonus > 0) {
    parts.push(rankCounts.bonus > 1 ? `보너스 ${rankCounts.bonus}매` : '보너스');
  }

  return {
    bestMainRank,
    hasBonus,
    totalPrize,
    totalCost,
    netProfit: totalPrize - totalCost,
    rankCounts,
    bestLabel: parts.length > 0 ? parts.join(' + ') : '낙첨',
    suffixMatchLen,
  };
}

export function formatKrwCompact(amount: number): string {
  if (amount >= 100000000) {
    const eok = amount / 100000000;
    return `${Number.isInteger(eok) ? eok : eok.toFixed(1)}억원`;
  }
  if (amount >= 10000) {
    return `${Math.round(amount / 10000).toLocaleString()}만원`;
  }
  return `${amount.toLocaleString()}원`;
}

export function formatSixDigits(digits: SixDigits | number[]): string {
  return digits.map((d) => String(d)).join('');
}
