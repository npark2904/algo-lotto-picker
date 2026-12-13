import { describe, expect, it } from 'vitest';
import type { GeneratedPensionTicket, PensionDraw, SavedPensionTicketSet } from '../types/p720';
import {
  buildP720ShareModel,
  buildP720ShareText,
  p720ShareComboCount,
  p720ShareHeight,
} from '../utils/shareP720';

function combo(index: number, slotIndex: number, group: number | null, digits: number[]): GeneratedPensionTicket {
  return {
    index,
    slotIndex,
    mode: group === null ? 'allGroupsSet' : 'singleTicket',
    group,
    groups: group === null ? [1, 2, 3, 4, 5] : [group],
    digits: digits as GeneratedPensionTicket['digits'],
  } as GeneratedPensionTicket;
}

function makeSet(counts: number[]): SavedPensionTicketSet {
  const tickets: GeneratedPensionTicket[] = [];
  let idx = 1;
  counts.forEach((n, s) => {
    for (let i = 0; i < n; i += 1) {
      tickets.push(combo(idx, s + 1, (idx % 5) + 1, [idx % 10, 1, 2, 3, 4, 5]));
      idx += 1;
    }
  });
  return { id: 'p1', createdAt: '2026-12-12T00:00:00Z', targetRound: 345, presetName: 'x', tickets };
}

const draw: PensionDraw = {
  round: 345,
  date: '2026-12-10',
  group: 2,
  digits: [9, 9, 2, 3, 4, 5],
  bonusDigits: [0, 0, 0, 0, 0, 0],
};

describe('buildP720ShareModel', () => {
  it('항목(슬롯)별로 조합을 묶는다', () => {
    const m = buildP720ShareModel(makeSet([12, 11]), undefined, true);
    expect(m.items.map((i) => i.no)).toEqual([1, 2]);
    expect(p720ShareComboCount(m)).toBe(23);
    expect(m.draw).toBeNull();
    expect(m.items[0].combos[0].hitSuffix).toBeNull();
  });

  it('전체 조 세트는 group이 null이다', () => {
    const set = makeSet([1]);
    set.tickets[0] = combo(1, 1, null, [1, 2, 3, 4, 5, 6]);
    expect(buildP720ShareModel(set, undefined, true).items[0].combos[0].group).toBeNull();
    expect(buildP720ShareText(buildP720ShareModel(set, undefined, true))).toContain('1) 1~5조 123456');
  });

  it('결과 포함이면 끝자리 일치와 등수 표시를 담는다', () => {
    const set = makeSet([1]);
    set.tickets[0] = combo(1, 1, 2, [0, 0, 2, 3, 4, 5]); // 끝 4자리 일치
    const m = buildP720ShareModel(set, draw, true);
    expect(m.draw?.round).toBe(345);
    expect(m.items[0].combos[0].hitSuffix).toBe(4);
    expect(m.items[0].combos[0].rankLabel).toBeTruthy();

    const off = buildP720ShareModel(set, draw, false);
    expect(off.draw).toBeNull();
    expect(off.items[0].combos[0].hitSuffix).toBeNull();
  });
});

describe('buildP720ShareText / height', () => {
  it('항목별 번호 글자를 만든다', () => {
    const text = buildP720ShareText(buildP720ShareModel(makeSet([2]), undefined, true));
    const lines = text.split('\n');
    expect(lines[0]).toBe('연금복권 720+ 345회차 (항목 1개 · 2조합)');
    expect(lines).toContain('[1번 항목]');
    expect(lines[3]).toMatch(/^1\) \d조 \d{6}$/);
  });

  it('조합 2열 배치 기준 높이(검증된 샘플과 같다)', () => {
    expect(p720ShareHeight(buildP720ShareModel(makeSet([12, 11]), undefined, true))).toBe(1060);
  });
});
