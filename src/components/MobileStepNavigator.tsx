import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useBackOverlay } from '../utils/backNavigation';

export type WizardStepNumber = 1 | 2 | 3 | 4 | 5;

export interface WizardStepItem {
  id: WizardStepNumber;
  label: string;
}

export const DEFAULT_PREDICT_STEPS: WizardStepItem[] = [
  { id: 1, label: '1단계 · 불운 역전 마킹' },
  { id: 2, label: '2단계 · 구매 계획' },
  { id: 3, label: '3단계 · 전략 · 알고리즘 튜닝' },
  { id: 4, label: '4단계 · 전략 적용/검증' },
  { id: 5, label: '5단계 · 최종 추천 번호' },
];

/** Lotto wizard after the step 3/4 merge (p720 keeps DEFAULT_PREDICT_STEPS). */
export const LOTTO_PREDICT_STEPS: WizardStepItem[] = [
  { id: 1, label: '1단계 · 불운 역전 마킹' },
  { id: 2, label: '2단계 · 구매 계획' },
  { id: 3, label: '3단계 · 전략 · 검증' },
  { id: 4, label: '4단계 · 최종 추천 번호' },
];

interface MobileStepNavigatorProps {
  step: WizardStepNumber;
  onChangeStep: (next: WizardStepNumber) => void;
  steps?: WizardStepItem[];
}

export const MobileStepNavigator: React.FC<MobileStepNavigatorProps> = ({
  step,
  onChangeStep,
  steps = DEFAULT_PREDICT_STEPS,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useBackOverlay(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const currentIdx = Math.max(0, steps.findIndex((s) => s.id === step));
  const currentItem = steps[currentIdx] ?? steps[0];
  const prevItem = currentIdx > 0 ? steps[currentIdx - 1] : null;
  const nextItem = currentIdx < steps.length - 1 ? steps[currentIdx + 1] : null;

  const selectStep = (target: WizardStepNumber) => {
    setOpen(false);
    onChangeStep(target);
  };

  return (
    <div ref={rootRef} className="mobile-step-nav">
      <div className="mobile-step-track" aria-hidden="true">
        {steps.map((s) => (
          <button
            key={s.id}
            type="button"
            tabIndex={-1}
            className={`mobile-step-seg ${
              s.id === step ? 'active' : s.id < step ? 'done' : ''
            }`}
            onClick={() => selectStep(s.id)}
            aria-label={s.label}
          />
        ))}
      </div>

      <div className="mobile-step-snap-row">
        {prevItem ? (
          <button
            type="button"
            className="mobile-step-peek prev"
            onClick={() => selectStep(prevItem.id)}
            title={`이전: ${prevItem.label}`}
            aria-label={`이전 단계: ${prevItem.label}`}
          >
            <span className="mobile-step-peek-text">{prevItem.label}</span>
          </button>
        ) : (
          <span className="mobile-step-peek empty" aria-hidden="true" />
        )}

        <button
          type="button"
          className={`mobile-step-hero ${open ? 'open' : ''}`}
          aria-expanded={open}
          aria-haspopup="listbox"
          onClick={() => setOpen((v) => !v)}
        >
          <span className="mobile-step-hero-meta">
            <span>
              {currentIdx + 1} / {steps.length} 단계
            </span>
            <ChevronDown size={13} className={`mobile-step-chevron ${open ? 'rotated' : ''}`} />
          </span>
          <span className="mobile-step-hero-title">{currentItem.label}</span>
        </button>

        {nextItem ? (
          <button
            type="button"
            className="mobile-step-peek next"
            onClick={() => selectStep(nextItem.id)}
            title={`다음: ${nextItem.label}`}
            aria-label={`다음 단계: ${nextItem.label}`}
          >
            <span className="mobile-step-peek-text">{nextItem.label}</span>
          </button>
        ) : (
          <span className="mobile-step-peek empty" aria-hidden="true" />
        )}
      </div>

      {open && (
        <div className="mobile-step-dropdown" role="listbox" aria-label="번호 뽑기 단계 선택">
          {steps.map((s) => {
            const isActive = s.id === step;
            const isDone = s.id < step;
            return (
              <button
                key={s.id}
                type="button"
                role="option"
                aria-selected={isActive}
                className={`mobile-step-option ${isActive ? 'active' : isDone ? 'done' : ''}`}
                onClick={() => selectStep(s.id)}
              >
                <span className="mobile-step-option-badge">{s.id}</span>
                <span className="mobile-step-option-label">{s.label}</span>
                <span className="mobile-step-option-state">
                  {isActive ? '현재' : isDone ? <Check size={13} /> : null}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
