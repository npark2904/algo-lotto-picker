import React from 'react';
import { BarChart3, Lock, LogIn, UserPlus } from 'lucide-react';

interface AuthGatePanelProps {
  featureTitle: string;
  featureDescription: string;
  onOpenLogin: () => void;
  onOpenRegister: () => void;
  onGoPublicAnalysis: () => void;
}

export const AuthGatePanel: React.FC<AuthGatePanelProps> = ({
  featureTitle,
  featureDescription,
  onOpenLogin,
  onOpenRegister,
  onGoPublicAnalysis,
}) => {
  return (
    <div className="card auth-gate-card">
      <div className="auth-gate-icon">
        <Lock size={26} />
      </div>
      <h2 className="card-title" style={{ fontSize: 19, margin: 0 }}>
        {featureTitle}
      </h2>
      <p className="muted" style={{ maxWidth: 460, margin: '8px auto 18px', fontSize: 13 }}>
        {featureDescription}
      </p>
      <div className="row-wrap" style={{ justifyContent: 'center', gap: 10 }}>
        <button type="button" className="btn btn-primary" onClick={onOpenLogin}>
          <LogIn size={15} /> 로그인하기
        </button>
        <button type="button" className="btn btn-emerald" onClick={onOpenRegister}>
          <UserPlus size={15} /> 간편 회원가입
        </button>
        <button type="button" className="btn" onClick={onGoPublicAnalysis}>
          <BarChart3 size={15} /> 공개 통계(수렴 주기·이력) 보기
        </button>
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 16 }}>
        수렴 주기 분석과 당첨 번호 이력은 로그인 없이 바로 열람할 수 있습니다.
      </div>
    </div>
  );
};
