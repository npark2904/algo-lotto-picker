import { describe, expect, it } from 'vitest';
import type { GeneratedPensionTicket, PensionDraw, SavedPensionTicketSet } from '../types/p720';
import { removeTicketsFromSets } from '../utils/savedTickets';

const draw = {
  round: 100,
  date: '2026-01-01',
  group: 2,
  digits: [9, 8, 0, 3, 1, 7],
  bonusDigits: [0, 2, 3, 9, 8, 6],
} as unknown as PensionDraw;

function ticket(index: number, slotIndex: number, group: number, digits: number[]): GeneratedPensionTicket {
  return {
    index,
    slotIndex,
    mode: 'singleTicket',
    group,
    groups: [group],
    digits,
  } as unknown as GeneratedPensionTicket;
}

const WIN = (i: number, slot = 1) => ticket(i, slot, 2, [9, 8, 0, 3, 1, 7]); // 1등
const LOSE = (i: number, slot = 1) => ticket(i, slot, 1, [0, 0, 0, 0, 0, 0]);

function makeSet(id: string, round: number, tickets: GeneratedPensionTicket[]): SavedPensionTicketSet {
  return { id, createdAt: '2026-01-01T00:00:00Z', targetRound: round, presetName: 'x', tickets } as SavedPensionTicketSet;
}

describe('저장함 삭제 모드: 고른 조합 지우기(연금복권)', () => {
  it('낙첨 조합만 지우고 남은 조합의 index·slotIndex는 그대로 둔다', () => {
    const sets = [makeSet('s1', 100, [LOSE(1, 1), LOSE(2, 1), LOSE(3, 2)])];
    const r = removeTicketsFromSets(sets, { s1: [2] }, [draw]);
    expect(r.removedCombos).toBe(1);
    expect(r.sets[0].tickets.map((t) => [t.index, t.slotIndex])).toEqual([[1, 1], [3, 2]]);
  });

  it('당첨 조합은 고른 목록에 있어도 지우지 않는다', () => {
    const sets = [makeSet('s1', 100, [WIN(1), LOSE(2)])];
    const r = removeTicketsFromSets(sets, { s1: [1, 2] }, [draw]);
    expect(r.removedCombos).toBe(1);
    expect(r.skippedWinning).toBe(1);
    expect(r.sets[0].tickets.map((t) => t.index)).toEqual([1]);
  });

  it('추첨 전 회차의 조합은 모두 지울 수 있고, 비면 세트도 사라진다', () => {
    const sets = [makeSet('s1', 101, [WIN(1), LOSE(2)]), makeSet('s2', 100, [LOSE(1)])];
    const r = removeTicketsFor(sets);
    expect(r.sets.map((s) => s.id)).toEqual(['s2']);
    expect(r.removedCombos).toBe(2);
  });

  it('항목 전체를 고르면 그 항목만 빠진다', () => {
    const sets = [makeSet('s1', 101, [LOSE(1, 1), LOSE(2, 1), LOSE(3, 2)])];
    const r = removeTicketsFromSets(sets, { s1: [1, 2] }, [draw]);
    expect(r.sets[0].tickets.map((t) => t.slotIndex)).toEqual([2]);
  });

  it('선택이 없으면 그대로다', () => {
    const sets = [makeSet('s1', 100, [LOSE(1)])];
    expect(removeTicketsFromSets(sets, {}, [draw]).sets).toEqual(sets);
  });
});

function removeTicketsFor(sets: SavedPensionTicketSet[]) {
  return removeTicketsFromSets(sets, { s1: [1, 2] }, [draw]);
}
