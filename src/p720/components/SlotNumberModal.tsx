import React, { useState } from 'react';
import { Ban, Pin, X } from 'lucide-react';
import { DIGIT_POS_LABELS, DIGIT_POSITIONS, GROUP_NUMBERS } from '../types/p720';
import { useBackOverlay } from '../../utils/backNavigation';

export type SlotNumberTab = 'fixed' | 'excluded';

interface SlotNumberModalProps {
  isOpen: boolean;
  slotIndex: number;
  initialTab: SlotNumberTab;
  isSingleMode: boolean;
  fixedGroup: number | null;
  fixedDigits: (number | null)[];
  excludedGroups: number[];
  excludedByPos: number[][];
  onCancel: () => void;
  onApply: (next: {
    fixedGroup: number | null;
    fixedDigits: (number | null)[];
    excludedGroups: number[];
    excludedByPos: number[][];
  }) => void;
}

export const SlotNumberModal: React.FC<SlotNumberModalProps> = ({
  isOpen,
  slotIndex,
  initialTab,
  isSingleMode,
  fixedGroup: initFixedGroup,
  fixedDigits: initFixedDigits,
  excludedGroups: initExcludedGroups,
  excludedByPos: initExcludedByPos,
  onCancel,
  onApply,
}) => {
  const [tab, setTab] = useState<SlotNumberTab>(initialTab);
  const [fixedGroup, setFixedGroup] = useState<number | null>(initFixedGroup);
  const [fixedDigits, setFixedDigits] = useState<(number | null)[]>(
    Array.from({ length: 6 }, (_, i) => initFixedDigits[i] ?? null),
  );
  const [excludedGroups, setExcludedGroups] = useState<number[]>(initExcludedGroups);
  const [excludedByPos, setExcludedByPos] = useState<number[][]>(
    Array.from({ length: 6 }, (_, i) => [...(initExcludedByPos[i] ?? [])]),
  );

  useBackOverlay(isOpen, onCancel);
  if (!isOpen) return null;

  const toggleFixedDigit = (pos: number, d: number) => {
    setFixedDigits((prev) => {
      const next = [...prev];
      next[pos] = next[pos] === d ? null : d;
      return next;
    });
    // remove from excluded at that pos
    setExcludedByPos((prev) =>
      prev.map((arr, idx) => (idx === pos ? arr.filter((x) => x !== d) : arr)),
    );
  };

  const toggleExcludedDigit = (pos: number, d: number) => {
    setExcludedByPos((prev) =>
      prev.map((arr, idx) => {
        if (idx !== pos) return arr;
        if (arr.includes(d)) return arr.filter((x) => x !== d);
        if (arr.length >= 9) return arr;
        return [...arr, d].sort((a, b) => a - b);
      }),
    );
    setFixedDigits((prev) => {
      const next = [...prev];
      if (next[pos] === d) next[pos] = null;
      return next;
    });
  };

  const toggleExcludedGroup = (g: number) => {
    setExcludedGroups((prev) => {
      if (prev.includes(g)) return prev.filter((x) => x !== g);
      if (prev.length >= 4) return prev;
      return [...prev, g].sort((a, b) => a - b);
    });
    if (fixedGroup === g) setFixedGroup(null);
  };

  return (
    <div
      className="strategy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${slotIndex + 1}번 구매 항목 자리별 고정·제외 설정`}
      onClick={onCancel}
    >
      <div className="strategy-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="strategy-modal-header">
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>
              {slotIndex + 1}번 구매 항목 · 자리별 고정수 &amp; 제외수 설정
            </h3>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              특정 자리에 원하는 숫자를 고정하거나 제외할 수 있습니다. (동일 자리에 고정수와 제외수는
              겹칠 수 없습니다)
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={onCancel} aria-label="닫기">
            <X size={14} />
          </button>
        </div>

        <div className="strategy-modal-body">
          <div className="period-pills">
            <button
              type="button"
              className={`period-btn ${tab === 'fixed' ? 'active' : ''}`}
              onClick={() => setTab('fixed')}
            >
              <Pin size={12} /> 고정수 지정
            </button>
            <button
              type="button"
              className={`period-btn ${tab === 'excluded' ? 'active' : ''}`}
              onClick={() => setTab('excluded')}
            >
              <Ban size={12} /> 제외수 지정
            </button>
          </div>

          <div className="p720-dial-grid">
            {isSingleMode && (
              <div className="p720-dial-col">
                <div className="p720-dial-head">조 (1~5)</div>
                <div className="p720-dial-nums group-col">
                  {GROUP_NUMBERS.map((g) => {
                    const isFixed = fixedGroup === g;
                    const isEx = excludedGroups.includes(g);
                    return (
                      <button
                        key={g}
                        type="button"
                        className={`p720-dial-btn ${
                          isFixed ? 'selected-A' : isEx ? 'selected-EX' : ''
                        }`}
                        onClick={() =>
                          tab === 'fixed'
                            ? setFixedGroup((prev) => (prev === g ? null : g))
                            : toggleExcludedGroup(g)
                        }
                      >
                        {g}조 {isFixed ? '📌' : isEx ? '✕' : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {DIGIT_POSITIONS.map((pos) => (
              <div key={pos} className="p720-dial-col">
                <div className="p720-dial-head">{DIGIT_POS_LABELS[pos]}자리</div>
                <div className="p720-dial-nums">
                  {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => {
                    const isFixed = fixedDigits[pos] === d;
                    const isEx = (excludedByPos[pos] ?? []).includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        className={`p720-dial-btn ${
                          isFixed ? 'selected-A' : isEx ? 'selected-EX' : ''
                        }`}
                        onClick={() =>
                          tab === 'fixed'
                            ? toggleFixedDigit(pos, d)
                            : toggleExcludedDigit(pos, d)
                        }
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="strategy-modal-footer" style={{ justifyContent: 'space-between' }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setFixedGroup(null);
              setFixedDigits([null, null, null, null, null, null]);
              setExcludedGroups([]);
              setExcludedByPos([[], [], [], [], [], []]);
            }}
          >
            전체 초기화
          </button>
          <div className="row-wrap" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={onCancel}>
              취소
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                onApply({
                  fixedGroup,
                  fixedDigits,
                  excludedGroups,
                  excludedByPos,
                })
              }
            >
              적용하기
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
