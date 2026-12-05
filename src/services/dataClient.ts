import type { DrawsPayload, UserState } from '../types/lotto';

export interface EntropyPayload {
  source: 'nist-hybrid' | 'local-hw';
  nistHex: string | null;
  pulseTime: string | null;
  pulseIndex?: number | null;
  cached?: boolean;
  warning?: string;
}

export async function fetchPhysicalEntropy(): Promise<EntropyPayload> {
  try {
    const res = await fetch('/api/entropy', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } catch {
    return {
      source: 'local-hw',
      nistHex: null,
      pulseTime: null,
    };
  }
}

export async function fetchDraws(): Promise<DrawsPayload> {
  const res = await fetch('/api/draws', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`당첨 이력 조회 실패 (HTTP ${res.status})`);
  }
  return await res.json();
}

export async function syncDrawsNow(): Promise<DrawsPayload> {
  const res = await fetch('/api/sync', { method: 'POST' });
  if (!res.ok) {
    throw new Error(`동행복권 동기화 실패 (HTTP ${res.status})`);
  }
  return await res.json();
}

export async function fetchUserState(): Promise<UserState> {
  const res = await fetch('/api/user-state', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`사용자 상태 조회 실패 (HTTP ${res.status})`);
  }
  return await res.json();
}

export async function saveUserState(state: UserState): Promise<UserState> {
  const res = await fetch('/api/user-state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(state),
  });
  if (!res.ok) {
    throw new Error(`사용자 상태 저장 실패 (HTTP ${res.status})`);
  }
  return await res.json();
}

export async function sendHeartbeat(): Promise<void> {
  try {
    await fetch('/api/heartbeat', { method: 'POST', keepalive: true });
  } catch {
    // Ignore transient errors during shutdown or dev mode
  }
}
