import type {
  BackupCandidate,
  DigitSource,
  GeneratedPensionTicket,
  PensionDraw,
  SavedPensionTicketSet,
  SixDigits,
} from '../types/p720';
import { computePensionMetrics, evaluateGeneratedTicket } from './pensionRules';
import { applyReplacement, markTicketSoldOut, type ReplacementCandidate } from './soldOutReplace';

/** 한 회차에 구매 번호로 저장할 수 있는 최대 장수(1장 1,000원 → 100,000원). */
export const MAX_SHEETS_PER_ROUND = 100;
export const SHEET_PRICE_WON = 1000;

export interface SaveTicketsResult {
  savedCombos: number;
  savedSheets: number;
}

/** 조합 하나가 차지하는 장수: 5조 세트는 5장, 낱장은 1장. */
export function ticketSheetCount(
  ticket: Pick<GeneratedPensionTicket, 'mode' | 'groups'>,
): number {
  return ticket.groups?.length || (ticket.mode === 'allGroupsSet' ? 5 : 1);
}

export function countSheets(tickets: ReadonlyArray<Pick<GeneratedPensionTicket, 'mode' | 'groups'>>): number {
  return tickets.reduce((sum, t) => sum + ticketSheetCount(t), 0);
}

/** 이미 저장된 세트 중 해당 회차의 장수 합. */
export function countSavedSheets(savedTickets: SavedPensionTicketSet[], round: number): number {
  return savedTickets
    .filter((s) => s.targetRound === round)
    .reduce((sum, s) => sum + countSheets(s.tickets), 0);
}

/**
 * 남은 장수 안에서 앞쪽 조합부터 담는다. 5조 세트는 쪼개지 않으므로,
 * 다음 조합이 남은 장수보다 크면 거기서 멈춘다.
 */
export function fitTicketsToSheetLimit(
  tickets: GeneratedPensionTicket[],
  remainingSheets: number,
): { tickets: GeneratedPensionTicket[]; sheets: number } {
  const out: GeneratedPensionTicket[] = [];
  let sheets = 0;
  for (const t of tickets) {
    const n = ticketSheetCount(t);
    if (sheets + n > remainingSheets) break;
    out.push(t);
    sheets += n;
  }
  return { tickets: out, sheets };
}

/** 추첨이 끝난 회차에서 당첨금이 나온 조합이 하나라도 있는지(삭제 잠금 기준). */
export function setHasWinningTicket(
  ticketSet: Pick<SavedPensionTicketSet, 'tickets'>,
  draw: PensionDraw | undefined,
): boolean {
  if (!draw) return false;
  return ticketSet.tickets.some((t) => evaluateGeneratedTicket(t, draw).totalPrize > 0);
}

/** 저장함 삭제 모드에서 고른 조합. 세트 id → 그 세트에서 고른 조합 번호(ticket.index) 목록. */
export type TicketSelection = Record<string, number[]>;

export interface RemoveTicketsResult {
  sets: SavedPensionTicketSet[];
  removedCombos: number;
  /** 당첨 조합이라 지우지 않은 개수 */
  skippedWinning: number;
}

/**
 * 고른 조합을 저장 세트에서 뺀다. 당첨금이 나온 조합은 고른 목록에 있어도 지우지 않는다.
 * 조합이 하나도 안 남은 세트는 세트째 사라진다. 남은 조합의 index·slotIndex는 그대로 둔다
 * (항목 번호가 바뀌지 않게).
 */
export function removeTicketsFromSets(
  sets: SavedPensionTicketSet[],
  selection: TicketSelection,
  draws: PensionDraw[],
): RemoveTicketsResult {
  const drawByRound = new Map<number, PensionDraw>();
  for (const d of draws) drawByRound.set(d.round, d);

  let removedCombos = 0;
  let skippedWinning = 0;
  const next: SavedPensionTicketSet[] = [];

  for (const set of sets) {
    const picked = selection[set.id];
    if (!picked || picked.length === 0) {
      next.push(set);
      continue;
    }
    const pickedSet = new Set(picked);
    const draw = drawByRound.get(set.targetRound);
    const kept: GeneratedPensionTicket[] = [];
    for (const t of set.tickets) {
      if (!pickedSet.has(t.index)) {
        kept.push(t);
        continue;
      }
      if (draw && evaluateGeneratedTicket(t, draw).totalPrize > 0) {
        skippedWinning += 1;
        kept.push(t);
        continue;
      }
      removedCombos += 1;
    }
    if (kept.length > 0) next.push({ ...set, tickets: kept });
  }

  return { sets: next, removedCombos, skippedWinning };
}

const DEFAULT_STAT_SOURCES: [
  DigitSource,
  DigitSource,
  DigitSource,
  DigitSource,
  DigitSource,
  DigitSource,
] = ['STAT', 'STAT', 'STAT', 'STAT', 'STAT', 'STAT'];

/**
 * 저장된 티켓의 실구매 체크 상태를 토글합니다.
 */
export function toggleTicketPurchased(
  ticketSet: SavedPensionTicketSet,
  ticketIndex: number,
): SavedPensionTicketSet {
  return {
    ...ticketSet,
    tickets: ticketSet.tickets.map((t) =>
      t.index === ticketIndex ? { ...t, purchased: !t.purchased } : t,
    ),
  };
}

/**
 * 품절 대안 후보 중 하나를 해당 항목의 대표 번호로 승격하고 실구매 표식을 남깁니다.
 * 기존 대표 번호는 backups 배열의 해당 위치로 이동해 메타데이터를 보존합니다.
 */
export function promoteBackupToPrimary(
  ticketSet: SavedPensionTicketSet,
  ticketIndex: number,
  backupIndex: number,
): SavedPensionTicketSet {
  return {
    ...ticketSet,
    tickets: ticketSet.tickets.map((t) => {
      if (t.index !== ticketIndex) return t;
      const backups = Array.isArray(t.backups) ? t.backups : [];
      const targetBackup = backups[backupIndex];
      if (!targetBackup) return t;

      const hasOriginalInBackups = backups.some((b) => b.isOriginalPrimary);
      const isCurrentOriginal = !hasOriginalInBackups;

      const demoted: BackupCandidate = {
        group: t.mode === 'allGroupsSet' ? null : t.group,
        digits: [...t.digits] as SixDigits,
        compositeScore: t.compositeScore,
        note: isCurrentOriginal
          ? '원래 추천 대표 번호'
          : (t.summary && !t.summary.startsWith('품절 대안 실구매')
              ? t.summary
              : '이전 선택 대안'),
        digitSources: [...t.digitSources] as [
          DigitSource,
          DigitSource,
          DigitSource,
          DigitSource,
          DigitSource,
          DigitSource,
        ],
        groupSource: t.groupSource,
        maskedPositions: [...(t.maskedPositions || [])],
        summary: t.summary,
        isOriginalPrimary: isCurrentOriginal,
      };

      const nextDigits = [...targetBackup.digits] as SixDigits;
      const metrics = computePensionMetrics(nextDigits);
      const nextBackups = backups.map((b, idx) => (idx === backupIndex ? demoted : b));

      const nextTicket: GeneratedPensionTicket = {
        ...t,
        group: t.mode === 'allGroupsSet' ? null : (targetBackup.group ?? t.group),
        digits: nextDigits,
        digitSources: targetBackup.digitSources
          ? ([...targetBackup.digitSources] as [
              DigitSource,
              DigitSource,
              DigitSource,
              DigitSource,
              DigitSource,
              DigitSource,
            ])
          : DEFAULT_STAT_SOURCES,
        groupSource: targetBackup.groupSource ?? 'STAT',
        maskedPositions: targetBackup.maskedPositions
          ? [...targetBackup.maskedPositions]
          : [],
        sum: metrics.sum,
        oddCount: metrics.oddCount,
        highCount: metrics.highCount,
        maxRepeatDigit: metrics.maxRepeatDigit,
        maxConsecutiveSame: metrics.maxConsecutiveSame,
        maxConsecutiveRun: metrics.maxConsecutiveRun,
        compositeScore: targetBackup.compositeScore,
        summary:
          targetBackup.summary ??
          (targetBackup.isOriginalPrimary
            ? '원래 추천 대표 번호'
            : `품절 대안 실구매 (${targetBackup.note})`),
        backups: nextBackups,
        purchased: true,
      };

      return nextTicket;
    }),
  };
}

/**
 * 저장 세트에서 매진된 번호 하나를 후보로 통째로 바꾼다(실구매 표시는 해제된다).
 * 추첨이 끝난 회차의 되돌릴 수 없는 번호는 호출하는 쪽에서 막는다.
 */
export function replaceTicketInSet(
  ticketSet: SavedPensionTicketSet,
  ticketIndex: number,
  candidate: ReplacementCandidate,
): SavedPensionTicketSet {
  return {
    ...ticketSet,
    tickets: ticketSet.tickets.map((t) =>
      t.index === ticketIndex ? applyReplacement(t, candidate) : t,
    ),
  };
}

/** 저장 세트의 번호 하나에 "이 번호(후보)는 매진"이라고 기록한다. */
export function markSoldOutInSet(
  ticketSet: SavedPensionTicketSet,
  ticketIndex: number,
  key: string,
): SavedPensionTicketSet {
  return {
    ...ticketSet,
    tickets: ticketSet.tickets.map((t) => (t.index === ticketIndex ? markTicketSoldOut(t, key) : t)),
  };
}
