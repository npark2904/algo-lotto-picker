import type { DrawsPayload, PensionUserState } from '../types/p720';
import { getCsrfToken } from '../../services/authClient';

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

function getP720ApiUrl(action: string): string {
  return `/720pgc/api/index.php?action=${encodeURIComponent(action)}`;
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
    const res = await fetch(getP720ApiUrl('entropy'), {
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
  const res = await fetch(getP720ApiUrl('draws'), {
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
  const res = await fetch(getP720ApiUrl('sync'), {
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

export async function fetchUserState(): Promise<PensionUserState> {
  const res = await fetch(getP720ApiUrl('user-state'), {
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
  return data as unknown as PensionUserState;
}

export async function saveUserState(state: PensionUserState): Promise<PensionUserState> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const csrf = getCsrfToken();
  if (csrf) {
    headers['X-CSRF-Token'] = csrf;
  }

  const res = await fetch(getP720ApiUrl('user-state'), {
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
  return data as unknown as PensionUserState;
}
