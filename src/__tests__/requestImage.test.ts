import { describe, expect, it } from 'vitest';
import { wrapLine } from '../utils/requestImage';

// 글자 하나를 폭 1로 센다.
const measure = (s: string) => s.length;

describe('wrapLine (요청 이미지 줄 나누기)', () => {
  it('폭 안에 들어가면 그대로 둔다', () => {
    expect(wrapLine(measure, '1) 3조 482915 (1장)', 40)).toEqual(['1) 3조 482915 (1장)']);
  });

  it('단어 단위로 나누고 글자를 빠뜨리지 않는다', () => {
    const line = '각 번호와 대안 번호가 모두 구매할 수 있는지 확인해 주세요.';
    const out = wrapLine(measure, line, 12);
    expect(out.every((r) => r.length <= 12)).toBe(true);
    expect(out.join(' ')).toBe(line);
  });

  it('이어지는 줄에도 앞 들여쓰기를 둔다', () => {
    const out = wrapLine(measure, '   매진이면 이 순서로 대체: 3조 111111, 3조 222222', 20);
    expect(out.length).toBeGreaterThan(1);
    expect(out.every((r) => r.startsWith('   '))).toBe(true);
    expect(out.every((r) => r.length <= 20)).toBe(true);
  });

  it('너무 긴 단어는 글자 단위로 자른다', () => {
    const out = wrapLine(measure, 'ABCDEFGHIJKLMNOP', 5);
    expect(out).toEqual(['ABCDE', 'FGHIJ', 'KLMNO', 'P']);
  });
});
