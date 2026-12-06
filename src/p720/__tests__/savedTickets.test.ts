import { describe, expect, it } from 'vitest';
import type { SavedPensionTicketSet } from '../types/p720';
import { promoteBackupToPrimary, toggleTicketPurchased } from '../utils/savedTickets';

function createSampleSet(): SavedPensionTicketSet {
  return {
    id: 'p720-set-1',
    createdAt: '2026-12-06T12:00:00.000Z',
    targetRound: 345,
    presetName: '균형형 복합',
    tickets: [
      {
        index: 1,
        slotIndex: 1,
        mode: 'singleTicket',
        group: 2,
        groups: [2],
        digits: [1, 2, 3, 4, 5, 6],
        digitSources: ['A', 'A', 'STAT', 'STAT', 'STAT', 'STAT'],
        groupSource: 'A',
        maskedPositions: [0, 1],
        sum: 21,
        oddCount: 3,
        highCount: 2,
        maxRepeatDigit: 1,
        maxConsecutiveSame: 1,
        maxConsecutiveRun: 6,
        compositeScore: 82.4,
        strategyLabel: '균형형',
        summary: 'A직감 2자리 유지',
        backups: [
          {
            group: 4,
            digits: [9, 8, 7, 6, 5, 6],
            compositeScore: 79.1,
            note: '끝 2자리 유지 · 앞자리 변형 대안',
          },
          {
            group: 5,
            digits: [0, 1, 0, 2, 0, 3],
            compositeScore: 77.5,
            note: '차순위 통계 조합 대안',
          },
        ],
      },
      {
        index: 2,
        slotIndex: 2,
        mode: 'allGroupsSet',
        group: null,
        groups: [1, 2, 3, 4, 5],
        digits: [3, 3, 4, 4, 5, 5],
        digitSources: ['STAT', 'STAT', 'STAT', 'STAT', 'STAT', 'STAT'],
        groupSource: 'STAT',
        maskedPositions: [],
        sum: 24,
        oddCount: 4,
        highCount: 2,
        maxRepeatDigit: 2,
        maxConsecutiveSame: 2,
        maxConsecutiveRun: 2,
        compositeScore: 75.0,
        strategyLabel: '균형형',
        summary: '통계 추천',
        backups: [
          {
            group: 1,
            digits: [7, 7, 8, 8, 5, 5],
            compositeScore: 73.2,
            note: '끝 2자리 유지 · 앞자리 변형 대안',
          },
        ],
      },
    ],
  };
}

describe('savedTickets utils', () => {
  it('toggles purchased flag on the target ticket only', () => {
    const base = createSampleSet();
    const toggled = toggleTicketPurchased(base, 1);

    expect(toggled.tickets[0].purchased).toBe(true);
    expect(toggled.tickets[1].purchased).toBeUndefined();

    const toggledBack = toggleTicketPurchased(toggled, 1);
    expect(toggledBack.tickets[0].purchased).toBe(false);
  });

  it('promotes a backup candidate to primary, marks purchased, and preserves original primary', () => {
    const base = createSampleSet();
    const promoted = promoteBackupToPrimary(base, 1, 0);

    const t1 = promoted.tickets[0];
    expect(t1.purchased).toBe(true);
    expect(t1.group).toBe(4);
    expect(t1.digits).toEqual([9, 8, 7, 6, 5, 6]);
    expect(t1.sum).toBe(41);
    expect(t1.compositeScore).toBe(79.1);
    expect(t1.backups[0].group).toBe(2);
    expect(t1.backups[0].digits).toEqual([1, 2, 3, 4, 5, 6]);
    expect(t1.backups[0].isOriginalPrimary).toBe(true);
    expect(t1.backups[0].note).toBe('원래 추천 대표 번호');

    // Swapping back restores original primary digits, group, and digitSources
    const restored = promoteBackupToPrimary(promoted, 1, 0);
    expect(restored.tickets[0].group).toBe(2);
    expect(restored.tickets[0].digits).toEqual([1, 2, 3, 4, 5, 6]);
    expect(restored.tickets[0].digitSources).toEqual(['A', 'A', 'STAT', 'STAT', 'STAT', 'STAT']);
    expect(restored.tickets[0].purchased).toBe(true);
  });

  it('keeps group as null when promoting backup for allGroupsSet mode', () => {
    const base = createSampleSet();
    const promoted = promoteBackupToPrimary(base, 2, 0);

    expect(promoted.tickets[1].mode).toBe('allGroupsSet');
    expect(promoted.tickets[1].group).toBeNull();
    expect(promoted.tickets[1].groups).toEqual([1, 2, 3, 4, 5]);
    expect(promoted.tickets[1].digits).toEqual([7, 7, 8, 8, 5, 5]);
    expect(promoted.tickets[1].purchased).toBe(true);
  });
});
