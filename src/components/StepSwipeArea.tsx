import React, { useLayoutEffect, useRef } from 'react';
import {
  SWIPE_EDGE_GUTTER,
  classifySwipe,
  decideSwipe,
  swipeOffset,
  type SwipeAxis,
} from '../utils/stepSwipe';

/** How far the content has been dragged, as a share of its width (-1..1). Read by MobileStepNavigator. */
export const STEP_DRAG_VAR = '--step-drag';
const DRAGGING_ATTR = 'data-step-dragging';
const SLIDE_MS = 200;

function setStepDrag(fraction: number, dragging: boolean) {
  const root = document.documentElement;
  root.style.setProperty(STEP_DRAG_VAR, String(fraction));
  if (dragging) root.setAttribute(DRAGGING_ATTR, '');
  else root.removeAttribute(DRAGGING_ATTR);
}

/** Touches on these keep their own gesture (sliders, text, dialogs, sideways-scrolling tables). */
function blocksSwipe(target: EventTarget | null, boundary: HTMLElement): boolean {
  let el: Element | null = target instanceof Element ? target : null;
  if (!el) return true;
  if (
    el.closest(
      'input[type="range"], textarea, select, [contenteditable="true"], [data-no-swipe], [role="dialog"], [aria-modal="true"], .strategy-modal-backdrop',
    )
  ) {
    return true;
  }
  while (el && el !== boundary) {
    const cs = window.getComputedStyle(el);
    if (cs.position === 'fixed') return true;
    if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

/** Scroll up (never down) so the step indicator, or the top of the step, is in view. */
function revealStepTop(area: HTMLElement) {
  const nav = document.querySelector<HTMLElement>('.mobile-step-nav');
  const anchor = nav && nav.offsetParent !== null ? nav : area;
  const header = document.querySelector<HTMLElement>('.app-header');
  const headerHeight = header ? header.getBoundingClientRect().height : 0;
  const target = Math.max(0, anchor.getBoundingClientRect().top + window.scrollY - headerHeight - 8);
  if (window.scrollY > target) window.scrollTo(0, target);
}

interface Gesture {
  id: number;
  x: number;
  y: number;
  axis: SwipeAxis;
  offset: number;
  lastX: number;
  lastT: number;
  velocity: number;
}

interface StepSwipeAreaProps<S extends number> {
  step: S;
  steps: readonly S[];
  onChangeStep: (step: S) => void;
  children: React.ReactNode;
}

/** Wizard body that moves to the previous/next step when swiped sideways (touch and pen only). */
export function StepSwipeArea<S extends number>({ step, steps, onChangeStep, children }: StepSwipeAreaProps<S>) {
  const contentRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const busyRef = useRef(false);
  const prevStepRef = useRef(step);

  const idx = steps.indexOf(step);
  const canPrev = idx > 0;
  const canNext = idx >= 0 && idx < steps.length - 1;

  useLayoutEffect(() => {
    const el = contentRef.current;
    const prevIdx = steps.indexOf(prevStepRef.current);
    prevStepRef.current = step;
    if (!el || prevIdx === idx) return undefined;
    setStepDrag(0, false);
    revealStepTop(el);
    const dir = idx > prevIdx ? 1 : -1;
    el.style.transition = 'none';
    el.style.transform = `translate3d(${dir * el.clientWidth}px, 0, 0)`;
    void el.offsetWidth;
    el.style.transition = `transform ${SLIDE_MS}ms ease-out`;
    el.style.transform = '';
    busyRef.current = true;
    const timer = window.setTimeout(() => {
      el.style.transition = '';
      busyRef.current = false;
    }, SLIDE_MS);
    return () => {
      window.clearTimeout(timer);
      busyRef.current = false;
    };
  }, [step, idx, steps]);

  const settle = (el: HTMLElement) => {
    el.style.transition = `transform ${SLIDE_MS}ms ease-out`;
    el.style.transform = '';
    setStepDrag(0, false);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = contentRef.current;
    if (!el || e.pointerType === 'mouse' || !e.isPrimary || busyRef.current) return;
    if (e.clientX < SWIPE_EDGE_GUTTER || e.clientX > window.innerWidth - SWIPE_EDGE_GUTTER) return;
    if (blocksSwipe(e.target, el)) return;
    gestureRef.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      axis: 'pending',
      offset: 0,
      lastX: e.clientX,
      lastT: e.timeStamp,
      velocity: 0,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    const el = contentRef.current;
    if (!g || !el || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x;
    if (g.axis === 'pending') {
      g.axis = classifySwipe(dx, e.clientY - g.y);
      if (g.axis === 'vertical') {
        gestureRef.current = null;
        return;
      }
      if (g.axis === 'pending') return;
    }
    const dt = e.timeStamp - g.lastT;
    if (dt > 0) g.velocity = 0.8 * ((e.clientX - g.lastX) / dt) + 0.2 * g.velocity;
    g.lastX = e.clientX;
    g.lastT = e.timeStamp;
    g.offset = swipeOffset(dx, canPrev, canNext);
    el.style.transition = 'none';
    el.style.transform = `translate3d(${g.offset}px, 0, 0)`;
    setStepDrag(el.clientWidth > 0 ? g.offset / el.clientWidth : 0, true);
  };

  const finish = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const g = gestureRef.current;
    const el = contentRef.current;
    if (!g || e.pointerId !== g.id) return;
    gestureRef.current = null;
    if (!el || g.axis !== 'horizontal') return;
    const width = el.clientWidth;
    const velocity = e.timeStamp - g.lastT > 80 ? 0 : g.velocity;
    const dir = cancelled ? 0 : decideSwipe(g.offset, width, velocity, canPrev, canNext);
    if (dir === 0) {
      settle(el);
      return;
    }
    busyRef.current = true;
    el.style.transition = `transform ${SLIDE_MS}ms ease-in`;
    el.style.transform = `translate3d(${-dir * width}px, 0, 0)`;
    setStepDrag(-dir, false);
    const from = step;
    const target = steps[idx + dir];
    window.setTimeout(() => {
      onChangeStep(target);
      // If the parent kept the step (nothing to slide in), bring the content back.
      window.setTimeout(() => {
        if (prevStepRef.current === from) {
          busyRef.current = false;
          settle(el);
        }
      }, 60);
    }, SLIDE_MS);
  };

  return (
    <div className="step-swipe-viewport">
      <div
        ref={contentRef}
        className="step-swipe-content"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finish(e, false)}
        onPointerCancel={(e) => finish(e, true)}
      >
        {children}
      </div>
    </div>
  );
}
