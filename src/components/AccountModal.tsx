import React, { useEffect, useState } from 'react';
import { AlertTriangle, KeyRound, LogOut, Shield, Trash2, UserCheck, X } from 'lucide-react';
import {
  changePassword,
  deleteAccount,
  logoutAccount,
  type AuthMePayload,
  type AuthUser,
  type RegisteredAppSummary,
} from '../services/authClient';

interface AccountModalProps {
  isOpen: boolean;
  user: AuthUser | null;
  isAdmin?: boolean;
  registeredApps: RegisteredAppSummary[];
  onClose: () => void;
  onUserUpdated: (me: AuthMePayload) => void;
  onLoggedOut: (me: AuthMePayload) => void;
  onDeleted: (me: AuthMePayload) => void;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  isOpen,
  user,
  isAdmin = false,
  registeredApps,
  onClose,
  onUserUpdated,
  onLoggedOut,
  onDeleted,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [newPwConfirm, setNewPwConfirm] = useState('');

  const [delPw, setDelPw] = useState('');
  const [delConfirmText, setDelConfirmText] = useState('');
  const [deleteStepTwo, setDeleteStepTwo] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setBanner(null);
      setCurrentPw('');
      setNewPw('');
      setNewPwConfirm('');
      setDelPw('');
      setDelConfirmText('');
      setDeleteStepTwo(false);
    }
  }, [isOpen]);

  if (!isOpen || !user) return null;

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setBanner(null);
    setSubmitting(true);
    try {
      const me = await changePassword(currentPw, newPw, newPwConfirm);
      setCurrentPw('');
      setNewPw('');
      setNewPwConfirm('');
      onUserUpdated(me);
      setBanner({
        type: 'ok',
        text: me.message || '비밀번호가 안전하게 변경되었습니다.',
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : '비밀번호 변경에 실패했습니다.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const me = await logoutAccount();
      onLoggedOut(me);
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : '로그아웃 실패',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePrepareDelete = (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const trimmedConfirm = delConfirmText.trim();
    if (!delPw) {
      setBanner({ type: 'err', text: '본인 확인을 위해 현재 비밀번호를 입력해 주세요.' });
      return;
    }
    if (trimmedConfirm !== '탈퇴' && trimmedConfirm.toUpperCase() !== 'DELETE') {
      setBanner({ type: 'err', text: '확인 문구로 "탈퇴"를 정확히 입력해 주세요.' });
      return;
    }
    setDeleteStepTwo(true);
  };

  const handleConfirmDelete = async () => {
    if (submitting) return;
    setBanner(null);
    setSubmitting(true);
    try {
      const me = await deleteAccount(delPw, delConfirmText.trim());
      setDelPw('');
      setDelConfirmText('');
      setDeleteStepTwo(false);
      onDeleted(me);
    } catch (err) {
      setDeleteStepTwo(false);
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : '회원 탈퇴 처리 중 오류가 발생했습니다.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="strategy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="내 계정 정보"
      onClick={onClose}
    >
      <div className="strategy-modal-card auth-modal" onClick={(e) => e.stopPropagation()}>
        <div className="strategy-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <UserCheck size={18} style={{ color: '#34d399' }} />
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>내 정보 및 보안 설정</h3>
              <div className="muted" style={{ fontSize: 12 }}>
                {user.email}
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="닫기">
            <X size={15} />
          </button>
        </div>

        <div className="strategy-modal-body">
          {banner && (
            <div className={banner.type === 'ok' ? 'auth-alert-ok' : 'auth-alert-err'}>
              {banner.text}
            </div>
          )}

          <div className="auth-info-card">
            <div className="auth-info-row">
              <span className="muted">이메일</span>
              <strong>{user.email}</strong>
            </div>
            <div className="auth-info-row">
              <span className="muted">가입 시각</span>
              <span>{user.createdAt}</span>
            </div>
            <div className="auth-info-row">
              <span className="muted">최근 로그인</span>
              <span>{user.lastLoginAt || '-'}</span>
            </div>
            {registeredApps.length > 0 && (
              <div className="auth-info-row">
                <span className="muted">연동 서비스</span>
                <span>{registeredApps.map((a) => a.label).join(', ')}</span>
              </div>
            )}
          </div>

          <form onSubmit={handlePasswordChange} className="auth-form auth-section-box">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
              <KeyRound size={15} style={{ color: '#60a5fa' }} />
              <span>비밀번호 변경</span>
            </div>
            <label className="auth-field">
              <span>현재 비밀번호</span>
              <input
                id="acc-chg-current"
                type="password"
                className="input-field"
                autoComplete="current-password"
                required
                value={currentPw}
                onChange={(e) => setCurrentPw(e.target.value)}
              />
            </label>
            <label className="auth-field">
              <span>새 비밀번호 (8자 이상, 영문 대·소문자/숫자/특수문자 허용)</span>
              <input
                id="acc-chg-new"
                type="password"
                className="input-field"
                autoComplete="new-password"
                minLength={8}
                required
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
              />
            </label>
            <label className="auth-field">
              <span>새 비밀번호 확인</span>
              <input
                id="acc-chg-new-confirm"
                type="password"
                className="input-field"
                autoComplete="new-password"
                minLength={8}
                required
                value={newPwConfirm}
                onChange={(e) => setNewPwConfirm(e.target.value)}
              />
            </label>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? '변경 중...' : '비밀번호 변경'}
            </button>
          </form>

          <form onSubmit={handlePrepareDelete} className="auth-form auth-danger-box">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#fda4af' }}>
              <Trash2 size={15} />
              <span>회원 탈퇴 및 개인 데이터 전체 삭제</span>
            </div>
            <div style={{ fontSize: 12, color: '#fecdd3', lineHeight: 1.5 }}>
              탈퇴하면 공용 계정과 연동된 로또 저장 번호, 직감 적중 이력, 사용자 전략 설정이 모두
              즉시 영구 삭제되며 복구할 수 없습니다.
            </div>
            <label className="auth-field">
              <span>현재 비밀번호</span>
              <input
                id="acc-del-password"
                type="password"
                className="input-field"
                autoComplete="current-password"
                required
                value={delPw}
                onChange={(e) => {
                  setDelPw(e.target.value);
                  setDeleteStepTwo(false);
                }}
              />
            </label>
            <label className="auth-field">
              <span>확인 문구 입력 (&quot;탈퇴&quot; 입력)</span>
              <input
                id="acc-del-confirm-text"
                type="text"
                className="input-field"
                placeholder="탈퇴"
                required
                value={delConfirmText}
                onChange={(e) => {
                  setDelConfirmText(e.target.value);
                  setDeleteStepTwo(false);
                }}
              />
            </label>

            {!deleteStepTwo ? (
              <button type="submit" className="btn btn-danger" disabled={submitting}>
                1단계: 탈퇴 확인으로 진행
              </button>
            ) : (
              <div className="auth-delete-step2">
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12 }}>
                  <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>
                    <strong>2단계 최종 확인:</strong> 계정과 모든 개인 데이터를 지금 즉시 영구
                    삭제하시겠습니까?
                  </span>
                </div>
                <div className="row-wrap" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={submitting}
                    onClick={() => setDeleteStepTwo(false)}
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    id="acc-del-final-confirm"
                    className="btn btn-sm btn-danger"
                    disabled={submitting}
                    onClick={handleConfirmDelete}
                  >
                    {submitting ? '삭제 처리 중...' : '영구 삭제 확정'}
                  </button>
                </div>
              </div>
            )}
          </form>
        </div>

        <div className="strategy-modal-footer">
          <div className="row-wrap" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={handleLogout} disabled={submitting}>
              <LogOut size={14} /> 로그아웃
            </button>
            {isAdmin && (
              <a
                href="/auth/admin.php"
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-sm btn-amber"
                style={{ textDecoration: 'none' }}
              >
                <Shield size={14} /> 관리자 콘솔
              </a>
            )}
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  );
};
