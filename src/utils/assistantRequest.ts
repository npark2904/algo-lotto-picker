import type { GeneratedTicket, SlipGroupKey } from '../types/lotto';
import { SLIP_GROUP_KEYS, type GroupedSlipTickets } from './purchasePlan';

/** 동행복권 온라인 구매한도(1인 주당). 용지 1장(5게임)이 한도와 같다. */
export const LOTTO_ONLINE_LIMIT_WON = 5000;
export const LOTTO_GAME_PRICE_WON = 1000;

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 한 번의 요청에는 용지 1장만 담는다. 게임 수는 1~5, 금액은 한도 이내여야 한다. */
export function canRequestSlip(slip: GroupedSlipTickets): boolean {
  const won = slip.tickets.length * LOTTO_GAME_PRICE_WON;
  return slip.tickets.length >= 1 && won <= LOTTO_ONLINE_LIMIT_WON;
}

interface RequestGame {
  letter: SlipGroupKey;
  numbers: number[];
  count: number;
}

/** 같은 줄 글자·같은 번호인 게임은 묶어서 "(2게임)"으로 센다. */
function requestGames(slip: GroupedSlipTickets): RequestGame[] {
  const out: RequestGame[] = [];
  slip.tickets.forEach((t: GeneratedTicket, i) => {
    const letter = t.groupKey ?? slip.rows[i] ?? t.rowLetter ?? SLIP_GROUP_KEYS[i] ?? 'A';
    const numbers = [...t.numbers].sort((a, b) => a - b);
    const key = `${letter}:${numbers.join(',')}`;
    const found = out.find((g) => `${g.letter}:${g.numbers.join(',')}` === key);
    if (found) found.count += 1;
    else out.push({ letter, numbers, count: 1 });
  });
  return out;
}

/**
 * AI 비서 앱에 붙여 넣을 구매 요청 문구(용지 1장). 계정·결제 정보는 넣지 않는다.
 * 한도를 넘는 용지는 만들지 않고 null을 돌려준다.
 */
export function buildLottoAssistantRequestText(round: number, slip: GroupedSlipTickets): string | null {
  if (!canRequestSlip(slip)) return null;
  const games = slip.tickets.length;
  const won = games * LOTTO_GAME_PRICE_WON;
  const lines: string[] = [
    `로또 6/45 ${round}회차 번호를 동행복권에서 구매해 주세요. (용지 1장)`,
    '',
    `[번호] ${games}게임 · ${won.toLocaleString()}원`,
  ];
  for (const g of requestGames(slip)) {
    lines.push(`${g.letter}) ${g.numbers.map(pad2).join(' ')}${g.count > 1 ? ` (${g.count}게임)` : ''}`);
  }
  lines.push(
    '',
    `동행복권 구매한도 ${LOTTO_ONLINE_LIMIT_WON.toLocaleString()}원 안에서 진행해 주세요. (총 ${won.toLocaleString()}원)`,
    `지금 구매할 수 있는 회차가 ${round}회가 아니면 구매하지 말고 알려 주세요.`,
    '번호는 위 번호 그대로 직접 선택해 주세요. (자동 선택으로 바꾸지 마세요)',
    '결제 전에 번호와 금액을 저에게 확인받아 주세요.',
    '',
    '끝나면 게임마다 이렇게 알려 주세요:',
    '[결과] A 03 11 25 30 38 44 - 구매완료 또는 실패',
  );
  return lines.join('\n');
}
