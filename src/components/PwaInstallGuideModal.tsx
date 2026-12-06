import React from 'react';
import { Download, ExternalLink, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import type { MobileInstallEnv } from '../utils/pwaInstall';

interface PwaInstallGuideModalProps {
  isOpen: boolean;
  env: MobileInstallEnv;
  canNativePrompt: boolean;
  appName?: string;
  iconSrc?: string;
  onNativeInstall: () => void;
  onOpenExternal: () => void;
  onDismissForever?: () => void;
  onClose: () => void;
}

export const PwaInstallGuideModal: React.FC<PwaInstallGuideModalProps> = ({
  isOpen,
  env,
  canNativePrompt,
  appName = 'LottoPGC',
  iconSrc = '/lotto/icon-192.png',
  onNativeInstall,
  onOpenExternal,
  onDismissForever,
  onClose,
}) => {
  if (!isOpen) return null;

  const isInApp = env.inAppKind !== 'none';

  return (
    <div
      className="strategy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="홈 화면 바로가기 아이콘 설치 안내"
      onClick={onClose}
    >
      <div className="strategy-modal-card pwa-guide-modal" onClick={(e) => e.stopPropagation()}>
        <div className="strategy-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <img
              src={iconSrc}
              alt={`${appName} 아이콘`}
              className="pwa-guide-icon"
            />
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>{appName} 홈 화면 추가</h3>
              <div className="muted" style={{ fontSize: 12 }}>
                앱처럼 바로 실행할 수 있는 바로가기 아이콘을 만듭니다
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="닫기">
            <X size={15} />
          </button>
        </div>

        <div className="strategy-modal-body">
          {canNativePrompt ? (
            <div className="stack-sm">
              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>
                아래 버튼을 누르면 브라우저의 <strong>앱 설치</strong> 창이 열리며 홈 화면에{' '}
                {appName} 아이콘이 바로 생성됩니다.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%', padding: '11px 16px' }}
                onClick={onNativeInstall}
              >
                <Download size={16} /> 지금 홈 화면에 설치하기
              </button>
            </div>
          ) : isInApp ? (
            <div className="stack-sm">
              <div className="pwa-guide-box">
                <strong>인앱 브라우저에서는 바로 설치할 수 없습니다</strong>
                <p style={{ margin: '6px 0 0', fontSize: 12.5, lineHeight: 1.55 }}>
                  {env.isIos
                    ? 'Safari(기본 브라우저)로 이동한 뒤, 하단 공유 버튼 → "홈 화면에 추가"를 눌러 주세요.'
                    : 'Chrome(기본 브라우저)으로 이동하면 원터치로 홈 화면에 바로가기 아이콘을 설치할 수 있습니다.'}
                </p>
              </div>
              {(env.inAppKind === 'kakaotalk' || env.isAndroid) && (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: '100%', padding: '11px 16px' }}
                  onClick={onOpenExternal}
                >
                  <ExternalLink size={16} />
                  {env.isIos ? 'Safari로 열기' : 'Chrome 브라우저로 열기'}
                </button>
              )}
              <div className="pwa-guide-steps">
                <div className="pwa-guide-step">
                  <span className="pwa-step-num">1</span>
                  <span>
                    화면 우측 하단 또는 상단의 <strong>메뉴(··· / ⋮)</strong>를 눌러{' '}
                    <strong>{env.isIos ? 'Safari로 열기' : '다른 브라우저로 열기'}</strong> 선택
                  </span>
                </div>
                <div className="pwa-guide-step">
                  <span className="pwa-step-num">2</span>
                  <span>
                    외부 브라우저가 열리면 뜨는 <strong>홈 화면 설치</strong> 버튼을 눌러 완료
                  </span>
                </div>
              </div>
            </div>
          ) : env.isIos ? (
            <div className="stack-sm">
              {env.isIosNonSafari && (
                <div className="pwa-guide-box">
                  <strong>Safari에서 설치해 주세요</strong>
                  <p style={{ margin: '6px 0 0', fontSize: 12.5, lineHeight: 1.55 }}>
                    iOS에서는 <strong>Safari</strong>에서만 홈 화면 바로가기 아이콘 추가가
                    지원됩니다.
                  </p>
                </div>
              )}
              <div className="pwa-guide-steps">
                <div className="pwa-guide-step">
                  <span className="pwa-step-num">1</span>
                  <span>
                    브라우저 하단(또는 상단)의{' '}
                    <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <Share size={14} /> 공유 버튼
                    </strong>
                    을 누르세요.
                  </span>
                </div>
                <div className="pwa-guide-step">
                  <span className="pwa-step-num">2</span>
                  <span>
                    메뉴를 아래로 내려{' '}
                    <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <PlusSquare size={14} /> 홈 화면에 추가
                    </strong>
                    를 누른 뒤 우측 상단 <strong>추가</strong>를 누르세요.
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="stack-sm">
              <div className="pwa-guide-steps">
                <div className="pwa-guide-step">
                  <span className="pwa-step-num">1</span>
                  <span>
                    브라우저 우측 상단의 <strong>메뉴(⋮)</strong> 버튼을 누르세요.
                  </span>
                </div>
                <div className="pwa-guide-step">
                  <span className="pwa-step-num">2</span>
                  <span>
                    <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <Smartphone size={14} /> 앱 설치
                    </strong>{' '}
                    또는 <strong>홈 화면에 추가</strong>를 선택하세요.
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="strategy-modal-footer" style={{ justifyContent: 'space-between' }}>
          {onDismissForever ? (
            <button type="button" className="btn btn-sm" onClick={onDismissForever}>
              이미 설치함 · 배너 숨기기
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="btn btn-sm" onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  );
};
