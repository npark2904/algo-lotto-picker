/**
 * 추첨 일정으로 "지금쯤 서버에 올라와 있어야 할 최신 회차"를 계산한다.
 * 매주 같은 요일·시각에 추첨하므로 첫 회차의 반영 시각에서 7일씩 더해 센다.
 * 한국 시간(UTC+9)은 서머타임이 없어 고정 오프셋으로 계산한다.
 */

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 이 시간이 지나도록 새 회차가 없으면 일정 이동(명절 등)으로 보고 자동 갱신을 시도하지 않는다. */
export const AUTO_SYNC_WINDOW_MS = 72 * 60 * 60 * 1000;

export interface DrawSchedule {
  /** 1회차 결과가 동행복권에 반영된다고 보는 시각(epoch ms). 이후 7일마다 다음 회차. */
  firstAvailableMs: number;
}

function kstMs(y: number, month1: number, d: number, h: number, min: number): number {
  return Date.UTC(y, month1 - 1, d, h, min) - KST_OFFSET_MS;
}

/** 로또 6/45: 1회 2002-12-07(토), 추첨 20:35 → 반영 21:00 */
export const LOTTO_DRAW_SCHEDULE: DrawSchedule = { firstAvailableMs: kstMs(2002, 12, 7, 21, 0) };

/** 연금복권 720+: 1회 2020-05-07(목), 추첨 19:05 → 반영 19:20 */
export const P720_DRAW_SCHEDULE: DrawSchedule = { firstAvailableMs: kstMs(2020, 5, 7, 19, 20) };

/** nowMs 시점에 결과가 반영되어 있어야 할 가장 큰 회차. 첫 회차 이전이면 0. */
export function expectedLatestRound(schedule: DrawSchedule, nowMs: number): number {
  if (nowMs < schedule.firstAvailableMs) return 0;
  return Math.floor((nowMs - schedule.firstAvailableMs) / WEEK_MS) + 1;
}

/** 해당 회차 결과가 반영되어야 하는 시각(epoch ms). */
export function roundAvailableMs(schedule: DrawSchedule, round: number): number {
  return schedule.firstAvailableMs + (round - 1) * WEEK_MS;
}

/**
 * 자동 갱신을 시도할지 판단한다.
 * 가진 최신 회차가 기대 회차보다 낮고, 기대 회차의 반영 시각이 지난 지 72시간 이내일 때만 true.
 */
export function shouldAutoSync(schedule: DrawSchedule, latestRound: number, nowMs: number): boolean {
  if (latestRound <= 0) return false;
  const expected = expectedLatestRound(schedule, nowMs);
  if (expected <= 0 || latestRound >= expected) return false;
  return nowMs - roundAvailableMs(schedule, expected) <= AUTO_SYNC_WINDOW_MS;
}
