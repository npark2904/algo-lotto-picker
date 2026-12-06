import React, { useEffect, useState } from 'react';
import { AlertTriangle, KeyRound, LogIn, ShieldAlert, UserPlus, X } from 'lucide-react';
import {
  confirmPasswordReset,
  loginAccount,
  registerAccount,
  requestPasswordReset,
  type AuthMePayload,
} from '../services/authClient';

export type AuthModalTab = 'login' | 'register' | 'reset';

interface AuthModalProps {
  isOpen: boolean;
  initialTab?: AuthModalTab;
  reasonMessage?: string | null;
  onClose: () => void;
  onAuthSuccess: (me: AuthMePayload) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  initialTab = 'login',
  reasonMessage,
  onClose,
  onAuthSuccess,
}) => {
  const [tab, setTab] = useState<AuthModalTab>(initialTab);
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regPasswordConfirm, setRegPasswordConfirm] = useState('');

  const [resetEmail, setResetEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPw, setResetNewPw] = useState('');
  const [resetNewPwConfirm, setResetNewPwConfirm] = useState('');

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setBanner(null);
    }
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  const switchTab = (next: AuthModalTab) => {
    setTab(next);
    setBanner(null);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setBanner(null);
    setSubmitting(true);
    try {
      const me = await loginAccount(loginEmail, loginPassword);
      setLoginPassword('');
      onAuthSuccess(me);
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : '로그인에 실패했습니다.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setBanner(null);
    setSubmitting(true);
    try {
      const me = await registerAccount(regEmail, regPassword, regPasswordConfirm);
      setRegPassword('');
      setRegPasswordConfirm('');
      onAuthSuccess(me);
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : '회원가입에 실패했습니다.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setBanner(null);
    setSubmitting(true);
    try {
      const res = await requestPasswordReset(resetEmail);
      setBanner({
        type: 'ok',
        text: res.message || '6자리 인증 코드를 이메일로 발송했습니다.',
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : '인증 코드 요청에 실패했습니다.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setBanner(null);
    setSubmitting(true);
    try {
      const res = await confirmPasswordReset(
        resetEmail,
        resetCode,
        resetNewPw,
        resetNewPwConfirm,
      );
      setLoginEmail(resetEmail);
      setResetCode('');
      setResetNewPw('');
      setResetNewPwConfirm('');
      setTab('login');
      setBanner({
        type: 'ok',
        text: res.message || '비밀번호가 재설정되었습니다. 새 비밀번호로 로그인해 주세요.',
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : '비밀번호 재설정에 실패했습니다.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="strategy-modal-backdrop" role="dialog" aria-modal="true" aria-label="계정 로그인 및 가입">
      <div className="strategy-modal auth-modal" onClick={(e) => e.stopPropagation()}>
        <div className="strategy-modal-head">
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>공용 계정 센터</h3>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              이메일 계정으로 내 저장 번호·직감 통계·맞춤 전략을 안전하게 분리 보관합니다.
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="닫기">
            <X size={15} />
          </button>
        </div>

        <div className="strategy-modal-body">
          {reasonMessage && (
            <div className="auth-reason-box">
              <AlertTriangle size={15} />
              <span>{reasonMessage}</span>
            </div>
          )}

          <div className="auth-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'login'}
              className={`auth-tab-btn ${tab === 'login' ? 'active' : ''}`}
              onClick={() => switchTab('login')}
            >
              <LogIn size={14} /> 로그인
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'register'}
              className={`auth-tab-btn ${tab === 'register' ? 'active' : ''}`}
              onClick={() => switchTab('register')}
            >
              <UserPlus size={14} /> 간편 가입
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'reset'}
              className={`auth-tab-btn ${tab === 'reset' ? 'active' : ''}`}
              onClick={() => switchTab('reset')}
            >
              <KeyRound size={14} /> 비밀번호 찾기
            </button>
          </div>

          {banner && (
            <div className={banner.type === 'ok' ? 'auth-alert-ok' : 'auth-alert-err'}>
              {banner.text}
            </div>
          )}

          {tab === 'login' && (
            <form onSubmit={handleLogin} className="auth-form">
              <label className="auth-field">
                <span>이메일</span>
                <input
                  id="auth-login-email"
                  type="email"
                  className="input-field"
                  placeholder="name@example.com"
                  autoComplete="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                />
              </label>
              <label className="auth-field">
                <span>비밀번호</span>
                <input
                  id="auth-login-password"
                  type="password"
                  className="input-field"
                  placeholder="비밀번호 입력"
                  autoComplete="current-password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                />
              </label>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? '로그인 중...' : '로그인'}
              </button>
            </form>
          )}

          {tab === 'register' && (
            <form onSubmit={handleRegister} className="auth-form">
              <div className="auth-warning-banner" role="alert">
                <ShieldAlert size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <div>
                  <strong>다른 사이트 비밀번호 재사용 금지</strong>
                  <div style={{ fontSize: 12, marginTop: 2 }}>
                    포털·금융·타 서비스에서 사용 중인 비밀번호를 그대로 쓰지 말고, 이 사이트 전용
                    새 비밀번호를 입력해 주세요.
                  </div>
                </div>
              </div>

              <label className="auth-field">
                <span>이메일</span>
                <input
                  id="auth-reg-email"
                  type="email"
                  className="input-field"
                  placeholder="name@example.com"
                  autoComplete="email"
                  required
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                />
              </label>
              <label className="auth-field">
                <span>비밀번호 (최소 8자, 영문 대·소문자 / 숫자 / 특수문자 허용)</span>
                <input
                  id="auth-reg-password"
                  type="password"
                  className="input-field"
                  placeholder="8자 이상 입력"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                />
              </label>
              <label className="auth-field">
                <span>비밀번호 확인</span>
                <input
                  id="auth-reg-password-confirm"
                  type="password"
                  className="input-field"
                  placeholder="비밀번호 다시 입력"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  value={regPasswordConfirm}
                  onChange={(e) => setRegPasswordConfirm(e.target.value)}
                />
              </label>
              <button type="submit" className="btn btn-emerald" disabled={submitting}>
                {submitting ? '가입 처리 중...' : '간편 가입하고 시작하기'}
              </button>
            </form>
          )}

          {tab === 'reset' && (
            <div className="stack-md">
              <form onSubmit={handleResetRequest} className="auth-form">
                <label className="auth-field">
                  <span>가입된 이메일 주소</span>
                  <input
                    id="auth-reset-email"
                    type="email"
                    className="input-field"
                    placeholder="name@example.com"
                    autoComplete="email"
                    required
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                  />
                </label>
                <button type="submit" className="btn btn-amber" disabled={submitting}>
                  {submitting ? '발송 중...' : '1. 6자리 인증 코드 받기'}
                </button>
              </form>

              <form onSubmit={handleResetConfirm} className="auth-form auth-reset-divider">
                <label className="auth-field">
                  <span>이메일로 받은 6자리 인증 코드</span>
                  <input
                    id="auth-reset-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    className="input-field"
                    placeholder="6자리 숫자 (예: 123456)"
                    required
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                  />
                </label>
                <label className="auth-field">
                  <span>새 비밀번호 (8자 이상, 영문 대·소문자/숫자/특수문자 허용)</span>
                  <input
                    id="auth-reset-new-pw"
                    type="password"
                    className="input-field"
                    placeholder="새 비밀번호 입력"
                    autoComplete="new-password"
                    minLength={8}
                    required
                    value={resetNewPw}
                    onChange={(e) => setResetNewPw(e.target.value)}
                  />
                </label>
                <label className="auth-field">
                  <span>새 비밀번호 확인</span>
                  <input
                    id="auth-reset-new-pw-confirm"
                    type="password"
                    className="input-field"
                    placeholder="새 비밀번호 다시 입력"
                    autoComplete="new-password"
                    minLength={8}
                    required
                    value={resetNewPwConfirm}
                    onChange={(e) => setResetNewPwConfirm(e.target.value)}
                  />
                </label>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? '재설정 중...' : '2. 비밀번호 재설정 완료'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
