export interface AuthUser {
  id: number;
  email: string;
  createdAt: string;
  lastLoginAt: string | null;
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

export interface AuthMessageResponse {
  ok: boolean;
  message: string;
}

let currentCsrfToken = '';

export function getCsrfToken(): string {
  return currentCsrfToken;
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
    if (includeCsrf && currentCsrfToken) {
      headers['X-CSRF-Token'] = currentCsrfToken;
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
    currentCsrfToken = data.csrfToken;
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

export function registerAccount(
  email: string,
  password: string,
  passwordConfirm: string,
): Promise<AuthMePayload> {
  return callAuthApi<AuthMePayload>('register', 'POST', {
    email,
    password,
    passwordConfirm,
  });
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

export function requestPasswordReset(email: string): Promise<AuthMessageResponse> {
  return callAuthApi<AuthMessageResponse>('password_reset_request', 'POST', { email });
}

export function confirmPasswordReset(
  email: string,
  code: string,
  newPassword: string,
  newPasswordConfirm: string,
): Promise<AuthMessageResponse> {
  return callAuthApi<AuthMessageResponse>('password_reset_confirm', 'POST', {
    email,
    code,
    newPassword,
    newPasswordConfirm,
  });
}

export function changePassword(
  currentPassword: string,
  newPassword: string,
  newPasswordConfirm: string,
): Promise<AuthMePayload> {
  return callAuthApi<AuthMePayload>(
    'password_change',
    'POST',
    {
      currentPassword,
      newPassword,
      newPasswordConfirm,
    },
    true,
  );
}

export function deleteAccount(
  currentPassword: string,
  confirmText: string,
): Promise<AuthMePayload> {
  return callAuthApi<AuthMePayload>(
    'delete_account',
    'POST',
    {
      currentPassword,
      confirmText,
    },
    true,
  );
}
