import type {
  BackupCandidate,
  DigitSource,
  GeneratedPensionTicket,
  SavedPensionTicketSet,
  SixDigits,
} from '../types/p720';
import { computePensionMetrics } from './pensionRules';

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
