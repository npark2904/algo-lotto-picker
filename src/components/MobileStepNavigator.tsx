import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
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
  const [carouselWidth, setCarouselWidth] = useState(0);
  const [floatTop, setFloatTop] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const carouselRef = useRef<HTMLDivElement>(null);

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

  // Card sizes follow the carousel width (the neighbouring steps show cut off at the sides).
  useLayoutEffect(() => {
    const el = carouselRef.current;
    if (!el) return undefined;
    const measure = () => setCarouselWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Small floating button while the step indicator is scrolled out of view (mobile layout only).
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const root = rootRef.current;
      if (!root || root.offsetParent === null) {
        setFloatTop(null);
        return;
      }
      const header = document.querySelector<HTMLElement>('.app-header');
      const headerBottom = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
      const hidden = root.getBoundingClientRect().bottom < headerBottom + 4;
      setFloatTop(hidden ? Math.round(headerBottom + 8) : null);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, []);

  const currentIdx = Math.max(0, steps.findIndex((s) => s.id === step));
  const currentItem = steps[currentIdx] ?? steps[0];

  const selectStep = (target: WizardStepNumber) => {
    setOpen(false);
    onChangeStep(target);
  };

  const scrollToIndicator = () => {
    const root = rootRef.current;
    if (!root) return;
    const header = document.querySelector<HTMLElement>('.app-header');
    const headerHeight = header ? header.getBoundingClientRect().height : 0;
    const top = Math.max(0, root.getBoundingClientRect().top + window.scrollY - headerHeight - 8);
    window.scrollTo({ top, behavior: 'smooth' });
  };

  const cardWidth = Math.round(carouselWidth * 0.6);
  const pitch = cardWidth + 8;
  const base = (carouselWidth - cardWidth) / 2 - currentIdx * pitch;
  const shortLabel = currentItem.label.split('·').slice(1).join('·').trim() || currentItem.label;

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

      <div ref={carouselRef} className="mobile-step-carousel">
        <div
          className={`mobile-step-carousel-track ${carouselWidth > 0 ? 'ready' : ''}`}
          style={{
            transform: `translate3d(calc(${base}px + var(--step-drag, 0) * ${pitch}px), 0, 0)`,
          }}
        >
          {steps.map((s, i) => {
            const isCurrent = i === currentIdx;
            return (
              <button
                key={s.id}
                type="button"
                className={`mobile-step-hero ${isCurrent ? 'current' : i < currentIdx ? 'side before' : 'side after'} ${
                  isCurrent && open ? 'open' : ''
                }`}
                style={{ width: cardWidth > 0 ? cardWidth : undefined }}
                tabIndex={isCurrent || Math.abs(i - currentIdx) === 1 ? 0 : -1}
                aria-expanded={isCurrent ? open : undefined}
                aria-haspopup={isCurrent ? 'listbox' : undefined}
                aria-label={
                  isCurrent
                    ? undefined
                    : `${i < currentIdx ? '이전' : '다음'} 단계: ${s.label}`
                }
                onClick={() => (isCurrent ? setOpen((v) => !v) : selectStep(s.id))}
              >
                <span className="mobile-step-hero-meta">
                  <span>
                    {i + 1} / {steps.length} 단계
                  </span>
                  {isCurrent && (
                    <ChevronDown size={13} className={`mobile-step-chevron ${open ? 'rotated' : ''}`} />
                  )}
                </span>
                <span className="mobile-step-hero-title">{s.label}</span>
              </button>
            );
          })}
        </div>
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

      {floatTop !== null &&
        createPortal(
          <button
            type="button"
            className="mobile-step-float"
            style={{ top: floatTop }}
            onClick={scrollToIndicator}
            aria-label={`현재 ${currentItem.label}. 단계 표시로 이동`}
          >
            <span className="mobile-step-float-count">
              {currentIdx + 1}/{steps.length}
            </span>
            <span className="mobile-step-float-label">{shortLabel}</span>
            <ChevronUp size={13} />
          </button>,
          document.body,
        )}
    </div>
  );
};
