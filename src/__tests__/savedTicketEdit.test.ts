import { describe, expect, it } from 'vitest';
import type { GeneratedTicket, LottoDraw, SavedTicketSet } from '../types/lotto';
import { isWinningTicket, removeTicketsFromSets } from '../utils/savedTicketEdit';

const draw = { round: 100, date: '2026-01-01', numbers: [1, 2, 3, 4, 5, 6], bonus: 7 } as unknown as LottoDraw;

function ticket(index: number, numbers: number[], slipIndex = 1): GeneratedTicket {
  return {
    index,
    mode: 'auto',
    numbers,
    sources: {},
    sum: 0,
    oddCount: 0,
    highCount: 0,
    ac: 0,
    maxConsecutive: 0,
    compositeScore: 0,
    summary: '',
    slipIndex,
  } as GeneratedTicket;
}

const WIN = [1, 2, 3, 10, 11, 12]; // 3개 일치 → 5등
const LOSE_A = [20, 21, 22, 23, 24, 25];
const LOSE_B = [30, 31, 32, 33, 34, 35];

function makeSet(id: string, round: number, tickets: GeneratedTicket[]): SavedTicketSet {
  return { id, createdAt: '2026-01-01T00:00:00Z', targetRound: round, presetName: 'x', tickets };
}

describe('저장함 삭제 모드: 고른 게임 지우기(로또)', () => {
  it('당첨 판정은 추첨이 끝난 회차에서만 한다', () => {
    expect(isWinningTicket(ticket(1, WIN), draw)).toBe(true);
    expect(isWinningTicket(ticket(1, LOSE_A), draw)).toBe(false);
    expect(isWinningTicket(ticket(1, WIN), undefined)).toBe(false);
  });

  it('고른 낙첨 게임만 지우고 나머지의 번호(index·slipIndex)는 그대로 둔다', () => {
    const sets = [makeSet('s1', 100, [ticket(1, LOSE_A, 1), ticket(2, LOSE_B, 1), ticket(6, LOSE_A, 2)])];
    const r = removeTicketsFromSets(sets, { s1: [2] }, [draw]);
    expect(r.removedGames).toBe(1);
    expect(r.sets[0].tickets.map((t) => [t.index, t.slipIndex])).toEqual([[1, 1], [6, 2]]);
  });

  it('당첨 게임은 고른 목록에 있어도 지우지 않는다', () => {
    const sets = [makeSet('s1', 100, [ticket(1, WIN), ticket(2, LOSE_A)])];
    const r = removeTicketsFromSets(sets, { s1: [1, 2] }, [draw]);
    expect(r.removedGames).toBe(1);
    expect(r.skippedWinning).toBe(1);
    expect(r.sets[0].tickets.map((t) => t.index)).toEqual([1]);
  });

  it('추첨 전 회차의 게임은 모두 지울 수 있다', () => {
    const sets = [makeSet('s1', 101, [ticket(1, WIN), ticket(2, LOSE_A)])];
    const r = removeTicketsFromSets(sets, { s1: [1, 2] }, [draw]);
    expect(r.removedGames).toBe(2);
    expect(r.sets).toHaveLength(0);
  });

  it('게임이 하나도 안 남은 세트는 사라지고 다른 세트는 그대로다', () => {
    const sets = [makeSet('s1', 100, [ticket(1, LOSE_A)]), makeSet('s2', 100, [ticket(1, LOSE_B), ticket(2, LOSE_A)])];
    const r = removeTicketsFromSets(sets, { s1: [1] }, [draw]);
    expect(r.sets.map((s) => s.id)).toEqual(['s2']);
    expect(r.sets[0]).toBe(sets[1]);
  });

  it('용지 전체를 고르면 그 용지의 게임이 모두 빠지고 다른 용지는 남는다', () => {
    const sets = [makeSet('s1', 101, [ticket(1, LOSE_A, 1), ticket(2, LOSE_B, 1), ticket(6, LOSE_A, 2)])];
    const r = removeTicketsFromSets(sets, { s1: [1, 2] }, [draw]);
    expect(r.sets[0].tickets.map((t) => t.slipIndex)).toEqual([2]);
  });

  it('선택이 비어 있거나 없는 세트 id면 아무것도 바꾸지 않는다', () => {
    const sets = [makeSet('s1', 100, [ticket(1, LOSE_A)])];
    expect(removeTicketsFromSets(sets, {}, [draw]).removedGames).toBe(0);
    expect(removeTicketsFromSets(sets, { nope: [1] }, [draw]).sets).toEqual(sets);
  });
});
