/**
 * 저장한 번호를 이미지로 만들어 공유하는 공용 도구.
 * 화면 캡처 라이브러리 없이 canvas에 직접 그린다.
 */

export const SHARE_W = 1080;
export const SHARE_M = 20;
export const SHARE_GAP = 14;
export const SHARE_FONT = '"Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",sans-serif';

/** iOS canvas 면적 상한(약 1677만 픽셀)보다 작게 유지한다. */
const MAX_CANVAS_PIXELS = 14_000_000;

export interface GameColor {
  fill: string;
  txt: string;
  band: string;
  line?: string;
}

/** 게임(줄)별 색: A 하늘색, B 연녹색, C 흰색, D 검정, E 노랑. 로또 공 색 의미와 겹치지 않게 번호 구간과 무관하게 쓴다. */
export const GAME_COLORS: readonly GameColor[] = [
  { fill: '#5ec8f2', txt: '#0b3a52', band: 'rgba(94,200,242,0.20)' },
  { fill: '#9bdc5a', txt: '#21500d', band: 'rgba(155,220,90,0.22)' },
  { fill: '#ffffff', txt: '#1e293b', band: 'rgba(120,135,165,0.12)', line: '#8fa0bd' },
  { fill: '#1f2937', txt: '#ffffff', band: 'rgba(31,41,55,0.12)' },
  { fill: '#ffd84d', txt: '#5a4300', band: 'rgba(255,216,77,0.24)' },
];

export type MarkState = 'plain' | 'hit' | 'dim';

type Ctx = CanvasRenderingContext2D;

/** roundRect는 iOS 15 이하에 없어 arcTo로 직접 그린다. radii = [좌상, 우상, 우하, 좌하] */
export function roundedPath(
  c: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: number | [number, number, number, number],
): void {
  const [tl, tr, br, bl] = typeof radii === 'number' ? [radii, radii, radii, radii] : radii;
  c.beginPath();
  c.moveTo(x + tl, y);
  c.lineTo(x + w - tr, y);
  c.arcTo(x + w, y, x + w, y + tr, tr);
  c.lineTo(x + w, y + h - br);
  c.arcTo(x + w, y + h, x + w - br, y + h, br);
  c.lineTo(x + bl, y + h);
  c.arcTo(x, y + h, x, y + h - bl, bl);
  c.lineTo(x, y + tl);
  c.arcTo(x, y, x + tl, y, tl);
  c.closePath();
}

export interface Surface {
  canvas: HTMLCanvasElement;
  ctx: Ctx;
}

/** 폭 1080 기준의 그림 판을 만든다. 너무 길면 전체를 줄여서 그린다. */
export function createSurface(height: number): Surface {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, Math.sqrt(MAX_CANVAS_PIXELS / (SHARE_W * height)));
  canvas.width = Math.round(SHARE_W * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('이미지를 만들 수 없습니다.');
  ctx.scale(scale, scale);
  ctx.fillStyle = '#eef2f9';
  ctx.fillRect(0, 0, SHARE_W, height);
  return { canvas, ctx };
}

export function drawTopBar(c: Ctx, title: string, right: string, h: number): void {
  const g = c.createLinearGradient(0, 0, SHARE_W, 0);
  g.addColorStop(0, '#11182b');
  g.addColorStop(1, '#1f3a6e');
  c.fillStyle = g;
  c.fillRect(0, 0, SHARE_W, h);
  c.textBaseline = 'alphabetic';
  c.fillStyle = '#fff';
  c.font = `bold 36px ${SHARE_FONT}`;
  c.textAlign = 'left';
  c.fillText(title, SHARE_M + 6, h / 2 + 13);
  c.fillStyle = '#a9bbe0';
  c.font = `26px ${SHARE_FONT}`;
  c.textAlign = 'right';
  c.fillText(right, SHARE_W - SHARE_M - 6, h / 2 + 10);
}

export function drawFooter(c: Ctx, text: string, height: number): void {
  c.textBaseline = 'alphabetic';
  c.fillStyle = '#9aa5bd';
  c.font = `bold 20px ${SHARE_FONT}`;
  c.textAlign = 'center';
  c.fillText(text, SHARE_W / 2, height - 10);
}

export function drawBall(
  c: Ctx,
  cx: number,
  cy: number,
  r: number,
  text: string | number,
  state: MarkState,
  color: Pick<GameColor, 'fill' | 'txt'> & { line?: string },
): void {
  c.save();
  if (state === 'dim') c.globalAlpha = 0.4;
  c.beginPath();
  c.arc(cx, cy, r, 0, Math.PI * 2);
  c.fillStyle = color.fill;
  c.fill();
  if (color.line) {
    c.lineWidth = 2.5;
    c.strokeStyle = color.line;
    c.stroke();
  }
  if (state === 'hit') {
    c.lineWidth = 5;
    c.strokeStyle = '#ff6a00';
    c.stroke();
  }
  c.fillStyle = color.txt;
  c.font = `bold ${Math.round(r)}px ${SHARE_FONT}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(String(text), cx, cy + 1);
  c.restore();
  c.textBaseline = 'alphabetic';
}

export function drawTile(
  c: Ctx,
  cx: number,
  cy: number,
  size: number,
  text: string | number,
  state: MarkState,
  color: GameColor,
  widthOverride?: number,
): void {
  const w = widthOverride ?? size;
  c.save();
  if (state === 'dim') c.globalAlpha = 0.4;
  roundedPath(c, cx - w / 2, cy - size / 2, w, size, 10);
  c.fillStyle = color.fill;
  c.fill();
  if (color.line) {
    c.lineWidth = 2.5;
    c.strokeStyle = color.line;
    c.stroke();
  }
  if (state === 'hit') {
    c.lineWidth = 5;
    c.strokeStyle = '#ff6a00';
    c.stroke();
  }
  c.fillStyle = color.txt;
  c.font = `bold ${Math.round(size * (widthOverride ? 0.5 : 0.62))}px ${SHARE_FONT}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(String(text), cx, cy + 1);
  c.restore();
  c.textBaseline = 'alphabetic';
}

/** 게임 줄 하나의 띠 배경과 왼쪽 글자 막대를 그린다. */
export function drawGameBand(
  c: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  stripW: number,
  label: string,
  color: GameColor,
  labelSize: number,
): void {
  c.fillStyle = color.band;
  roundedPath(c, x, y, w, h, 12);
  c.fill();
  c.fillStyle = color.fill;
  roundedPath(c, x, y, stripW, h, [12, 0, 0, 12]);
  c.fill();
  if (color.line) {
    c.strokeStyle = color.line;
    c.lineWidth = 2;
    c.stroke();
  }
  c.fillStyle = color.txt;
  c.font = `bold ${labelSize}px ${SHARE_FONT}`;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.fillText(label, x + stripW / 2, y + h / 2 + labelSize * 0.36);
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('이미지를 만들 수 없습니다.'))), 'image/png');
  });
}

export function makeImageFile(blob: Blob, fileName: string): File {
  return new File([blob], fileName, { type: 'image/png' });
}

export function canShareImageFile(file: File): boolean {
  try {
    return (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    );
  } catch {
    return false;
  }
}

export function canCopyImage(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof ClipboardItem !== 'undefined' &&
    Boolean(navigator.clipboard) &&
    typeof navigator.clipboard.write === 'function'
  );
}

/** 공유 시트를 연다. 사용자가 닫으면 'cancelled'. */
export async function shareImageFile(file: File, title: string): Promise<'shared' | 'cancelled'> {
  try {
    await navigator.share({ files: [file], title });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
    throw err;
  }
}

/**
 * 글자를 파일로 만든다(피클처럼 공유로 파일만 받는 앱용). 받는 앱이 글자 파일(text/plain)을 거르는
 * 경우가 있어 application/octet-stream을 먼저 쓰고, 기기가 그 형식을 공유하지 못하면 text/plain을 쓴다.
 */
const TEXT_FILE_TYPES = ['application/octet-stream', 'text/plain'];

function makeShareableTextFile(text: string, fileName: string): File | null {
  for (const type of TEXT_FILE_TYPES) {
    const file = new File([text], fileName, { type });
    if (canShareImageFile(file)) return file;
  }
  return null;
}

export function canShareTextFile(): boolean {
  return makeShareableTextFile('x', 'x.txt') !== null;
}

/** 글자를 파일로 공유 시트에 보낸다(안드로이드의 EXTRA_STREAM, 글자는 같이 보내지 않는다). 사용자가 닫으면 'cancelled'. */
export async function shareTextFile(text: string, fileName: string): Promise<'shared' | 'cancelled'> {
  const file = makeShareableTextFile(text, fileName);
  if (!file) throw new Error('이 기기에서는 파일로 공유할 수 없습니다.');
  try {
    await navigator.share({ files: [file] });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
    throw err;
  }
}

export function canShareText(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

/** 글자만 공유 시트로 보낸다. 사용자가 닫으면 'cancelled'. */
export async function shareText(text: string): Promise<'shared' | 'cancelled'> {
  try {
    // 제목(subject)은 보내지 않는다. 받는 앱이 제목이 붙은 공유를 처리하지 못하는 경우가 있다.
    await navigator.share({ text });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
    throw err;
  }
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function copyImageBlob(blob: Blob): Promise<void> {
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

export async function copyPlainText(text: string): Promise<void> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // 아래 대체 방법으로 계속한다.
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  if (!ok) throw new Error('복사할 수 없습니다.');
}
