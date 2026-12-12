import {
  DIGIT_POSITIONS,
  type DigitPos,
  type FavoritePensionPickSet,
  type MaskBiasMode,
  type PensionPersonalInput,
  type PersonalMatchMode,
  type PersonalPickEntry,
  type PersonalPickFillType,
  type SixDigits,
} from '../types/p720';
import { createSecureHybridRng } from '../../utils/secureRng';

export const MAX_PERSONAL_GAMES = 5;
export const MAX_FAVORITE_PICK_SETS = 20;

const VALID_FILL_TYPES = new Set<PersonalPickFillType>(['manual', 'semi', 'auto']);

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function clampFloat(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeExcludedByPos(raw: unknown): number[][] {
  const out: number[][] = Array.from({ length: 6 }, () => []);
  if (!Array.isArray(raw)) return out;

  for (let pos = 0; pos < 6; pos += 1) {
    const row = raw[pos];
    if (!Array.isArray(row)) continue;
    const seen = new Set<number>();
    const vals: number[] = [];
    for (const item of row) {
      const d = Number(item);
      if (Number.isInteger(d) && d >= 0 && d <= 9 && !seen.has(d)) {
        seen.add(d);
        vals.push(d);
        if (vals.length >= 9) break; // at least 1 digit must remain per slot
      }
    }
    out[pos] = vals.sort((a, b) => a - b);
  }
  return out;
}

function normalizeExcludedGroups(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const item of raw) {
    const g = Number(item);
    if (Number.isInteger(g) && g >= 1 && g <= 5 && !seen.has(g)) {
      seen.add(g);
      out.push(g);
      if (out.length >= 4) break;
    }
  }
  return out.sort((a, b) => a - b);
}

export function normalizeSixDigits(raw: unknown): SixDigits | null {
  if (!Array.isArray(raw) || raw.length !== 6) return null;
  const nums = raw.map(Number);
  if (nums.some((d) => !Number.isInteger(d) || d < 0 || d > 9)) {
    return null;
  }
  return nums as SixDigits;
}

function normalizePickEntries(raw: unknown, prefix: string): PersonalPickEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: PersonalPickEntry[] = [];
  for (let i = 0; i < raw.length && entries.length < MAX_PERSONAL_GAMES; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const digits = normalizeSixDigits(rec.digits);
    if (!digits) continue;
    const groupRaw = rec.group === null || rec.group === undefined ? null : Number(rec.group);
    const group =
      groupRaw !== null && Number.isInteger(groupRaw) && groupRaw >= 1 && groupRaw <= 5
        ? groupRaw
        : null;
    const fillType: PersonalPickFillType =
      typeof rec.fillType === 'string' && VALID_FILL_TYPES.has(rec.fillType as PersonalPickFillType)
        ? (rec.fillType as PersonalPickFillType)
        : 'manual';
    const autoPositions = Array.isArray(rec.autoPositions)
      ? Array.from(
          new Set(
            rec.autoPositions
              .map(Number)
              .filter((p): p is DigitPos => Number.isInteger(p) && p >= 0 && p <= 5),
          ),
        ).sort((a, b) => a - b)
      : undefined;

    entries.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `${prefix}-${i + 1}`,
      group,
      digits,
      fillType,
      ...(autoPositions && autoPositions.length > 0 ? { autoPositions } : {}),
    });
  }
  return entries;
}

function normalizeFavoriteSets(raw: unknown): FavoritePensionPickSet[] {
  if (!Array.isArray(raw)) return [];
  const out: FavoritePensionPickSet[] = [];
  for (let i = 0; i < raw.length && out.length < MAX_FAVORITE_PICK_SETS; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const gamesA = normalizePickEntries(rec.gamesA, 'fav-a');
    const gamesB = normalizePickEntries(rec.gamesB, 'fav-b');
    if (gamesA.length === 0 && gamesB.length === 0) continue;
    const name =
      typeof rec.name === 'string' && rec.name.trim()
        ? rec.name.trim().slice(0, 40)
        : `자주 구매 #${out.length + 1}`;
    out.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id : `fav-${i + 1}`,
      name,
      gamesA,
      gamesB,
      createdAt:
        typeof rec.createdAt === 'string' && rec.createdAt.trim()
          ? rec.createdAt
          : new Date().toISOString(),
    });
  }
  return out;
}

export const DEFAULT_PERSONAL_INPUT: PensionPersonalInput = {
  enabled: true,
  gamesA: [],
  gamesB: [],
  favoriteSets: [],
  excludedByPos: [[], [], [], [], [], []],
  excludedGroups: [],
  matchMode: 'positional',
  maskBias: 'uniform',
  keepMinDigits: 1,
  keepMaxDigits: 2,
  reversePenaltyStrength: 0.65,
};

export function normalizePersonalInput(
  raw: Partial<PensionPersonalInput> | null | undefined,
): PensionPersonalInput {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_PERSONAL_INPUT,
      excludedByPos: [[], [], [], [], [], []],
      excludedGroups: [],
      gamesA: [],
      gamesB: [],
      favoriteSets: [],
    };
  }

  const keepMinDigits = clampInt(raw.keepMinDigits, 1, 3, 1);
  const keepMaxDigits = clampInt(raw.keepMaxDigits, keepMinDigits, 4, Math.max(keepMinDigits, 2));
  const matchMode: PersonalMatchMode =
    raw.matchMode === 'anyPosition' ? 'anyPosition' : 'positional';
  const maskBias: MaskBiasMode =
    raw.maskBias === 'suffixWeighted' || raw.maskBias === 'luckAdaptive'
      ? raw.maskBias
      : 'uniform';

  return {
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : true,
    gamesA: normalizePickEntries(raw.gamesA, 'p720-a'),
    gamesB: normalizePickEntries(raw.gamesB, 'p720-b'),
    favoriteSets: normalizeFavoriteSets(raw.favoriteSets),
    excludedByPos: normalizeExcludedByPos(raw.excludedByPos),
    excludedGroups: normalizeExcludedGroups(raw.excludedGroups),
    matchMode,
    maskBias,
    keepMinDigits,
    keepMaxDigits,
    reversePenaltyStrength: clampFloat(raw.reversePenaltyStrength, 0, 1, 0.65),
  };
}

export interface PersonalDigitFrequencies {
  freqA: [
    Record<number, number>,
    Record<number, number>,
    Record<number, number>,
    Record<number, number>,
    Record<number, number>,
    Record<number, number>,
  ];
  freqB: [
    Record<number, number>,
    Record<number, number>,
    Record<number, number>,
    Record<number, number>,
    Record<number, number>,
    Record<number, number>,
  ];
  groupFreqA: Record<number, number>;
  groupFreqB: Record<number, number>;
  anyDigitFreqA: Record<number, number>;
  anyDigitFreqB: Record<number, number>;
  totalGamesA: number;
  totalGamesB: number;
  hasAnyPicks: boolean;
}

export function getPersonalDigitFrequencies(
  input: PensionPersonalInput,
): PersonalDigitFrequencies {
  const makeEmpty = () =>
    [0, 1, 2, 3, 4, 5].map(() => ({})) as [
      Record<number, number>,
      Record<number, number>,
      Record<number, number>,
      Record<number, number>,
      Record<number, number>,
      Record<number, number>,
    ];

  const freqA = makeEmpty();
  const freqB = makeEmpty();
  const groupFreqA: Record<number, number> = {};
  const groupFreqB: Record<number, number> = {};
  const anyDigitFreqA: Record<number, number> = {};
  const anyDigitFreqB: Record<number, number> = {};

  for (const g of input.gamesA) {
    if (g.group !== null && g.group >= 1 && g.group <= 5) {
      groupFreqA[g.group] = (groupFreqA[g.group] ?? 0) + 1;
    }
    for (const pos of DIGIT_POSITIONS) {
      const d = g.digits[pos];
      freqA[pos][d] = (freqA[pos][d] ?? 0) + 1;
      anyDigitFreqA[d] = (anyDigitFreqA[d] ?? 0) + 1;
    }
  }

  for (const g of input.gamesB) {
    if (g.group !== null && g.group >= 1 && g.group <= 5) {
      groupFreqB[g.group] = (groupFreqB[g.group] ?? 0) + 1;
    }
    for (const pos of DIGIT_POSITIONS) {
      const d = g.digits[pos];
      freqB[pos][d] = (freqB[pos][d] ?? 0) + 1;
      anyDigitFreqB[d] = (anyDigitFreqB[d] ?? 0) + 1;
    }
  }

  return {
    freqA,
    freqB,
    groupFreqA,
    groupFreqB,
    anyDigitFreqA,
    anyDigitFreqB,
    totalGamesA: input.gamesA.length,
    totalGamesB: input.gamesB.length,
    hasAnyPicks: input.gamesA.length > 0 || input.gamesB.length > 0,
  };
}

export function pickSecureRandomPensionEntry(
  excludedGroups: number[] = [],
  excludedByPos: number[][] = [],
  nistHex?: string | null,
): { group: number; digits: SixDigits } {
  const rng = createSecureHybridRng(nistHex);
  const exGroupSet = new Set(excludedGroups);
  const groupPool = [1, 2, 3, 4, 5].filter((g) => !exGroupSet.has(g));
  const safeGroups = groupPool.length > 0 ? groupPool : [1, 2, 3, 4, 5];
  const group = safeGroups[Math.floor(rng() * safeGroups.length)];

  const digits = DIGIT_POSITIONS.map((pos) => {
    const exSet = new Set(excludedByPos[pos] ?? []);
    const pool = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => !exSet.has(d));
    const safePool = pool.length > 0 ? pool : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    return safePool[Math.floor(rng() * safePool.length)];
  }) as SixDigits;

  return { group, digits };
}
