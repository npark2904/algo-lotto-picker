import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Mail, MessageCircle, Send, Share2, X } from 'lucide-react';
import { useBackOverlay } from '../utils/backNavigation';
import { canShareText, copyPlainText, shareText } from '../utils/shareCanvas';
import { KAKAOTALK_URL, buildFullTextMailto, openExternalApp } from '../utils/desktopShare';

export interface AssistantRequest {
  /** 비서에게 보낼 요청 문구 */
  text: string;
  /** 팝업 제목이자 이미지 맨 위 띠의 제목(휴대폰) */
  title: string;
  /** 앱 이름과 회차 */
  right: string;
  /** 이미지 파일 이름(.png, 휴대폰) */
  fileName: string;
}

interface AssistantRequestModalProps {
  request: AssistantRequest;
  onClose: () => void;
}

/**
 * PC용 AI 비서 요청 팝업. 피클·뮤즈처럼 이 사이트에 직접 들어와 진행하는 비서가 읽을 수 있게
 * 요청 내용을 글자로만 보여 주고(긴 내용은 안에서 스크롤), 아래에 일반 공유와 같은 버튼(카카오톡·메일·복사·OS 공유)을 둔다.
 */
export const AssistantRequestModal: React.FC<AssistantRequestModalProps> = ({ request, onClose }) => {
  useBackOverlay(true, onClose);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<string | null>) => {
    setStatus(null);
    setError(null);
    try {
      setStatus(await fn());
    } catch (err) {
      setError(err instanceof Error ? err.message : '처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  };

  const copyText = () =>
    run(async () => {
      await copyPlainText(request.text);
      return '요청 내용을 복사했습니다. AI 비서 대화창에 붙여넣어(Ctrl+V) 보내세요.';
    });

  const sendViaKakao = () =>
    run(async () => {
      await copyPlainText(request.text);
      openExternalApp(KAKAOTALK_URL);
      return '요청 내용을 복사했습니다. 카카오톡 대화방에서 Ctrl+V로 붙여넣어 보내세요. 카카오톡이 열리지 않으면 직접 실행해 주세요.';
    });

  const sendViaMail = () =>
    run(async () => {
      await copyPlainText(request.text);
      const mail = buildFullTextMailto(request.title, request.text);
      openExternalApp(mail.url);
      return mail.bodyIncluded
        ? '요청 내용을 담은 새 메일을 엽니다.'
        : '새 메일을 엽니다. 내용이 길어 복사해 두었으니 본문에 Ctrl+V로 붙여넣으세요.';
    });

  const sendViaOs = () =>
    run(async () => {
      const r = await shareText(request.text);
      return r === 'shared' ? '공유 창을 열었습니다.' : null;
    });

  return createPortal(
    // portal의 이벤트도 React 트리를 따라 올라가므로, 메뉴를 품은 카드가 반응하지 않게 여기서 멈춘다.
    <div
      className="strategy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={request.title}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div
        className="strategy-modal-card"
        style={{ width: 'min(620px, 100%)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="strategy-modal-header">
          <div className="row-wrap" style={{ gap: 8 }}>
            <Send size={17} color="#7dd3fc" />
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>{request.title}</h3>
            <span className="muted" style={{ fontSize: 12 }}>
              {request.right}
            </span>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="요청 창 닫기">
            <X size={14} />
          </button>
        </div>

        <div className="strategy-modal-body" style={{ gap: 10 }}>
          <div className="assistant-request-text" data-testid="assistant-request-text" tabIndex={0}>
            {request.text}
          </div>
          {status && (
            <div role="status" style={{ color: '#6ee7b7', fontWeight: 700, fontSize: 13 }}>
              {status}
            </div>
          )}
          {error && (
            <div role="alert" style={{ color: '#fb7185', fontWeight: 700, fontSize: 13 }}>
              {error}
            </div>
          )}
        </div>

        <div className="strategy-modal-footer share-actions">
          <button type="button" className="btn btn-sm" onClick={() => void sendViaKakao()}>
            <MessageCircle size={13} /> 카카오톡
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void sendViaMail()}>
            <Mail size={13} /> 메일
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void copyText()}>
            <Copy size={13} /> 텍스트 복사
          </button>
          {canShareText() && (
            <button type="button" className="btn btn-sm" onClick={() => void sendViaOs()}>
              <Share2 size={13} /> OS 공유
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
