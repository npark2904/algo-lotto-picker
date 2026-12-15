import { describe, expect, it } from 'vitest';
import { classifySwipe, decideSwipe, swipeOffset } from '../utils/stepSwipe';

describe('classifySwipe', () => {
  it('waits until the finger moves far enough', () => {
    expect(classifySwipe(5, 4)).toBe('pending');
  });
  it('treats mostly sideways movement as horizontal and the rest as vertical', () => {
    expect(classifySwipe(-30, 8)).toBe('horizontal');
    expect(classifySwipe(14, 12)).toBe('vertical');
    expect(classifySwipe(2, 40)).toBe('vertical');
  });
});

describe('swipeOffset', () => {
  it('follows the finger when a neighbouring step exists', () => {
    expect(swipeOffset(-80, true, true)).toBe(-80);
  });
  it('resists past the first and last step', () => {
    expect(swipeOffset(80, false, true)).toBe(20);
    expect(swipeOffset(-80, true, false)).toBe(-20);
  });
});

describe('decideSwipe', () => {
  const w = 375;
  it('goes to the next step after a long left swipe and the previous after a right swipe', () => {
    expect(decideSwipe(-120, w, 0.1, true, true)).toBe(1);
    expect(decideSwipe(120, w, 0.1, true, true)).toBe(-1);
  });
  it('snaps back after a short slow swipe', () => {
    expect(decideSwipe(-50, w, 0.1, true, true)).toBe(0);
  });
  it('accepts a quick flick in the same direction', () => {
    expect(decideSwipe(-40, w, -0.8, true, true)).toBe(1);
    expect(decideSwipe(-40, w, 0.8, true, true)).toBe(0);
  });
  it('never moves past the first or last step', () => {
    expect(decideSwipe(200, w, 1, false, true)).toBe(0);
    expect(decideSwipe(-200, w, -1, true, false)).toBe(0);
  });
});
