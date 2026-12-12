import { describe, expect, it } from 'vitest';
import {
  AUTO_SYNC_WINDOW_MS,
  LOTTO_DRAW_SCHEDULE,
  P720_DRAW_SCHEDULE,
  expectedLatestRound,
  roundAvailableMs,
  shouldAutoSync,
} from '../utils/drawFreshness';

const kst = (iso: string) => Date.parse(`${iso}+09:00`);

describe('expectedLatestRound', () => {
  it('로또: 알려진 회차와 맞는다 (1253회 = 2026-12-05)', () => {
    expect(expectedLatestRound(LOTTO_DRAW_SCHEDULE, kst('2002-12-07T20:59:00'))).toBe(0);
    expect(expectedLatestRound(LOTTO_DRAW_SCHEDULE, kst('2002-12-07T21:00:00'))).toBe(1);
    expect(expectedLatestRound(LOTTO_DRAW_SCHEDULE, kst('2026-12-05T20:59:00'))).toBe(1252);
    expect(expectedLatestRound(LOTTO_DRAW_SCHEDULE, kst('2026-12-05T21:00:00'))).toBe(1253);
    expect(expectedLatestRound(LOTTO_DRAW_SCHEDULE, kst('2026-12-12T20:59:00'))).toBe(1253);
    expect(expectedLatestRound(LOTTO_DRAW_SCHEDULE, kst('2026-12-12T21:00:00'))).toBe(1254);
  });

  it('연금복권: 알려진 회차와 맞는다 (345회 = 2026-12-10)', () => {
    expect(expectedLatestRound(P720_DRAW_SCHEDULE, kst('2020-05-07T19:19:00'))).toBe(0);
    expect(expectedLatestRound(P720_DRAW_SCHEDULE, kst('2020-05-07T19:20:00'))).toBe(1);
    expect(expectedLatestRound(P720_DRAW_SCHEDULE, kst('2026-12-10T19:19:00'))).toBe(344);
    expect(expectedLatestRound(P720_DRAW_SCHEDULE, kst('2026-12-10T19:20:00'))).toBe(345);
    expect(expectedLatestRound(P720_DRAW_SCHEDULE, kst('2026-12-17T19:20:00'))).toBe(346);
  });
});

describe('shouldAutoSync', () => {
  it('이미 최신이면 시도하지 않는다', () => {
    expect(shouldAutoSync(P720_DRAW_SCHEDULE, 345, kst('2026-12-11T12:00:00'))).toBe(false);
  });

  it('반영 시각 전에는 시도하지 않는다', () => {
    expect(shouldAutoSync(P720_DRAW_SCHEDULE, 344, kst('2026-12-10T19:10:00'))).toBe(false);
  });

  it('반영 시각이 지났는데 회차가 없으면 시도한다', () => {
    expect(shouldAutoSync(P720_DRAW_SCHEDULE, 344, kst('2026-12-10T19:30:00'))).toBe(true);
    expect(shouldAutoSync(LOTTO_DRAW_SCHEDULE, 1253, kst('2026-12-12T21:05:00'))).toBe(true);
  });

  it('72시간이 넘도록 없으면(일정 이동 등) 시도하지 않는다', () => {
    const t = roundAvailableMs(P720_DRAW_SCHEDULE, 345) + AUTO_SYNC_WINDOW_MS;
    expect(shouldAutoSync(P720_DRAW_SCHEDULE, 344, t)).toBe(true);
    expect(shouldAutoSync(P720_DRAW_SCHEDULE, 344, t + 1)).toBe(false);
  });

  it('이력이 비어 있으면(0회) 시도하지 않는다', () => {
    expect(shouldAutoSync(LOTTO_DRAW_SCHEDULE, 0, kst('2026-12-12T21:05:00'))).toBe(false);
  });
});
