import type { GeneratedPensionTicket, SavedPensionTicketSet } from '../types/p720';
import { SHEET_PRICE_WON, ticketSheetCount } from './savedTickets';
import { groupTicketsBySlot } from './purchasePlan';

export type AssistantRequestKind = 'check' | 'buy';

const groupText = (g: number | null) => (g === null ? '1~5조 세트' : `${g}조`);

function numberText(t: GeneratedPensionTicket): string {
  const g = t.mode === 'allGroupsSet' ? null : (t.group ?? t.groups?.[0] ?? 1);
  return `${groupText(g)} ${t.digits.join('')}`;
}

/**
 * 요청에 넣을 번호.
 * - check: 저장한 세트의 모든 번호(대안 번호까지 함께 확인)
 * - buy: 실구매 체크한 번호만
 */
export function requestableTickets(
  set: SavedPensionTicketSet,
  kind: AssistantRequestKind,
): GeneratedPensionTicket[] {
  return kind === 'buy' ? set.tickets.filter((t) => t.purchased) : set.tickets;
}

const alternativesText = (t: GeneratedPensionTicket): string =>
  t.backups.map((b) => `${groupText(t.mode === 'allGroupsSet' ? null : (b.group ?? t.group))} ${b.digits.join('')}`).join(', ');

/**
 * AI 비서 앱에 붙여 넣을 요청 문구. 계정·결제 정보는 넣지 않는다.
 * - check: 판매 가능 여부(매진)만 확인. 번호마다 대안 번호도 함께 확인한다.
 * - buy: 실구매 체크한 번호만 구매 진행. 매진이면 같은 번호 자리의 대안을 순서대로 시도하고, 결제 전에 확인을 받는다.
 */
export function buildAssistantRequestText(
  set: SavedPensionTicketSet,
  kind: AssistantRequestKind,
): string {
  const tickets = requestableTickets(set, kind);
  const sheets = tickets.reduce((a, t) => a + ticketSheetCount(t), 0);
  const won = sheets * SHEET_PRICE_WON;
  const lines: string[] = [];

  if (kind === 'check') {
    lines.push(`연금복권 720+ ${set.targetRound}회차 번호가 아직 구매할 수 있는지 확인해 주세요. (구매는 하지 않습니다)`);
  } else {
    lines.push(`연금복권 720+ ${set.targetRound}회차 아래 번호를 구매해 주세요.`);
  }
  lines.push('', `[번호] ${tickets.length}개 · ${sheets}장 · ${won.toLocaleString()}원`);

  for (const slot of groupTicketsBySlot(tickets)) {
    lines.push(`${slot.slotNo}번 항목`);
    slot.tickets.forEach((t, i) => {
      const n = ticketSheetCount(t);
      lines.push(`${i + 1}) ${numberText(t)} (${n}장)`);
      if (t.backups.length > 0) {
        lines.push(
          kind === 'buy'
            ? `   매진이면 이 순서로 대체: ${alternativesText(t)}`
            : `   대안 번호도 확인: ${alternativesText(t)}`,
        );
      }
    });
  }

  lines.push('');
  if (kind === 'check') {
    lines.push('각 번호와 대안 번호가 모두 구매할 수 있는지 확인하고, 매진된 번호가 있으면 알려 주세요.');
  } else {
    lines.push(`총 ${sheets}장 · ${won.toLocaleString()}원 안에서 진행해 주세요.`);
    lines.push('번호가 매진이면 위의 대체 순서대로 시도하고, 대체 번호도 모두 매진이면 구매하지 말고 알려 주세요.');
    lines.push('결제 전에 번호와 금액을 저에게 확인받아 주세요.');
  }
  lines.push('', '끝나면 번호마다 이렇게 알려 주세요:');
  lines.push(kind === 'check' ? '[결과] 3조 482915 - 구매가능 또는 매진 (대안 번호도 같은 형식으로 한 줄씩)' : '[결과] 3조 482915 - 구매완료 또는 매진 또는 실패');
  return lines.join('\n');
}
