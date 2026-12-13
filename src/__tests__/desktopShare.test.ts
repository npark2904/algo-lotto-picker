import { describe, expect, it } from 'vitest';
import { MAILTO_MAX_LENGTH, buildFullTextMailto, buildMailtoUrl, isDesktopDevice } from '../utils/desktopShare';

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';

describe('isDesktopDevice (PC 판별)', () => {
  it('Windows와 Mac은 PC다. 터치 화면 Windows 노트북도 PC다', () => {
    expect(isDesktopDevice(WINDOWS, 0)).toBe(true);
    expect(isDesktopDevice(WINDOWS, 10)).toBe(true);
    expect(isDesktopDevice(MAC, 0)).toBe(true);
  });

  it('휴대폰과 태블릿은 PC가 아니다(Macintosh로 알려 주는 iPad 포함)', () => {
    expect(isDesktopDevice(ANDROID, 5)).toBe(false);
    expect(isDesktopDevice(IPHONE, 5)).toBe(false);
    expect(isDesktopDevice(MAC, 5)).toBe(false);
  });
});

describe('buildFullTextMailto (AI 비서 요청 메일)', () => {
  it('짧은 글은 본문에 담는다', () => {
    const r = buildFullTextMailto('요청', '1) 3조 482915\n확인해 주세요.');
    expect(r.bodyIncluded).toBe(true);
    expect(new URLSearchParams(r.url.slice('mailto:?'.length)).get('body')).toBe('1) 3조 482915\r\n확인해 주세요.');
  });

  it('긴 글은 자르지 않고 본문을 비운다', () => {
    const r = buildFullTextMailto('요청', '매진이면 대체해 주세요. '.repeat(100));
    expect(r.bodyIncluded).toBe(false);
    expect(r.url).not.toContain('body=');
    expect(r.url.length).toBeLessThanOrEqual(MAILTO_MAX_LENGTH);
  });
});

describe('buildMailtoUrl (메일 쓰기 주소)', () => {
  it('제목과 본문을 담고 줄바꿈은 CRLF로 보낸다', () => {
    const url = buildMailtoUrl('로또 1205회', 'A) 01 02\nB) 03 04');
    expect(url.startsWith('mailto:?subject=')).toBe(true);
    const params = new URLSearchParams(url.slice('mailto:?'.length));
    expect(params.get('subject')).toBe('로또 1205회');
    expect(params.get('body')).toBe('A) 01 02\r\nB) 03 04');
  });

  it('너무 긴 본문은 줄 단위로 줄인다', () => {
    const body = Array.from({ length: 300 }, (_, i) => `${i}번 게임 01 02 03 04 05 06`).join('\n');
    const url = buildMailtoUrl('번호', body);
    expect(url.length).toBeLessThanOrEqual(MAILTO_MAX_LENGTH);
    expect(decodeURIComponent(url)).toContain('(이하 생략)');
    expect(decodeURIComponent(url)).toContain('0번 게임');
  });
});
