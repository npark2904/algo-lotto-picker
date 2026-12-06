import React, { useEffect, useState } from 'react';
import { Ban, Pin, X } from 'lucide-react';
import { MAX_EXCLUDED_PER_SLIP, MAX_FIXED_PER_SLIP } from '../utils/purchasePlan';

export type SlipNumberTab = 'fixed' | 'excluded';

interface SlipNumberModalProps {
  isOpen: boolean;
  slipIndex: number;
  initialTab: SlipNumberTab;
  fixedNumbers: number[];
  excludedNumbers: number[];
  onCancel: () => void;
  onApply: (fixedNumbers: number[], excludedNumbers: number[]) => void;
}

export const SlipNumberModal: React.FC<SlipNumberModalProps> = ({
  isOpen,
  slipIndex,
  initialTab,
  fixedNumbers,
  excludedNumbers,
  onCancel,
  onApply,
}) => {
  const [tab, setTab] = useState<SlipNumberTab>(initialTab);
  const [draftFixed, setDraftFixed] = useState<number[]>(fixedNumbers);
  const [draftExcluded, setDraftExcluded] = useState<number[]>(excludedNumbers);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setDraftFixed(fixedNumbers);
      setDraftExcluded(excludedNumbers);
      setNotice(null);
    }
  }, [isOpen, initialTab, fixedNumbers, excludedNumbers]);

  if (!isOpen) return null;

  const toggleNumber = (num: number) => {
    setNotice(null);
    if (tab === 'fixed') {
      if (draftExcluded.includes(num)) {
        setNotice(`${num}번은 이 용지의 제외수로 지정되어 있습니다.`);
        return;
      }
      const exists = draftFixed.includes(num);
      if (!exists && draftFixed.length >= MAX_FIXED_PER_SLIP) {
        setNotice(`고정수는 용지당 최대 ${MAX_FIXED_PER_SLIP}개까지 선택할 수 있습니다.`);
        return;
      }
      setDraftFixed(
        exists ? draftFixed.filter((n) => n !== num) : [...draftFixed, num].sort((a, b) => a - b),
      );
      return;
    }

    if (draftFixed.includes(num)) {
      setNotice(`${num}번은 이 용지의 고정수로 지정되어 있습니다.`);
      return;
    }
    const exists = draftExcluded.includes(num);
    if (!exists && draftExcluded.length >= MAX_EXCLUDED_PER_SLIP) {
      setNotice(`제외수는 용지당 최대 ${MAX_EXCLUDED_PER_SLIP}개까지 선택할 수 있습니다.`);
      return;
    }
    setDraftExcluded(
      exists
        ? draftExcluded.filter((n) => n !== num)
        : [...draftExcluded, num].sort((a, b) => a - b),
    );
  };

  return (
    <div
      className="strategy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${slipIndex + 1}번째 용지 고정수·제외수 설정`}
      onClick={onCancel}
    >
      <div className="strategy-modal-card slip-num-modal" onClick={(e) => e.stopPropagation()}>
        <div className="strategy-modal-header">
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>
              {slipIndex + 1}번째 용지 · 고정수 · 제외수 설정
            </h3>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              이 용지의 추천 조합에만 개별 적용됩니다.
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={onCancel} aria-label="닫기">
            <X size={14} />
          </button>
        </div>

        <div className="strategy-modal-body">
          <div className="slip-num-tabs">
            <button
              type="button"
              className={`slip-num-tab ${tab === 'fixed' ? 'active-fixed' : ''}`}
              onClick={() => {
                setTab('fixed');
                setNotice(null);
              }}
            >
              <Pin size={13} /> 고정수 ({draftFixed.length}/{MAX_FIXED_PER_SLIP})
            </button>
            <button
              type="button"
              className={`slip-num-tab ${tab === 'excluded' ? 'active-excluded' : ''}`}
              onClick={() => {
                setTab('excluded');
                setNotice(null);
              }}
            >
              <Ban size={13} /> 제외수 ({draftExcluded.length}/{MAX_EXCLUDED_PER_SLIP})
            </button>
          </div>

          <div className="muted" style={{ fontSize: 12 }}>
            {tab === 'fixed'
              ? `선택한 번호가 이 용지의 모든 조합에 무조건 포함됩니다. (최대 ${MAX_FIXED_PER_SLIP}개)`
              : `선택한 번호는 어떤 알고리즘을 선택해도 이 용지 조합에서 완전히 제외됩니다. (최대 ${MAX_EXCLUDED_PER_SLIP}개)`}
          </div>

          {notice && <div className="auth-alert-err">{notice}</div>}

          <div className="lotto-slip">
            <div className={`lotto-slip-header ${tab === 'excluded' ? 'mode-ex' : 'mode-fixed'}`}>
              <div className="row-wrap" style={{ gap: 8 }}>
                <span className="lotto-slip-badge">{tab === 'fixed' ? '고' : 'X'}</span>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 800 }}>
                    {tab === 'fixed' ? '고정수 마킹 (무조건 포함)' : '제외수 마킹 (완전 배제)'}
                  </div>
                </div>
              </div>
              <strong style={{ fontSize: 13 }}>
                {tab === 'fixed'
                  ? `${draftFixed.length}/${MAX_FIXED_PER_SLIP}`
                  : `${draftExcluded.length}/${MAX_EXCLUDED_PER_SLIP}`}
              </strong>
            </div>

            <div className="lotto-slip-body">
              <div className="omr-timing-col" aria-hidden="true">
                {Array.from({ length: 7 }, (_, idx) => (
                  <span key={idx} className="omr-timing-mark" />
                ))}
              </div>
              <div className="omr-grid">
                {Array.from({ length: 45 }, (_, i) => i + 1).map((num) => {
                  const isFixed = draftFixed.includes(num);
                  const isEx = draftExcluded.includes(num);
                  const isMarked = tab === 'fixed' ? isFixed : isEx;
                  const isDisabledOther = tab === 'fixed' ? isEx : isFixed;
                  const cellClass = isMarked
                    ? tab === 'fixed'
                      ? 'omr-cell marked-fixed'
                      : 'omr-cell marked-ex'
                    : isDisabledOther
                      ? 'omr-cell disabled-ex'
                      : 'omr-cell';

                  return (
                    <button
                      key={num}
                      type="button"
                      className={cellClass}
                      onClick={() => toggleNumber(num)}
                      aria-pressed={isMarked}
                    >
                      {num}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lotto-slip-footer">
              <span>
                {tab === 'fixed'
                  ? draftFixed.length > 0
                    ? `고정: ${draftFixed.join(', ')}`
                    : '고정수 없음'
                  : draftExcluded.length > 0
                    ? `제외: ${draftExcluded.join(', ')}`
                    : '제외수 없음'}
              </span>
              <button
                type="button"
                className="slip-clear-btn"
                onClick={() => {
                  setNotice(null);
                  if (tab === 'fixed') setDraftFixed([]);
                  else setDraftExcluded([]);
                }}
              >
                비우기
              </button>
            </div>
          </div>
        </div>

        <div className="strategy-modal-footer">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setNotice(null);
              setDraftFixed([]);
              setDraftExcluded([]);
            }}
          >
            모두 초기화
          </button>
          <div className="row-wrap" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={onCancel}>
              취소
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => onApply(draftFixed, draftExcluded)}
            >
              적용하기
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
