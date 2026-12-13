/**
 * AI 비서 요청 문구를 이미지 한 장으로 그린다.
 * 피클처럼 공유로 글자·글자 파일을 받지 않고 이미지만 받는 앱에 보내기 위한 것이다.
 * 비서가 글자를 정확히 읽을 수 있도록 흰 바탕에 검은 큰 글씨로만 그린다.
 */
import { SHARE_FONT, SHARE_M, SHARE_W, canvasToBlob, createSurface, drawTopBar, makeImageFile } from './shareCanvas';

const TOP_H = 84;
const PAD = 34;
const FONT_SIZE = 34;
const LINE_H = 52;
const BLANK_H = 26;
const BOTTOM = 28;

type Ctx = CanvasRenderingContext2D;

/** 한 줄이 maxW를 넘으면 단어 단위로, 단어 하나가 너무 길면 글자 단위로 나눈다. 앞의 들여쓰기는 이어지는 줄에도 둔다. */
export function wrapLine(measure: (s: string) => number, line: string, maxW: number): string[] {
  if (measure(line) <= maxW) return [line];
  const indent = /^\s*/.exec(line)?.[0] ?? '';
  const words = line.slice(indent.length).split(' ');
  const out: string[] = [];
  let cur = indent;
  const push = () => {
    if (cur.trim()) out.push(cur);
    cur = indent;
  };
  for (const word of words) {
    const next = cur.trim() ? `${cur} ${word}` : `${cur}${word}`;
    if (measure(next) <= maxW) {
      cur = next;
      continue;
    }
    push();
    if (measure(`${indent}${word}`) <= maxW) {
      cur = `${indent}${word}`;
      continue;
    }
    for (const ch of word) {
      if (measure(cur + ch) > maxW && cur.trim()) push();
      cur += ch;
    }
  }
  push();
  return out.length > 0 ? out : [line];
}

/** 요청 문구를 PNG 파일로 만든다. title은 맨 위 띠에, right는 띠 오른쪽에 쓴다. */
export async function renderRequestImage(
  text: string,
  title: string,
  right: string,
  fileName: string,
): Promise<{ blob: Blob; file: File }> {
  const maxW = SHARE_W - SHARE_M * 2 - PAD * 2;
  const font = `600 ${FONT_SIZE}px ${SHARE_FONT}`;

  // 줄 나누기용 측정은 같은 글꼴의 임시 판에서 한다.
  const probe = document.createElement('canvas').getContext('2d');
  if (!probe) throw new Error('이미지를 만들 수 없습니다.');
  probe.font = font;
  const measure = (s: string) => probe.measureText(s).width;

  const rows: (string | null)[] = [];
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') rows.push(null);
    else rows.push(...wrapLine(measure, raw, maxW));
  }
  const bodyH = rows.reduce<number>((h, r) => h + (r === null ? BLANK_H : LINE_H), 0);
  const cardH = bodyH + PAD * 2 - (LINE_H - FONT_SIZE);
  const height = TOP_H + SHARE_M + cardH + BOTTOM;

  const { canvas, ctx } = createSurface(height);
  drawTopBar(ctx, title, right, TOP_H);
  drawCard(ctx, TOP_H + SHARE_M, cardH);

  ctx.fillStyle = '#0f172a';
  ctx.font = font;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  let y = TOP_H + SHARE_M + PAD;
  for (const r of rows) {
    if (r === null) {
      y += BLANK_H;
      continue;
    }
    ctx.fillText(r, SHARE_M + PAD, y);
    y += LINE_H;
  }
  ctx.textBaseline = 'alphabetic';

  const blob = await canvasToBlob(canvas);
  return { blob, file: makeImageFile(blob, fileName) };
}

function drawCard(c: Ctx, y: number, h: number): void {
  c.fillStyle = '#ffffff';
  c.fillRect(SHARE_M, y, SHARE_W - SHARE_M * 2, h);
  c.strokeStyle = '#cbd5e1';
  c.lineWidth = 2;
  c.strokeRect(SHARE_M, y, SHARE_W - SHARE_M * 2, h);
}
