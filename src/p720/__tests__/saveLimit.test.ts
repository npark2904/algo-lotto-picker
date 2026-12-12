import { describe, expect, it } from 'vitest';
import type { GeneratedPensionTicket, PensionDraw, SavedPensionTicketSet } from '../types/p720';
import {
  MAX_SHEETS_PER_ROUND,
  countSavedSheets,
  countSheets,
  fitTicketsToSheetLimit,
  setHasWinningTicket,
  ticketSheetCount,
} from '../utils/savedTickets';

function ticket(index: number, mode: 'allGroupsSet' | 'singleTicket', digits = [1, 2, 3, 4, 5, 6]) {
  return {
    index,
    slotIndex: 1,
    mode,
    group: mode === 'allGroupsSet' ? null : 2,
    groups: mode === 'allGroupsSet' ? [1, 2, 3, 4, 5] : [2],
    digits,
    backups: [],
  } as unknown as GeneratedPensionTicket;
}

function savedSet(round: number, tickets: GeneratedPensionTicket[]): SavedPensionTicketSet {
  return { id: `s-${round}-${tickets.length}`, createdAt: '2026-12-12T00:00:00Z', targetRound: round, presetName: 'x', tickets };
}

describe('연금복권 회차당 저장 한도', () => {
  it('한도는 100장(100,000원)이다', () => {
    expect(MAX_SHEETS_PER_ROUND).toBe(100);
  });

  it('세트는 5장, 낱장은 1장으로 센다', () => {
    expect(ticketSheetCount(ticket(1, 'allGroupsSet'))).toBe(5);
    expect(ticketSheetCount(ticket(2, 'singleTicket'))).toBe(1);
    expect(countSheets([ticket(1, 'allGroupsSet'), ticket(2, 'singleTicket'), ticket(3, 'singleTicket')])).toBe(7);
  });

  it('이미 저장된 장수는 해당 회차만 합한다', () => {
    const sets = [
      savedSet(300, [ticket(1, 'allGroupsSet'), ticket(2, 'singleTicket')]),
      savedSet(300, [ticket(3, 'allGroupsSet')]),
      savedSet(299, [ticket(4, 'allGroupsSet')]),
    ];
    expect(countSavedSheets(sets, 300)).toBe(11);
    expect(countSavedSheets(sets, 299)).toBe(5);
    expect(countSavedSheets(sets, 301)).toBe(0);
  });

  it('남은 장수 안에서 앞쪽 조합부터 담고 세트를 쪼개지 않는다', () => {
    const list = [ticket(1, 'allGroupsSet'), ticket(2, 'allGroupsSet'), ticket(3, 'singleTicket')];
    expect(fitTicketsToSheetLimit(list, 100).tickets).toHaveLength(3);
    const fit10 = fitTicketsToSheetLimit(list, 10);
    expect(fit10.tickets.map((t) => t.index)).toEqual([1, 2]);
    expect(fit10.sheets).toBe(10);
    const fit11 = fitTicketsToSheetLimit(list, 11);
    expect(fit11.tickets.map((t) => t.index)).toEqual([1, 2, 3]);
    expect(fit11.sheets).toBe(11);
    // 두 번째 세트가 들어가지 않으면 뒤의 낱장이 남아 있어도 거기서 멈춘다(순서 유지)
    const fit7 = fitTicketsToSheetLimit(list, 7);
    expect(fit7.tickets.map((t) => t.index)).toEqual([1]);
    // 남은 4장: 첫 세트(5장)가 들어가지 않으므로 아무것도 담지 않는다
    const fit4 = fitTicketsToSheetLimit(list, 4);
    expect(fit4.tickets).toHaveLength(0);
    expect(fit4.sheets).toBe(0);
    expect(fitTicketsToSheetLimit(list, 0).tickets).toHaveLength(0);
  });

  it('최대 20세트×5장=100장이 정확히 한도에 맞는다', () => {
    const list = Array.from({ length: 21 }, (_, i) => ticket(i + 1, 'allGroupsSet'));
    const fit = fitTicketsToSheetLimit(list, MAX_SHEETS_PER_ROUND);
    expect(fit.tickets).toHaveLength(20);
    expect(fit.sheets).toBe(100);
  });
});

describe('연금복권 저장 세트 삭제 잠금', () => {
  const draw = {
    round: 300,
    group: 1,
    digits: [1, 2, 3, 4, 5, 6],
    bonusDigits: [0, 0, 0, 0, 0, 0],
    date: '2026-12-10',
  } as unknown as PensionDraw;

  it('추첨 전이면 잠기지 않는다', () => {
    expect(setHasWinningTicket(savedSet(300, [ticket(1, 'allGroupsSet')]), undefined)).toBe(false);
  });

  it('당첨금이 나온 조합이 있으면 잠긴다', () => {
    // 1조 123456 = 1등 → 5조 세트 중 1조가 당첨
    expect(setHasWinningTicket(savedSet(300, [ticket(1, 'allGroupsSet', [1, 2, 3, 4, 5, 6])]), draw)).toBe(true);
  });

  it('당첨이 없으면 잠기지 않는다', () => {
    expect(setHasWinningTicket(savedSet(300, [ticket(1, 'allGroupsSet', [9, 9, 9, 9, 9, 9])]), draw)).toBe(false);
  });
});
