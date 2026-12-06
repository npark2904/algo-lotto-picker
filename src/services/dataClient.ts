import type { DrawsPayload, UserState } from '../types/lotto';
import { getCsrfToken } from './authClient';

export interface EntropyPayload {
  source: 'nist-hybrid' | 'local-hw';
  nistHex: string | null;
  pulseTime: string | null;
  pulseIndex?: number | null;
  cached?: boolean;
  warning?: string;
}

export class AuthRequiredError extends Error {
  constructor(message = '로그인이 필요한 기능입니다.') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

function getLottoApiUrl(action: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}api/index.php?action=${encodeURIComponent(action)}`;
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`서버 응답을 해석할 수 없습니다 (HTTP ${res.status}).`);
  }
}

export async function fetchPhysicalEntropy(): Promise<EntropyPayload> {
  try {
    const res = await fetch(getLottoApiUrl('entropy'), {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as EntropyPayload;
  } catch {
    return {
      source: 'local-hw',
      nistHex: null,
      pulseTime: null,
    };
  }
}

export async function fetchDraws(): Promise<DrawsPayload> {
  const res = await fetch(getLottoApiUrl('draws'), {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    const msg = typeof data.error === 'string' ? data.error : `당첨 이력 조회 실패 (HTTP ${res.status})`;
    throw new Error(msg);
  }
  return data as unknown as DrawsPayload;
}

export async function syncDrawsNow(): Promise<DrawsPayload> {
  const res = await fetch(getLottoApiUrl('sync'), {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    const msg = typeof data.error === 'string' ? data.error : `동행복권 동기화 실패 (HTTP ${res.status})`;
    throw new Error(msg);
  }
  return data as unknown as DrawsPayload;
}

export async function fetchUserState(): Promise<UserState> {
  const res = await fetch(getLottoApiUrl('user-state'), {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const data = await parseJsonSafe(res);
  if (res.status === 401) {
    throw new AuthRequiredError(
      typeof data.error === 'string' ? data.error : '로그인이 필요한 기능입니다.',
    );
  }
  if (!res.ok) {
    const msg =
      typeof data.error === 'string' ? data.error : `사용자 상태 조회 실패 (HTTP ${res.status})`;
    throw new Error(msg);
  }
  return data as unknown as UserState;
}

export async function saveUserState(state: UserState): Promise<UserState> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const csrf = getCsrfToken();
  if (csrf) {
    headers['X-CSRF-Token'] = csrf;
  }

  const res = await fetch(getLottoApiUrl('user-state'), {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers,
    body: JSON.stringify(state),
  });
  const data = await parseJsonSafe(res);
  if (res.status === 401) {
    throw new AuthRequiredError(
      typeof data.error === 'string' ? data.error : '로그인이 필요한 기능입니다.',
    );
  }
  if (!res.ok) {
    const msg =
      typeof data.error === 'string' ? data.error : `사용자 상태 저장 실패 (HTTP ${res.status})`;
    throw new Error(msg);
  }
  return data as unknown as UserState;
}
