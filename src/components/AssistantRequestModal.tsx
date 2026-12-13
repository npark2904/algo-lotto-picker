import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Send, X } from 'lucide-react';
import { useBackOverlay } from '../utils/backNavigation';
import { canCopyImage } from '../utils/shareCanvas';
import { copyImageWhenReady } from '../utils/desktopShare';
import { renderRequestImage } from '../utils/requestImage';

export interface AssistantRequest {
  /** 비서에게 보낼 요청 문구 */
  text: string;
  /** 팝업 제목이자 이미지 맨 위 띠의 제목 */
  title: string;
  /** 앱 이름과 회차 */
  right: string;
  /** 이미지 파일 이름(.png) */
  fileName: string;
}

interface AssistantRequestModalProps {
  request: AssistantRequest;
  onClose: () => void;
}

/**
 * PC용 AI 비서 요청 팝업. 피클·뮤즈처럼 이 사이트에 직접 들어와 진행하는 비서가 읽을 수 있게
 * 요청 내용을 그림이 아닌 실제 글자로 보여 주고, 다른 곳의 비서에게 보낼 때 쓰도록 아래에 이미지 복사 버튼을 둔다.
 */
export const AssistantRequestModal: React.FC<AssistantRequestModalProps> = ({ request, onClose }) => {
  useBackOverlay(true, onClose);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const copyImage = async () => {
    setStatus(null);
    setError(null);
    if (!canCopyImage()) {
      setError('이 브라우저는 이미지 복사를 지원하지 않습니다. Chrome이나 Edge에서 열어 주세요.');
      return;
    }
    try {
      await copyImageWhenReady(
        renderRequestImage(request.text, request.title, request.right, request.fileName).then((r) => r.blob),
      );
      setStatus('요청 이미지를 복사했습니다. AI 비서 대화창에 붙여넣어(Ctrl+V) 보내세요.');
    } catch (err) {
      setError(err instanceof Error ? err.message : '처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  };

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
          <div className="assistant-request-text" data-testid="assistant-request-text">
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
          <button type="button" className="btn btn-primary" onClick={() => void copyImage()}>
            <Copy size={13} /> 이미지 복사
          </button>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};
