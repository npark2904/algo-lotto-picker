import React, { useState } from 'react';
import { KeyRound, Lock, LogIn, UserPlus } from 'lucide-react';
import { loginAccount, type AuthMePayload } from '../services/authClient';

interface AuthGatePanelProps {
  featureTitle: string;
  featureDescription: string;
  onAuthSuccess: (me: AuthMePayload) => void;
  onOpenRegister: () => void;
  onOpenReset: () => void;
}

export const AuthGatePanel: React.FC<AuthGatePanelProps> = ({
  featureTitle,
  featureDescription,
  onAuthSuccess,
  onOpenRegister,
  onOpenReset,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const me = await loginAccount(email, password, rememberMe);
      setPassword('');
      onAuthSuccess(me);
    } catch (err) {
      setError(err instanceof Error ? err.message : '로그인에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="card auth-gate-card">
      <div className="auth-gate-inner">
        <div className="auth-gate-icon">
          <Lock size={22} />
        </div>
        <h2 className="card-title" style={{ fontSize: 18, margin: 0 }}>
          {featureTitle}
        </h2>
        <p className="muted" style={{ margin: '6px 0 18px', fontSize: 13 }}>
          {featureDescription}
        </p>

        {error && (
          <div className="auth-alert-err" style={{ marginBottom: 12, textAlign: 'left' }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="auth-form" style={{ textAlign: 'left' }}>
          <label className="auth-field">
            <span>이메일</span>
            <input
              id="gate-login-email"
              type="email"
              className="input-field"
              placeholder="name@example.com"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="auth-field">
            <span>비밀번호</span>
            <input
              id="gate-login-password"
              type="password"
              className="input-field"
              placeholder="비밀번호 입력"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          <label className="auth-remember-row">
            <input
              id="gate-login-remember"
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
            />
            <span>자동 로그인 (로그인 상태 유지)</span>
          </label>

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            <LogIn size={15} />
            {submitting ? '로그인 중...' : '로그인'}
          </button>
        </form>

        <div className="auth-gate-footer">
          <button type="button" className="btn btn-emerald btn-sm" onClick={onOpenRegister}>
            <UserPlus size={14} /> 회원가입
          </button>
          <button type="button" className="auth-link-btn" onClick={onOpenReset}>
            <KeyRound size={13} /> 비밀번호 찾기
          </button>
        </div>
      </div>
    </div>
  );
};
