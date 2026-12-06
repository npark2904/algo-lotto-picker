export type InAppBrowserKind =
  | 'none'
  | 'kakaotalk'
  | 'naver'
  | 'instagram'
  | 'facebook'
  | 'line'
  | 'other';

export interface MobileInstallEnv {
  isMobile: boolean;
  isIos: boolean;
  isAndroid: boolean;
  isStandalone: boolean;
  inAppKind: InAppBrowserKind;
  isIosNonSafari: boolean;
}

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function detectMobileInstallEnv(): MobileInstallEnv {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      isMobile: false,
      isIos: false,
      isAndroid: false,
      isStandalone: false,
      inAppKind: 'none',
      isIosNonSafari: false,
    };
  }

  const ua = navigator.userAgent || '';
  const isAndroid = /android/i.test(ua);
  const isIos =
    /iphone|ipad|ipod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isMobile = isIos || isAndroid || /mobile|tablet/i.test(ua);

  const navStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const mediaStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const isStandalone = navStandalone || mediaStandalone;

  let inAppKind: InAppBrowserKind = 'none';
  if (/kakaotalk/i.test(ua)) {
    inAppKind = 'kakaotalk';
  } else if (/naver/i.test(ua)) {
    inAppKind = 'naver';
  } else if (/instagram/i.test(ua)) {
    inAppKind = 'instagram';
  } else if (/fban|fbav/i.test(ua)) {
    inAppKind = 'facebook';
  } else if (/\bline\//i.test(ua)) {
    inAppKind = 'line';
  } else if ((isAndroid && /\bwv\b/i.test(ua)) || (isIos && !/safari/i.test(ua) && !/crios|fxios|edgios/i.test(ua))) {
    inAppKind = 'other';
  }

  const isIosNonSafari = isIos && (/crios|fxios|edgios|opios/i.test(ua) || inAppKind !== 'none');

  return {
    isMobile,
    isIos,
    isAndroid,
    isStandalone,
    inAppKind,
    isIosNonSafari,
  };
}

export function buildInstallTargetUrl(): string {
  const url = new URL(window.location.href);
  url.searchParams.set('install', '1');
  return url.toString();
}

export function consumeInstallQueryFlag(): boolean {
  if (typeof window === 'undefined') return false;
  const url = new URL(window.location.href);
  if (url.searchParams.get('install') !== '1') return false;
  url.searchParams.delete('install');
  const next = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState(null, '', next);
  return true;
}

export function openInExternalBrowser(env: MobileInstallEnv): boolean {
  const targetUrl = buildInstallTargetUrl();
  if (env.inAppKind === 'kakaotalk') {
    window.location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(targetUrl)}`;
    return true;
  }
  if (env.isAndroid) {
    const parsed = new URL(targetUrl);
    const scheme = parsed.protocol.replace(':', '') || 'https';
    const pathPart = `${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
    window.location.href = `intent://${pathPart}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(targetUrl)};end`;
    return true;
  }
  return false;
}
