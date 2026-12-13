import { describe, expect, it } from 'vitest';
import type { GeneratedTicket, LottoDraw, SavedTicketSet } from '../types/lotto';
import {
  buildLottoShareModel,
  buildLottoShareText,
  lottoShareGameCount,
  lottoShareHeight,
} from '../utils/shareLotto';

function ticket(index: number, numbers: number[]): GeneratedTicket {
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
    slipIndex: Math.floor((index - 1) / 5) + 1,
    rowLetter: (['A', 'B', 'C', 'D', 'E'] as const)[(index - 1) % 5],
  };
}

function makeSet(slips: number): SavedTicketSet {
  const tickets: GeneratedTicket[] = [];
  for (let i = 1; i <= slips * 5; i += 1) {
    tickets.push(ticket(i, [i % 40 + 1, 41, 42, 43, 44, 45].sort((a, b) => a - b)));
  }
  return { id: 's1', createdAt: '2026-12-12T00:00:00Z', targetRound: 1254, presetName: 'x', tickets };
}

const draw: LottoDraw = {
  round: 1254,
  date: '2026-12-12',
  numbers: [41, 42, 43, 7, 8, 9],
  bonus: 10,
} as LottoDraw;

describe('buildLottoShareModel', () => {
  it('용지·게임 순서와 줄 글자(A~E)를 유지한다', () => {
    const m = buildLottoShareModel(makeSet(7), undefined, true);
    expect(m.round).toBe(1254);
    expect(m.slips).toHaveLength(7);
    expect(lottoShareGameCount(m)).toBe(35);
    expect(m.slips[0].games.map((g) => g.letter)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(m.draw).toBeNull();
    expect(m.slips[0].games[0].rank).toBeNull();
  });

  it('추첨된 회차는 결과(일치 개수·등수)를 담고, 끄면 담지 않는다', () => {
    const on = buildLottoShareModel(makeSet(1), draw, true);
    expect(on.draw?.round).toBe(1254);
    const g = on.slips[0].games[0];
    expect(g.matchCount).toBeGreaterThanOrEqual(3);
    expect(g.rank).toBe(5);

    const off = buildLottoShareModel(makeSet(1), draw, false);
    expect(off.draw).toBeNull();
    expect(off.slips[0].games[0].matchCount).toBeNull();
  });
});

describe('buildLottoShareText', () => {
  it('번호를 두 자리로 맞춘 용지별 글자를 만든다', () => {
    const text = buildLottoShareText(buildLottoShareModel(makeSet(2), undefined, true));
    const lines = text.split('\n');
    expect(lines[0]).toBe('로또 6/45 1254회차 (용지 2장 · 10게임)');
    expect(lines).toContain('[1번 용지]');
    expect(lines).toContain('[2번 용지]');
    expect(lines[3]).toMatch(/^A {2}\d{2} \d{2} \d{2} \d{2} \d{2} \d{2}$/);
  });

  it('결과 포함이면 당첨번호와 등수를 덧붙인다', () => {
    const text = buildLottoShareText(buildLottoShareModel(makeSet(1), draw, true));
    expect(text).toContain('1254회 당첨번호: 07 08 09 41 42 43 + 10');
    expect(text).toContain('→ 5등');
  });
});

describe('lottoShareHeight', () => {
  it('용지 2열 배치 기준 높이(결과 표시 시 당첨번호 줄 + 간격 포함)', () => {
    expect(lottoShareHeight(buildLottoShareModel(makeSet(7), undefined, true))).toBe(1736);
    expect(lottoShareHeight(buildLottoShareModel(makeSet(3), draw, true))).toBe(1006);
  });
});
