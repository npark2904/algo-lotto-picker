import { describe, expect, it } from 'vitest';
import type { GeneratedTicket } from '../types/lotto';
import { groupTicketsBySlip } from '../utils/purchasePlan';
import {
  LOTTO_ONLINE_LIMIT_WON,
  buildLottoAssistantRequestText,
  canRequestSlip,
} from '../utils/assistantRequest';

function ticket(index: number, numbers: number[], extra: Partial<GeneratedTicket> = {}): GeneratedTicket {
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
    ...extra,
  };
}

const fiveGames = (): GeneratedTicket[] =>
  [1, 2, 3, 4, 5].map((i) => ticket(i, [i, 10 + i, 20 + i, 30 + i, 40, 45]));

describe('로또 AI 비서 요청 문구', () => {
  it('용지 1장의 번호와 금액·한도·결제 전 확인을 담는다', () => {
    const [slip] = groupTicketsBySlip(fiveGames());
    const text = buildLottoAssistantRequestText(1254, slip) as string;
    expect(text).toContain('1254회차');
    expect(text).toContain('용지 1장');
    expect(text).toContain('[번호] 5게임 · 5,000원');
    expect(text).toContain('A) 01 11 21 31 40 45');
    expect(text).toContain('E) 05 15 25 35 40 45');
    expect(text).toContain('구매한도 5,000원 안에서');
    expect(text).toContain('결제 전에 번호와 금액을 저에게 확인받아 주세요');
    expect(text).toContain('[결과]');
    expect(text).not.toMatch(/@|비밀번호|password|token|카드번호/i);
  });

  it('요청은 용지 1장만 담는다(다른 용지 번호는 들어가지 않는다)', () => {
    const tickets = [...fiveGames(), ...[6, 7].map((i) => ticket(i, [2, 3, 4, 5, 6, 7 + i]))];
    const slips = groupTicketsBySlip(tickets);
    expect(slips).toHaveLength(2);
    const text = buildLottoAssistantRequestText(1254, slips[1]) as string;
    expect(text).toContain('[번호] 2게임 · 2,000원');
    expect(text).not.toContain('A) 01 11 21 31 40 45');
  });

  it('같은 줄 글자의 같은 번호는 게임 수로 묶는다', () => {
    const same = [1, 2, 3].map((i) => ticket(i, [1, 2, 3, 4, 5, 6], { groupKey: 'A' }));
    const [slip] = groupTicketsBySlip(same);
    const text = buildLottoAssistantRequestText(1254, slip) as string;
    expect(text).toContain('[번호] 3게임 · 3,000원');
    expect(text).toContain('A) 01 02 03 04 05 06 (3게임)');
    expect(text.match(/^A\) /gm)).toHaveLength(1);
  });

  it('한도를 넘는 용지는 요청하지 않는다', () => {
    const [slip] = groupTicketsBySlip(fiveGames());
    expect(canRequestSlip(slip)).toBe(true);
    const six = { ...slip, tickets: [...slip.tickets, ticket(6, [1, 2, 3, 4, 5, 6])] };
    expect(six.tickets.length * 1000).toBeGreaterThan(LOTTO_ONLINE_LIMIT_WON);
    expect(canRequestSlip(six)).toBe(false);
    expect(buildLottoAssistantRequestText(1254, six)).toBeNull();
    expect(canRequestSlip({ ...slip, tickets: [] })).toBe(false);
  });
});
