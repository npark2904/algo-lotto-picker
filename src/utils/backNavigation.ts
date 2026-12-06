import { useEffect, useRef } from 'react';

interface OverlayEntry {
  id: number;
  close: () => void;
  hasHistoryEntry: boolean;
}

const overlayStack: OverlayEntry[] = [];
let nextOverlayId = 1;
let ignoringPopCount = 0;

function isGuardState(state: unknown): boolean {
  return Boolean(
    state &&
      typeof state === 'object' &&
      (state as Record<string, unknown>).__lottoGuard === true,
  );
}

function getOverlayStateId(state: unknown): number | null {
  if (!state || typeof state !== 'object') return null;
  const val = (state as Record<string, unknown>).__lottoOverlayId;
  return typeof val === 'number' ? val : null;
}

function pushGuardState(): void {
  try {
    const base =
      window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as Record<string, unknown>)
        : {};
    const next = { ...base, __lottoGuard: true };
    delete (next as Record<string, unknown>).__lottoOverlayId;
    window.history.pushState(next, '', window.location.href);
  } catch {
    // History API가 제한된 환경에서는 무시
  }
}

function pushOverlayState(overlayId: number): boolean {
  try {
    const base =
      window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as Record<string, unknown>)
        : {};
    window.history.pushState(
      { ...base, __lottoGuard: true, __lottoOverlayId: overlayId },
      '',
      window.location.href,
    );
    return true;
  } catch {
    return false;
  }
}

export function registerBackOverlay(close: () => void): () => void {
  const id = nextOverlayId++;
  // 기본 가드 엔트리가 없으면 먼저 확보한 뒤 오버레이 엔트리를 push한다
  if (!isGuardState(window.history.state)) {
    pushGuardState();
  }
  const hasHistoryEntry = pushOverlayState(id);
  const entry: OverlayEntry = { id, close, hasHistoryEntry };
  overlayStack.push(entry);

  return () => {
    const idx = overlayStack.findIndex((item) => item.id === id);
    if (idx === -1) return;
    const [removed] = overlayStack.splice(idx, 1);
    // 사용자가 X버튼/배경클릭으로 직접 닫았을 때 오버레이 히스토리 엔트리가 맨 위라면 조용히 pop하여 정리
    if (removed.hasHistoryEntry && getOverlayStateId(window.history.state) === id) {
      ignoringPopCount += 1;
      try {
        window.history.back();
      } catch {
        ignoringPopCount = Math.max(0, ignoringPopCount - 1);
      }
    }
  };
}

export function useBackOverlay(isOpen: boolean, onClose: () => void): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    return registerBackOverlay(() => closeRef.current());
  }, [isOpen]);
}

export function installAppBackGuard(onExitPrompt: () => void): () => void {
  let exitArmed = false;
  let exitTimer: number | null = null;
  let allowingExit = false;

  const clearExitTimer = () => {
    if (exitTimer !== null) {
      window.clearTimeout(exitTimer);
      exitTimer = null;
    }
  };

  const ensureGuard = () => {
    if (allowingExit) return;
    if (overlayStack.length > 0) return;
    if (!isGuardState(window.history.state)) {
      pushGuardState();
    }
  };

  // 초기 진입 및 사용자 제스처 시 가드 엔트리 확보
  ensureGuard();
  const handleUserGesture = () => {
    ensureGuard();
  };
  window.addEventListener('pointerdown', handleUserGesture, { passive: true, capture: true });
  window.addEventListener('touchstart', handleUserGesture, { passive: true, capture: true });
  window.addEventListener('keydown', handleUserGesture, { passive: true, capture: true });

  const handlePopState = () => {
    if (ignoringPopCount > 0) {
      ignoringPopCount -= 1;
      return;
    }

    if (allowingExit) {
      allowingExit = false;
      return;
    }

    if (overlayStack.length > 0) {
      exitArmed = false;
      clearExitTimer();
      // 백키로 popstate가 발생하면서 오버레이 엔트리가 이미 소비되었으므로
      // cleanup에서 중복 history.back()을 호출하지 않도록 hasHistoryEntry를 끈다
      const topOverlay = overlayStack[overlayStack.length - 1];
      topOverlay.hasHistoryEntry = false;
      overlayStack.pop();
      topOverlay.close();
      return;
    }

    if (exitArmed) {
      exitArmed = false;
      clearExitTimer();
      allowingExit = true;
      window.setTimeout(() => {
        try {
          window.history.back();
        } catch {
          allowingExit = false;
        }
      }, 0);
      return;
    }

    exitArmed = true;
    clearExitTimer();
    exitTimer = window.setTimeout(() => {
      exitArmed = false;
      exitTimer = null;
    }, 2000);
    pushGuardState();
    onExitPrompt();
  };

  window.addEventListener('popstate', handlePopState);

  return () => {
    clearExitTimer();
    window.removeEventListener('popstate', handlePopState);
    window.removeEventListener('pointerdown', handleUserGesture, true);
    window.removeEventListener('touchstart', handleUserGesture, true);
    window.removeEventListener('keydown', handleUserGesture, true);
  };
}
