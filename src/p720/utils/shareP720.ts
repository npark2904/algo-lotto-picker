import type { PensionDraw, SavedPensionTicketSet } from '../types/p720';
import { evaluateGeneratedTicket } from './pensionRules';
import { groupTicketsBySlot } from './purchasePlan';
import {
  GAME_COLORS,
  SHARE_FONT,
  SHARE_GAP,
  SHARE_M,
  SHARE_W,
  createSurface,
  drawFooter,
  drawGameBand,
  drawTile,
  drawTopBar,
  roundedPath,
  type MarkState,
} from '../../utils/shareCanvas';

export interface P720ShareCombo {
  /** null이면 1~5조 전체 */
  group: number | null;
  digits: number[];
  /** 결과 포함일 때만 값이 있다: 끝에서부터 일치한 자리 수 */
  hitSuffix: number | null;
  rankLabel: string | null;
}

export interface P720ShareItem {
  no: number;
  combos: P720ShareCombo[];
}

export interface P720ShareModel {
  round: number;
  items: P720ShareItem[];
  draw: PensionDraw | null;
}

export function buildP720ShareModel(
  set: SavedPensionTicketSet,
  draw: PensionDraw | undefined,
  includeResult: boolean,
): P720ShareModel {
  const useDraw = includeResult && draw ? draw : null;
  const items = groupTicketsBySlot(set.tickets).map((slot) => ({
    no: slot.slotNo,
    combos: slot.tickets.map((t): P720ShareCombo => {
      const group = t.mode === 'allGroupsSet' ? null : (t.group ?? t.groups?.[0] ?? 1);
      const digits = [...t.digits];
      if (!useDraw) return { group, digits, hitSuffix: null, rankLabel: null };
      const ev = evaluateGeneratedTicket(t, useDraw);
      const rankLabel = ev.bestMainRank > 0 ? `${ev.bestMainRank}등` : ev.hasBonus ? '보너스' : null;
      return { group, digits, hitSuffix: ev.suffixMatchLen, rankLabel };
    }),
  }));
  return { round: set.targetRound, items, draw: useDraw };
}

export function p720ShareComboCount(m: P720ShareModel): number {
  return m.items.reduce((a, s) => a + s.combos.length, 0);
}

const groupText = (g: number | null) => (g === null ? '1~5조' : `${g}조`);

export function buildP720ShareText(m: P720ShareModel): string {
  const lines: string[] = [
    `연금복권 720+ ${m.round}회차 (항목 ${m.items.length}개 · ${p720ShareComboCount(m)}조합)`,
  ];
  if (m.draw) {
    lines.push(`${m.draw.round}회 당첨번호: ${m.draw.group}조 ${m.draw.digits.join('')}`);
  }
  for (const item of m.items) {
    lines.push('', `[${item.no}번 항목]`);
    item.combos.forEach((c, i) => {
      let line = `${i + 1}) ${groupText(c.group)} ${c.digits.join('')}`;
      if (c.hitSuffix !== null) line += c.rankLabel ? `  → ${c.rankLabel}` : '';
      lines.push(line);
    });
  }
  return lines.join('\n');
}

const BAND = 58;
const ROW_GAP = 8;
const CARD_HEAD = 50;
const CARD_PAD_B = 18;
const HEAD = 76;
const DRAW_BAR = 64;
const FOOT = 30;
const STRIP = 44;
const COL_GAP = 12;

function cardHeight(it: P720ShareItem): number {
  return CARD_HEAD + Math.ceil(it.combos.length / 2) * (BAND + ROW_GAP) - ROW_GAP + CARD_PAD_B;
}

export function p720ShareHeight(m: P720ShareModel): number {
  const body = m.items.reduce((a, it) => a + cardHeight(it) + SHARE_GAP, 0);
  return HEAD + SHARE_GAP + (m.draw ? DRAW_BAR + SHARE_GAP : 0) + body + FOOT;
}


export function renderP720ShareCanvas(m: P720ShareModel): HTMLCanvasElement {
  const H = p720ShareHeight(m);
  const { canvas, ctx: c } = createSurface(H);
  const cellW = (SHARE_W - SHARE_M * 2 - 20 - COL_GAP) / 2;
  drawTopBar(c, `연금복권 720+ · ${m.round}회차`, `항목 ${m.items.length}개 · ${p720ShareComboCount(m)}조합`, HEAD);
  let y = HEAD + SHARE_GAP;

  if (m.draw) {
    c.fillStyle = '#fff';
    roundedPath(c, SHARE_M, y, SHARE_W - SHARE_M * 2, DRAW_BAR, 14);
    c.fill();
    c.fillStyle = '#44506b';
    c.font = `bold 24px ${SHARE_FONT}`;
    c.textAlign = 'left';
    c.fillText(`${m.draw.round}회 당첨`, SHARE_M + 18, y + 40);
    const neutral = { ...GAME_COLORS[3], fill: '#44506b' };
    drawTile(c, SHARE_M + 190, y + 32, 40, m.draw.group, 'plain', neutral);
    c.fillStyle = '#44506b';
    c.font = `bold 22px ${SHARE_FONT}`;
    c.textAlign = 'left';
    c.fillText('조', SHARE_M + 190 + 26, y + 40);
    m.draw.digits.forEach((d, i) => drawTile(c, SHARE_M + 190 + 100 + i * 46, y + 32, 40, d, 'plain', neutral));
    y += DRAW_BAR + SHARE_GAP;
  }

  for (const it of m.items) {
    const h = cardHeight(it);
    c.fillStyle = '#fff';
    roundedPath(c, SHARE_M, y, SHARE_W - SHARE_M * 2, h, 14);
    c.fill();
    c.fillStyle = '#111b33';
    c.font = `bold 28px ${SHARE_FONT}`;
    c.textAlign = 'left';
    c.fillText(`${it.no}번 항목`, SHARE_M + 18, y + 36);
    c.fillStyle = '#8b97b0';
    c.font = `22px ${SHARE_FONT}`;
    c.textAlign = 'right';
    c.fillText(`${it.combos.length}조합`, SHARE_W - SHARE_M - 18, y + 34);

    it.combos.forEach((cb, k) => {
      const colI = k % 2;
      const row = Math.floor(k / 2);
      const col = GAME_COLORS[k % GAME_COLORS.length];
      const bx = SHARE_M + 10 + colI * (cellW + COL_GAP);
      const by = y + CARD_HEAD + row * (BAND + ROW_GAP);
      const cy = by + BAND / 2;
      drawGameBand(c, bx, by, cellW, BAND, STRIP, String(k + 1), col, k + 1 >= 10 ? 22 : 24);
      if (cb.group === null) {
        drawTile(c, bx + STRIP + 14 + 39, cy, 44, '1~5조', 'plain', col, 78);
      } else {
        drawTile(c, bx + STRIP + 14 + 22, cy, 44, cb.group, 'plain', col);
        c.fillStyle = '#44506b';
        c.font = `bold 22px ${SHARE_FONT}`;
        c.textAlign = 'left';
        c.fillText('조', bx + STRIP + 14 + 48, cy + 8);
      }
      const total = cb.digits.length;
      cb.digits.forEach((d, i) => {
        let st: MarkState = 'plain';
        if (cb.hitSuffix !== null) st = i >= total - cb.hitSuffix && cb.hitSuffix > 0 ? 'hit' : 'dim';
        drawTile(c, bx + STRIP + 14 + 48 + 34 + 22 + i * 50, cy, 44, d, st, col);
      });
      if (cb.hitSuffix !== null && cb.rankLabel) {
        c.textAlign = 'right';
        c.font = `bold ${cb.rankLabel.length > 2 ? 20 : 26}px ${SHARE_FONT}`;
        c.fillStyle = '#d9480f';
        c.fillText(cb.rankLabel, bx + cellW - 10, cy + 8);
      }
    });
    y += h + SHARE_GAP;
  }

  drawFooter(c, '연금복권720 PGC', H);
  return canvas;
}
