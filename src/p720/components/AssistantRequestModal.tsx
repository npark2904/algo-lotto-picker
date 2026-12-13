import React, { useState } from 'react';
import { Copy, Send, X } from 'lucide-react';
import type { SavedPensionTicketSet } from '../types/p720';
import { useBackOverlay } from '../../utils/backNavigation';
import { canShareText, copyPlainText, shareText } from '../../utils/shareCanvas';
import {
  buildAssistantRequestText,
  requestableTickets,
  type AssistantRequestKind,
} from '../utils/assistantRequest';

interface AssistantRequestModalProps {
  set: SavedPensionTicketSet;
  onClose: () => void;
}

const KINDS: { kind: AssistantRequestKind; label: string; hint: string }[] = [
  { kind: 'check', label: '매진 확인 요청', hint: '구매하지 않고 저장한 번호와 대안 번호의 매진 여부를 확인합니다.' },
  { kind: 'buy', label: '구매 요청', hint: '실구매 체크한 번호만 보냅니다. 매진이면 대체 번호로 진행하고, 결제 전에 확인을 받습니다.' },
];

/** 저장 세트의 번호를 AI 비서 앱으로 보낼 요청 문구로 만들어 공유 창(없으면 복사)으로 전달한다. */
export const AssistantRequestModal: React.FC<AssistantRequestModalProps> = ({ set, onClose }) => {
  useBackOverlay(true, onClose);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const checkCount = requestableTickets(set, 'check').length;
  const buyCount = requestableTickets(set, 'buy').length;
  const canShare = canShareText();

  const run = async (kind: AssistantRequestKind, mode: 'send' | 'copy') => {
    setStatus(null);
    setError(null);
    if (kind === 'buy' && buyCount === 0) {
      window.alert('구매 요청은 실구매 체크한 번호로 보냅니다.\n번호 카드에서 구매할 번호를 "실구매 체크"한 뒤 다시 눌러 주세요.');
      return;
    }
    const text = buildAssistantRequestText(set, kind);
    const title = `${set.targetRound}회차 ${kind === 'check' ? '매진 확인' : '구매'} 요청`;
    try {
      if (mode === 'send' && canShare) {
        const r = await shareText(text, title);
        if (r === 'shared') setStatus('공유 창을 열었습니다. AI 비서 앱을 골라 보내세요.');
        return;
      }
      await copyPlainText(text);
      setStatus('요청 문구를 복사했습니다. AI 비서 앱에 붙여넣어 보내세요.');
    } catch (err) {
      setError(err instanceof Error ? err.message : '처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  };

  return (
    <div
      className="strategy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${set.targetRound}회차 AI 비서 요청`}
      onClick={onClose}
    >
      <div
        className="strategy-modal-card"
        style={{ width: 'min(480px, 100%)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="strategy-modal-header">
          <div className="row-wrap" style={{ gap: 8 }}>
            <Send size={17} color="#7dd3fc" />
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>
              {set.targetRound}회차 AI 비서 요청
            </h3>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="요청 창 닫기">
            <X size={14} />
          </button>
        </div>

        <div className="strategy-modal-body" style={{ fontSize: 13, gap: 12 }}>
          {checkCount === 0 ? (
            <div className="muted">보낼 번호가 없습니다.</div>
          ) : (
            <>
              <div className="muted">
                저장한 {checkCount}개 번호(실구매 체크 {buyCount}개)로 요청 문구를 만들어 AI 비서 앱으로 보냅니다.
              </div>
              {KINDS.map((k) => (
                <div key={k.kind} className="stack-xs" style={{ gap: 6 }}>
                  <div style={{ fontWeight: 700 }}>{k.label}</div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {k.hint}
                  </div>
                  <div className="row-wrap" style={{ gap: 6 }}>
                    {canShare && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => run(k.kind, 'send')}
                      >
                        <Send size={13} /> {k.label} 보내기
                      </button>
                    )}
                    <button type="button" className="btn btn-sm" onClick={() => run(k.kind, 'copy')}>
                      <Copy size={13} /> 문구 복사
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}
          {status && (
            <div role="status" style={{ color: '#6ee7b7', fontWeight: 700 }}>
              {status}
            </div>
          )}
          {error && (
            <div role="alert" style={{ color: '#fb7185', fontWeight: 700 }}>
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
