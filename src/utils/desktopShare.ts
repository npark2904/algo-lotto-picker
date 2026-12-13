/**
 * PC용 공유 도구. PC의 OS 공유 창에는 설치된 앱만 나오고 카카오톡·웹 비서로 보내기 어려워서,
 * PC에서는 "클립보드에 복사한 뒤 붙여넣기"를 기본으로 한다. 휴대폰·태블릿은 OS 공유 창을 그대로 쓴다.
 */

/** 메일 프로그램이 받는 mailto 주소 길이에는 한계가 있어 이보다 길면 본문을 줄인다. */
export const MAILTO_MAX_LENGTH = 1900;

/** 카카오톡 PC 앱을 실행하는 주소. 앱이 설치돼 있지 않으면 아무 일도 일어나지 않는다. */
export const KAKAOTALK_URL = 'kakaotalk://';

/**
 * PC인지 판별한다. 터치 화면이 있는 Windows 노트북은 PC로 보고,
 * 'Macintosh'로 알려 주는 iPad는 터치 지원 수로 걸러낸다.
 */
export function isDesktopDevice(
  userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
  maxTouchPoints: number = typeof navigator === 'undefined' ? 0 : (navigator.maxTouchPoints ?? 0),
): boolean {
  if (/Android|iPhone|iPad|iPod/i.test(userAgent)) return false;
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return false;
  return true;
}

/** 받는 사람 없는 새 메일 주소. 본문이 너무 길면 줄 단위로 잘라 "(이하 생략)"을 붙인다. */
export function buildMailtoUrl(subject: string, body: string): string {
  const make = (b: string) => `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(b)}`;
  const lines = body.split('\n');
  let url = make(lines.join('\r\n'));
  while (url.length > MAILTO_MAX_LENGTH && lines.length > 0) {
    lines.pop();
    url = make([...lines, '(이하 생략)'].join('\r\n'));
  }
  return url;
}

/**
 * 본문 전체가 주소에 들어가면 담고, 길면 본문을 비운다.
 * 잘린 내용이 가지 않게, 긴 글은 호출한 쪽에서 복사해 두고 붙여넣게 한다.
 */
export function buildFullTextMailto(subject: string, body: string): { url: string; bodyIncluded: boolean } {
  const full = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.split('\n').join('\r\n'))}`;
  if (full.length <= MAILTO_MAX_LENGTH) return { url: full, bodyIncluded: true };
  return { url: `mailto:?subject=${encodeURIComponent(subject)}`, bodyIncluded: false };
}

/** 외부 앱 주소(mailto:, kakaotalk:)를 연다. 화면은 그대로 남는다. */
export function openExternalApp(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
