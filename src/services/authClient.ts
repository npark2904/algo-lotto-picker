export interface AuthUser {
  id: number;
  email: string;
  createdAt: string;
  lastLoginAt: string | null;
  isPremium?: boolean;
}

export interface RegisteredAppSummary {
  id: string;
  label: string;
  connected: boolean;
}

export interface AuthMePayload {
  authRequired: boolean;
  authenticated: boolean;
  isAdmin?: boolean;
  user: AuthUser | null;
  csrfToken: string;
  appName?: string;
  passwordPolicy?: {
    minLength: number;
    maxLength: number;
  };
  registeredApps?: RegisteredAppSummary[];
  ok?: boolean;
  deleted?: boolean;
  cleanedApps?: string[];
  message?: string;
}

export type AuthPortalMode = 'auto' | 'auth' | 'account';
export type AuthPortalTab = 'login' | 'register' | 'reset' | 'info' | 'password' | 'delete';

interface DothomeAuthUIGlobal {
  getCsrfToken?: () => string;
  openModal?: (options: {
    apiBase?: string;
    mode?: AuthPortalMode;
    tab?: AuthPortalTab;
    showAdminButton?: boolean;
    onAuthChange?: (me: AuthMePayload) => void;
    onClose?: () => void;
  }) => void;
  closeModal?: () => void;
}

declare global {
  interface Window {
    DothomeAuthUI?: DothomeAuthUIGlobal;
  }
}

let currentCsrfToken = '';
let authUiLoadPromise: Promise<boolean> | null = null;

export function syncCsrfToken(token?: string | null): void {
  if (typeof token === 'string' && token) {
    currentCsrfToken = token;
  }
}

export function getCsrfToken(): string {
  if (currentCsrfToken) return currentCsrfToken;
  if (typeof window !== 'undefined') {
    const sharedToken = window.DothomeAuthUI?.getCsrfToken?.();
    if (sharedToken) return sharedToken;
  }
  return '';
}

async function callAuthApi<T>(
  action: string,
  method: 'GET' | 'POST',
  payload?: Record<string, unknown>,
  includeCsrf = false,
): Promise<T> {
  const headers: Record<string, string> = {};
  const init: RequestInit = {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers,
  };

  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    const csrf = getCsrfToken();
    if (includeCsrf && csrf) {
      headers['X-CSRF-Token'] = csrf;
    }
    init.body = JSON.stringify(payload ?? {});
  }

  const res = await fetch(`/auth/api.php?action=${encodeURIComponent(action)}`, init);
  const rawText = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`인증 서버 응답을 해석할 수 없습니다 (HTTP ${res.status}).`);
  }

  if (typeof data.csrfToken === 'string') {
    syncCsrfToken(data.csrfToken);
  }

  if (!res.ok) {
    const errMsg =
      typeof data.error === 'string' && data.error ? data.error : `요청 실패 (HTTP ${res.status})`;
    throw new Error(errMsg);
  }

  return data as unknown as T;
}

export function fetchAuthMe(): Promise<AuthMePayload> {
  return callAuthApi<AuthMePayload>('me', 'GET');
}

export function loginAccount(
  email: string,
  password: string,
  rememberMe = true,
): Promise<AuthMePayload> {
  return callAuthApi<AuthMePayload>('login', 'POST', {
    email,
    password,
    rememberMe,
  });
}

export function logoutAccount(): Promise<AuthMePayload> {
  return callAuthApi<AuthMePayload>('logout', 'POST', {}, true);
}

function ensureDothomeAuthAssets(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (typeof window.DothomeAuthUI?.openModal === 'function') {
    return Promise.resolve(true);
  }
  if (authUiLoadPromise) {
    return authUiLoadPromise;
  }

  authUiLoadPromise = new Promise<boolean>((resolve) => {
    if (!document.querySelector('link[href="/auth/auth-ui.css"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/auth/auth-ui.css';
      document.head.appendChild(link);
    }

    const existingScript = document.querySelector<HTMLScriptElement>('script[src="/auth/auth-ui.js"]');
    if (existingScript) {
      if (typeof window.DothomeAuthUI?.openModal === 'function') {
        resolve(true);
        return;
      }
      existingScript.addEventListener('load', () => resolve(Boolean(window.DothomeAuthUI?.openModal)), {
        once: true,
      });
      existingScript.addEventListener('error', () => resolve(false), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = '/auth/auth-ui.js';
    script.async = true;
    script.onload = () => resolve(Boolean(window.DothomeAuthUI?.openModal));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  }).finally(() => {
    if (!window.DothomeAuthUI?.openModal) {
      authUiLoadPromise = null;
    }
  });

  return authUiLoadPromise;
}

export function preloadAuthPortalAssets(): void {
  void ensureDothomeAuthAssets();
}

export async function openAuthPortalModal(options: {
  mode?: AuthPortalMode;
  tab?: AuthPortalTab;
  onAuthChange?: (me: AuthMePayload) => void;
  onClose?: () => void;
}): Promise<void> {
  const ready = await ensureDothomeAuthAssets();
  if (ready && typeof window.DothomeAuthUI?.openModal === 'function') {
    window.DothomeAuthUI.openModal({
      apiBase: '/auth/api.php',
      mode: options.mode ?? 'auto',
      tab: options.tab,
      showAdminButton: false,
      onAuthChange: (me) => {
        syncCsrfToken(me?.csrfToken);
        options.onAuthChange?.(me);
      },
      onClose: options.onClose,
    });
    return;
  }

  const returnTo = `${window.location.pathname}${window.location.search}`;
  const params = new URLSearchParams();
  params.set('return_to', returnTo);
  if (options.tab) {
    params.set('tab', options.tab);
  }
  window.location.assign(`/auth/?${params.toString()}`);
}
