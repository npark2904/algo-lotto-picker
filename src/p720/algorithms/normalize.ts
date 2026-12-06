import { DIGIT_POSITIONS, GROUP_NUMBERS, type SlotScores } from '../types/p720';

export function normalizeSlotValues(
  raw: Record<number, number>,
  keys: readonly number[],
  floor = 5,
  ceil = 98,
): Record<number, number> {
  let min = Infinity;
  let max = -Infinity;
  for (const k of keys) {
    const val = Number.isFinite(raw[k]) ? raw[k] : 0;
    if (val < min) min = val;
    if (val > max) max = val;
  }

  const out: Record<number, number> = {};
  const span = max - min;
  if (span <= 1e-9) {
    for (const k of keys) {
      out[k] = 50;
    }
    return out;
  }

  for (const k of keys) {
    const val = Number.isFinite(raw[k]) ? raw[k] : min;
    const norm = ((val - min) / span) * (ceil - floor) + floor;
    out[k] = Number(norm.toFixed(6));
  }
  return out;
}

const DIGIT_KEYS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export function normalizeSlotScores(raw: SlotScores, floor = 5, ceil = 98): SlotScores {
  return {
    group: normalizeSlotValues(raw.group, GROUP_NUMBERS, floor, ceil),
    digits: DIGIT_POSITIONS.map((pos) =>
      normalizeSlotValues(raw.digits[pos], DIGIT_KEYS, floor, ceil),
    ) as SlotScores['digits'],
  };
}

export function createEmptySlotScores(fill = 50): SlotScores {
  const group: Record<number, number> = {};
  for (const g of GROUP_NUMBERS) group[g] = fill;
  const digits = DIGIT_POSITIONS.map(() => {
    const rec: Record<number, number> = {};
    for (let d = 0; d <= 9; d += 1) rec[d] = fill;
    return rec;
  }) as SlotScores['digits'];
  return { group, digits };
}
