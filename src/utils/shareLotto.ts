import type { LottoDraw, SavedTicketSet, SlipGroupKey } from '../types/lotto';
import { evaluateMatchRank } from './combinatorics';
import { groupTicketsBySlip, SLIP_GROUP_KEYS } from './purchasePlan';
import {
  GAME_COLORS,
  SHARE_GAP,
  SHARE_M,
  SHARE_W,
  createSurface,
  drawBall,
  drawFooter,
  drawGameBand,
  drawTopBar,
  roundedPath,
  SHARE_FONT,
  type MarkState,
} from './shareCanvas';

export interface LottoShareGame {
  letter: SlipGroupKey;
  numbers: number[];
  /** 결과 포함일 때만 값이 있다. */
  matchCount: number | null;
  rank: 0 | 1 | 2 | 3 | 4 | 5 | null;
}

export interface LottoShareSlip {
  no: number;
  games: LottoShareGame[];
}

export interface LottoShareModel {
  round: number;
  slips: LottoShareSlip[];
  draw: { round: number; numbers: number[]; bonus: number } | null;
}

/** 저장 세트를 공유용 구조로 바꾼다. draw가 있고 includeResult이면 결과를 함께 담는다. */
export function buildLottoShareModel(
  set: SavedTicketSet,
  draw: LottoDraw | undefined,
  includeResult: boolean,
): LottoShareModel {
  const useDraw = includeResult && draw ? draw : null;
  const slips = groupTicketsBySlip(set.tickets, set.purchasePlan).map((slip) => ({
    no: slip.slipNo,
    games: slip.tickets.map((t, tIdx): LottoShareGame => {
      const letter = t.groupKey ?? slip.rows[tIdx] ?? t.rowLetter ?? SLIP_GROUP_KEYS[tIdx] ?? 'A';
      const numbers = [...t.numbers].sort((a, b) => a - b);
      if (!useDraw) return { letter, numbers, matchCount: null, rank: null };
      const r = evaluateMatchRank(numbers, useDraw.numbers, useDraw.bonus);
      return { letter, numbers, matchCount: r.matchCount, rank: r.rank };
    }),
  }));
  return {
    round: set.targetRound,
    slips,
    draw: useDraw
      ? { round: useDraw.round, numbers: [...useDraw.numbers].sort((x, y) => x - y), bonus: useDraw.bonus }
      : null,
  };
}

export function lottoShareGameCount(m: LottoShareModel): number {
  return m.slips.reduce((a, s) => a + s.games.length, 0);
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 이메일 본문 등에 붙일 글자 형식 */
export function buildLottoShareText(m: LottoShareModel): string {
  const lines: string[] = [
    `로또 6/45 ${m.round}회차 (용지 ${m.slips.length}장 · ${lottoShareGameCount(m)}게임)`,
  ];
  if (m.draw) {
    lines.push(`${m.draw.round}회 당첨번호: ${m.draw.numbers.map(pad2).join(' ')} + ${pad2(m.draw.bonus)}`);
  }
  for (const slip of m.slips) {
    lines.push('', `[${slip.no}번 용지]`);
    for (const g of slip.games) {
      let line = `${g.letter}  ${g.numbers.map(pad2).join(' ')}`;
      if (g.matchCount !== null) line += g.rank ? `  → ${g.rank}등` : `  → ${g.matchCount}개 일치`;
      lines.push(line);
    }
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
const STRIP = 38;

function cardHeight(s: LottoShareSlip): number {
  return CARD_HEAD + s.games.length * (BAND + ROW_GAP) - ROW_GAP + CARD_PAD_B;
}

export function lottoShareHeight(m: LottoShareModel): number {
  let body = 0;
  for (let i = 0; i < m.slips.length; i += 2) {
    body += Math.max(cardHeight(m.slips[i]), m.slips[i + 1] ? cardHeight(m.slips[i + 1]) : 0) + SHARE_GAP;
  }
  return HEAD + SHARE_GAP + (m.draw ? DRAW_BAR + SHARE_GAP : 0) + body + FOOT;
}

const NEUTRAL_BALL = { fill: '#44506b', txt: '#fff' };
const NEUTRAL_BONUS = { fill: '#8a94a6', txt: '#fff' };

/** 공유용 이미지를 그린다(브라우저 전용). */
export function renderLottoShareCanvas(m: LottoShareModel): HTMLCanvasElement {
  const H = lottoShareHeight(m);
  const { canvas, ctx: c } = createSurface(H);
  const cardW = (SHARE_W - SHARE_M * 2 - SHARE_GAP) / 2;
  drawTopBar(c, `로또 6/45 · ${m.round}회차`, `용지 ${m.slips.length}장 · ${lottoShareGameCount(m)}게임`, HEAD);
  let y = HEAD + SHARE_GAP;

  if (m.draw) {
    c.fillStyle = '#fff';
    roundedPath(c, SHARE_M, y, SHARE_W - SHARE_M * 2, DRAW_BAR, 14);
    c.fill();
    c.fillStyle = '#44506b';
    c.font = `bold 24px ${SHARE_FONT}`;
    c.textAlign = 'left';
    c.fillText(`${m.draw.round}회 당첨`, SHARE_M + 18, y + 40);
    m.draw.numbers.forEach((n, i) => drawBall(c, SHARE_M + 190 + i * 52, y + 32, 21, n, 'plain', NEUTRAL_BALL));
    c.fillStyle = '#44506b';
    c.font = `bold 26px ${SHARE_FONT}`;
    c.textAlign = 'center';
    c.fillText('+', SHARE_M + 190 + 6 * 52 - 6, y + 41);
    drawBall(c, SHARE_M + 190 + 6 * 52 + 34, y + 32, 21, m.draw.bonus, 'plain', NEUTRAL_BONUS);
    y += DRAW_BAR + SHARE_GAP;
  }

  for (let i = 0; i < m.slips.length; i += 2) {
    const pair = [m.slips[i], m.slips[i + 1]].filter(Boolean) as LottoShareSlip[];
    const h = Math.max(...pair.map(cardHeight));
    pair.forEach((s, k) => {
      const x = SHARE_M + k * (cardW + SHARE_GAP);
      c.fillStyle = '#fff';
      roundedPath(c, x, y, cardW, h, 14);
      c.fill();
      c.fillStyle = '#111b33';
      c.font = `bold 28px ${SHARE_FONT}`;
      c.textAlign = 'left';
      c.fillText(`${s.no}번 용지`, x + 18, y + 36);
      s.games.forEach((g, gi) => {
        const colIdx = Math.max(0, SLIP_GROUP_KEYS.indexOf(g.letter));
        const col = GAME_COLORS[colIdx % GAME_COLORS.length];
        const by = y + CARD_HEAD + gi * (BAND + ROW_GAP);
        const bx = x + 10;
        const bw = cardW - 20;
        const cy = by + BAND / 2;
        drawGameBand(c, bx, by, bw, BAND, STRIP, g.letter, col, 28);
        const withResult = g.matchCount !== null;
        const step = withResult ? 58 : 62;
        const r0 = withResult ? 24 : 26;
        g.numbers.forEach((n, ni) => {
          let st: MarkState = 'plain';
          if (m.draw) st = m.draw.numbers.includes(n) ? 'hit' : 'dim';
          drawBall(c, bx + STRIP + 14 + r0 + ni * step, cy, r0, n, st, col);
        });
        if (withResult) {
          c.textAlign = 'right';
          c.font = `bold ${g.rank ? 26 : 21}px ${SHARE_FONT}`;
          c.fillStyle = g.rank ? '#d9480f' : '#8b97b0';
          c.fillText(g.rank ? `${g.rank}등` : `${g.matchCount}개`, bx + bw - 10, cy + 8);
        }
      });
    });
    y += h + SHARE_GAP;
  }

  drawFooter(c, '로또PGC', H);
  return canvas;
}
