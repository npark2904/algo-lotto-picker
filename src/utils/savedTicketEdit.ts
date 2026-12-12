import type { GeneratedTicket, LottoDraw, SavedTicketSet } from '../types/lotto';
import { evaluateMatchRank } from './combinatorics';

/** 저장함 삭제 모드에서 고른 게임. 세트 id → 그 세트에서 고른 게임 번호(ticket.index) 목록. */
export type TicketSelection = Record<string, number[]>;

/** 추첨이 끝난 회차에서 5등 이상으로 당첨된 게임인지(삭제 잠금 기준). */
export function isWinningTicket(ticket: Pick<GeneratedTicket, 'numbers'>, draw: LottoDraw | undefined): boolean {
  if (!draw) return false;
  return evaluateMatchRank(ticket.numbers, draw.numbers, draw.bonus).rank > 0;
}

export interface RemoveTicketsResult {
  sets: SavedTicketSet[];
  removedGames: number;
  /** 당첨 게임이라 지우지 않은 개수 */
  skippedWinning: number;
}

/**
 * 고른 게임을 저장 세트에서 뺀다. 당첨된 게임은 고른 목록에 있어도 지우지 않는다.
 * 게임이 하나도 안 남은 세트는 세트째 사라진다. 남은 게임의 index·slipIndex는 그대로 둔다
 * (용지 번호가 바뀌지 않게).
 */
export function removeTicketsFromSets(
  sets: SavedTicketSet[],
  selection: TicketSelection,
  draws: LottoDraw[],
): RemoveTicketsResult {
  const drawByRound = new Map<number, LottoDraw>();
  for (const d of draws) drawByRound.set(d.round, d);

  let removedGames = 0;
  let skippedWinning = 0;
  const next: SavedTicketSet[] = [];

  for (const set of sets) {
    const picked = selection[set.id];
    if (!picked || picked.length === 0) {
      next.push(set);
      continue;
    }
    const pickedSet = new Set(picked);
    const draw = drawByRound.get(set.targetRound);
    const kept: GeneratedTicket[] = [];
    for (const t of set.tickets) {
      if (!pickedSet.has(t.index)) {
        kept.push(t);
        continue;
      }
      if (isWinningTicket(t, draw)) {
        skippedWinning += 1;
        kept.push(t);
        continue;
      }
      removedGames += 1;
    }
    if (kept.length > 0) next.push({ ...set, tickets: kept });
  }

  return { sets: next, removedGames, skippedWinning };
}
