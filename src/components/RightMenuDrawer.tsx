import React, { useEffect } from 'react';
import {
  ChevronRight,
  Download,
  KeyRound,
  LogIn,
  LogOut,
  Megaphone,
  RefreshCw,
  Shield,
  UserCircle2,
  UserPlus,
  X,
} from 'lucide-react';
import type { AuthPortalTab, AuthUser } from '../services/authClient';

interface RightMenuDrawerProps {
  isOpen: boolean;
  user: AuthUser | null;
  isAdmin: boolean;
  syncing?: boolean;
  showInstallShortcut?: boolean;
  onClose: () => void;
  onOpenMyInfo: () => void;
  onOpenAuth: (tab: AuthPortalTab) => void;
  onLogout: () => void;
  onSyncNow?: () => void;
  onInstallShortcut?: () => void;
  onOpenNotices?: () => void;
}

function formatDateTime(isoStr: string | null | undefined): string {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

export const RightMenuDrawer: React.FC<RightMenuDrawerProps> = ({
  isOpen,
  user,
  isAdmin,
  syncing = false,
  showInstallShortcut = false,
  onClose,
  onOpenMyInfo,
  onOpenAuth,
  onLogout,
  onSyncNow,
  onInstallShortcut,
  onOpenNotices,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="right-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="계정 및 메뉴 사이드바"
      onClick={onClose}
    >
      <aside className="right-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="right-drawer-header">
          <h3 className="right-drawer-title">메뉴</h3>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onClose}
            aria-label="사이드바 닫기"
          >
            <X size={15} />
          </button>
        </div>

        <div className="right-drawer-body">
          <section className="right-drawer-account" aria-label="내 로그인 계정 정보">
            <div className="right-drawer-account-head">
              <span className="muted" style={{ fontSize: 12 }}>
                내 로그인 계정 정보
              </span>
              <div className="row-wrap" style={{ gap: 6 }}>
                <span className={`right-status-pill ${user ? 'logged-in' : 'guest'}`}>
                  {user ? '로그인됨' : '비로그인'}
                </span>
                {user && isAdmin && <span className="right-role-pill">관리자</span>}
              </div>
            </div>

            {user ? (
              <div className="stack-xs" style={{ marginTop: 8 }}>
                <div className="right-drawer-email">{user.email}</div>
                <div className="right-drawer-meta">
                  <span>가입: {formatDateTime(user.createdAt)}</span>
                  <span>최근 로그인: {formatDateTime(user.lastLoginAt)}</span>
                </div>
                <div style={{ marginTop: 6 }}>
                  <button
                    type="button"
                    id="btn-drawer-logout"
                    className="btn btn-sm"
                    style={{ width: '100%' }}
                    onClick={() => {
                      onClose();
                      onLogout();
                    }}
                  >
                    <LogOut size={13} /> 로그아웃
                  </button>
                </div>
              </div>
            ) : (
              <p className="muted" style={{ margin: '8px 0 0', fontSize: 12.5, lineHeight: 1.5 }}>
                로그인하면 불운 역전 마킹, 구매 계획, 전략 설정, 추천 번호 저장 기능을 이용할 수 있습니다.
              </p>
            )}
          </section>

          <nav className="right-drawer-menu" aria-label="사이드바 메뉴">
            {user ? (
              <button
                type="button"
                id="btn-drawer-my-info"
                className="right-drawer-item"
                onClick={() => {
                  onClose();
                  onOpenMyInfo();
                }}
              >
                <div className="right-drawer-item-left">
                  <UserCircle2 size={18} />
                  <div>
                    <div className="right-drawer-item-title">내 정보</div>
                    <div className="right-drawer-item-sub">가입정보 · 비번 변경 · 탈퇴</div>
                  </div>
                </div>
                <ChevronRight size={16} className="muted" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  id="btn-drawer-login"
                  className="right-drawer-item"
                  onClick={() => {
                    onClose();
                    onOpenAuth('login');
                  }}
                >
                  <div className="right-drawer-item-left">
                    <LogIn size={18} />
                    <div>
                      <div className="right-drawer-item-title">로그인</div>
                      <div className="right-drawer-item-sub">공용 계정으로 시작하기</div>
                    </div>
                  </div>
                  <ChevronRight size={16} className="muted" />
                </button>
                <button
                  type="button"
                  id="btn-drawer-register"
                  className="right-drawer-item"
                  onClick={() => {
                    onClose();
                    onOpenAuth('register');
                  }}
                >
                  <div className="right-drawer-item-left">
                    <UserPlus size={18} />
                    <div>
                      <div className="right-drawer-item-title">회원가입</div>
                      <div className="right-drawer-item-sub">이메일로 간편 가입</div>
                    </div>
                  </div>
                  <ChevronRight size={16} className="muted" />
                </button>
                <button
                  type="button"
                  id="btn-drawer-reset"
                  className="right-drawer-item"
                  onClick={() => {
                    onClose();
                    onOpenAuth('reset');
                  }}
                >
                  <div className="right-drawer-item-left">
                    <KeyRound size={18} />
                    <div>
                      <div className="right-drawer-item-title">비밀번호 찾기</div>
                      <div className="right-drawer-item-sub">6자리 이메일 인증 재설정</div>
                    </div>
                  </div>
                  <ChevronRight size={16} className="muted" />
                </button>
              </>
            )}

            {onOpenNotices && (
              <button
                type="button"
                id="btn-drawer-notices"
                className="right-drawer-item"
                onClick={() => {
                  onClose();
                  onOpenNotices();
                }}
              >
                <div className="right-drawer-item-left">
                  <Megaphone size={18} color="#38bdf8" />
                  <div>
                    <div className="right-drawer-item-title">공지사항</div>
                    <div className="right-drawer-item-sub">업데이트 및 안내 사항</div>
                  </div>
                </div>
                <ChevronRight size={16} className="muted" />
              </button>
            )}

            {showInstallShortcut && onInstallShortcut && (
              <button
                type="button"
                id="btn-drawer-install-pwa"
                className="right-drawer-item"
                onClick={() => {
                  onClose();
                  onInstallShortcut();
                }}
              >
                <div className="right-drawer-item-left">
                  <Download size={18} color="#38bdf8" />
                  <div>
                    <div className="right-drawer-item-title">홈 화면에 바로가기 설치</div>
                    <div className="right-drawer-item-sub">앱처럼 홈 화면에서 바로 실행</div>
                  </div>
                </div>
                <ChevronRight size={16} className="muted" />
              </button>
            )}
          </nav>
        </div>

        {user && isAdmin && (
          <div className="right-drawer-footer stack-sm">
            {onSyncNow && (
              <button
                type="button"
                id="btn-drawer-sync"
                className="btn btn-primary"
                style={{ width: '100%' }}
                disabled={syncing}
                onClick={() => {
                  onSyncNow();
                }}
              >
                <RefreshCw size={15} className={syncing ? 'spin-icon' : ''} />
                {syncing ? '회차 동기화 중...' : '최신 회차 동기화'}
              </button>
            )}
            <a
              id="btn-drawer-admin"
              href="/auth/admin"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-amber right-drawer-admin-btn"
              onClick={onClose}
            >
              <Shield size={16} />
              관리자 페이지 이동
            </a>
          </div>
        )}
      </aside>
    </div>
  );
};
