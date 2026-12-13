import React, { useState } from 'react';
import { Copy, Send, X } from 'lucide-react';
import { useBackOverlay } from '../utils/backNavigation';
import type { GroupedSlipTickets } from '../utils/purchasePlan';
import {
  LOTTO_ONLINE_LIMIT_WON,
  buildLottoAssistantRequestText,
} from '../utils/assistantRequest';
import { canShareText, copyPlainText, shareText } from '../utils/shareCanvas';

interface AssistantRequestModalProps {
  round: number;
  slip: GroupedSlipTickets;
  onClose: () => void;
}

/** 용지 1장의 번호를 AI 비서 앱으로 보낼 구매 요청 문구로 만들어 공유 창(없으면 복사)으로 전달한다. */
export const AssistantRequestModal: React.FC<AssistantRequestModalProps> = ({ round, slip, onClose }) => {
  useBackOverlay(true, onClose);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canShare = canShareText();
  const text = buildLottoAssistantRequestText(round, slip);

  const run = async (mode: 'send' | 'copy') => {
    setStatus(null);
    setError(null);
    if (!text) return;
    try {
      if (mode === 'send' && canShare) {
        const r = await shareText(text, `${round}회차 로또 구매 요청`);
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
      aria-label={`${round}회차 ${slip.slipNo}번째 용지 AI 비서 요청`}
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
              {round}회차 {slip.slipNo}번째 용지 AI 비서 요청
            </h3>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="요청 창 닫기">
            <X size={14} />
          </button>
        </div>

        <div className="strategy-modal-body" style={{ fontSize: 13, gap: 12 }}>
          <div className="muted">
            동행복권 구매한도 {LOTTO_ONLINE_LIMIT_WON.toLocaleString()}원에 맞춰 용지 1장({slip.tickets.length}게임 ·{' '}
            {(slip.tickets.length * 1000).toLocaleString()}원)만 보냅니다. 결제 전에 AI 비서가 번호와 금액을
            먼저 확인받습니다.
          </div>
          {text ? (
            <div className="row-wrap" style={{ gap: 6 }}>
              {canShare && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => run('send')}>
                  <Send size={13} /> 구매 요청 보내기
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => run('copy')}>
                <Copy size={13} /> 문구 복사
              </button>
            </div>
          ) : (
            <div className="muted">이 용지는 구매한도를 넘어 요청할 수 없습니다.</div>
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
