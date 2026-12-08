import type {
  FavoritePersonalPickSet,
  PersonalCondenserInput,
  PersonalPickFillType,
  PersonalPickGame,
} from '../types/lotto';

export const MAX_PERSONAL_GAMES_PER_SLIP = 5;
export const MAX_FAVORITE_PICK_SETS = 20;

const VALID_FILL_TYPES = new Set<PersonalPickFillType>(['manual', 'semi', 'auto']);

function normalizeNumberList(raw: unknown, maxLen?: number): number[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const item of raw) {
    const n = Number(item);
    if (Number.isInteger(n) && n >= 1 && n <= 45 && !seen.has(n)) {
      seen.add(n);
      out.push(n);
      if (maxLen !== undefined && out.length >= maxLen) break;
    }
  }
  return out.sort((a, b) => a - b);
}

function normalizeGamesArray(
  rawGames: unknown,
  prefix: string,
): PersonalPickGame[] {
  if (!Array.isArray(rawGames)) return [];
  const games: PersonalPickGame[] = [];

  for (let i = 0; i < rawGames.length && games.length < MAX_PERSONAL_GAMES_PER_SLIP; i += 1) {
    const item = rawGames[i];
    if (!item || typeof item !== 'object') continue;
    const g = item as Partial<PersonalPickGame>;
    const numbers = normalizeNumberList(g.numbers, 6);
    if (numbers.length !== 6) continue;

    const fillType: PersonalPickFillType = VALID_FILL_TYPES.has(g.fillType as PersonalPickFillType)
      ? (g.fillType as PersonalPickFillType)
      : 'manual';

    const numSet = new Set(numbers);
    const autoNumbers = Array.isArray(g.autoNumbers)
      ? normalizeNumberList(g.autoNumbers, 6).filter((n) => numSet.has(n))
      : undefined;

    games.push({
      id: typeof g.id === 'string' && g.id.trim() ? g.id : `${prefix}-${i + 1}`,
      numbers,
      fillType,
      ...(autoNumbers && autoNumbers.length > 0 ? { autoNumbers } : {}),
    });
  }

  return games;
}

function normalizeFavoriteSets(rawSets: unknown): FavoritePersonalPickSet[] {
  if (!Array.isArray(rawSets)) return [];
  const out: FavoritePersonalPickSet[] = [];
  for (let i = 0; i < rawSets.length && out.length < MAX_FAVORITE_PICK_SETS; i += 1) {
    const item = rawSets[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<FavoritePersonalPickSet>;
    const gamesA = normalizeGamesArray(obj.gamesA, 'fav-a');
    const gamesB = normalizeGamesArray(obj.gamesB, 'fav-b');
    if (gamesA.length === 0 && gamesB.length === 0) continue;
    const name =
      typeof obj.name === 'string' && obj.name.trim()
        ? obj.name.trim().slice(0, 40)
        : `자주 구매 #${out.length + 1}`;
    out.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id : `fav-${i + 1}`,
      name,
      gamesA,
      gamesB,
      createdAt:
        typeof obj.createdAt === 'string' && obj.createdAt.trim()
          ? obj.createdAt
          : new Date().toISOString(),
    });
  }
  return out;
}

export function extractUniqueNumbersFromGames(games: PersonalPickGame[]): number[] {
  const seen = new Set<number>();
  for (const g of games) {
    for (const n of g.numbers) {
      if (Number.isInteger(n) && n >= 1 && n <= 45) {
        seen.add(n);
      }
    }
  }
  return Array.from(seen).sort((a, b) => a - b);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(num)));
}

export const DEFAULT_PERSONAL_INPUT: PersonalCondenserInput = {
  enabled: true,
  groupA: [],
  groupB: [],
  gamesA: [],
  gamesB: [],
  favoriteSets: [],
  excluded: [],
  pickMinA: 1,
  pickMaxA: 2,
  pickMinB: 1,
  pickMaxB: 2,
  condensedLines: 3,
  hedgeLines: 2,
};

export function normalizePersonalInput(raw: unknown): PersonalCondenserInput {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_PERSONAL_INPUT,
      groupA: [],
      groupB: [],
      gamesA: [],
      gamesB: [],
      favoriteSets: [],
      excluded: [],
    };
  }

  const obj = raw as Partial<PersonalCondenserInput>;
  const excluded = normalizeNumberList(obj.excluded, 20);

  const rawGroupA = normalizeNumberList(obj.groupA);
  const rawGroupB = normalizeNumberList(obj.groupB);

  let gamesA: PersonalPickGame[] = [];
  if (Array.isArray(obj.gamesA)) {
    gamesA = normalizeGamesArray(obj.gamesA, 'pick-a');
  } else if (rawGroupA.length === 6) {
    gamesA = [
      {
        id: 'pick-a-1',
        numbers: rawGroupA,
        fillType: 'manual',
      },
    ];
  }

  let gamesB: PersonalPickGame[] = [];
  if (Array.isArray(obj.gamesB)) {
    gamesB = normalizeGamesArray(obj.gamesB, 'pick-b');
  } else if (rawGroupB.length === 6) {
    gamesB = [
      {
        id: 'pick-b-1',
        numbers: rawGroupB,
        fillType: 'manual',
      },
    ];
  }

  const groupA =
    gamesA.length > 0
      ? extractUniqueNumbersFromGames(gamesA)
      : Array.isArray(obj.gamesA)
        ? []
        : rawGroupA;

  const groupB =
    gamesB.length > 0
      ? extractUniqueNumbersFromGames(gamesB)
      : Array.isArray(obj.gamesB)
        ? []
        : rawGroupB;

  const pickMinA = clampInt(obj.pickMinA, 1, 4, 1);
  const pickMaxA = clampInt(obj.pickMaxA, pickMinA, 4, Math.max(pickMinA, 2));
  const pickMinB = clampInt(obj.pickMinB, 0, 4, 1);
  const pickMaxB = clampInt(obj.pickMaxB, pickMinB, 4, Math.max(pickMinB, 2));

  return {
    enabled: obj.enabled !== undefined ? Boolean(obj.enabled) : true,
    groupA,
    groupB,
    gamesA,
    gamesB,
    favoriteSets: normalizeFavoriteSets(obj.favoriteSets),
    excluded,
    pickMinA,
    pickMaxA,
    pickMinB,
    pickMaxB,
    condensedLines: clampInt(obj.condensedLines, 0, 10, 3),
    hedgeLines: clampInt(obj.hedgeLines, 0, 10, 2),
  };
}

export interface PersonalNumberFrequencies {
  freqA: Record<number, number>;
  freqB: Record<number, number>;
  totalGamesA: number;
  totalGamesB: number;
  uniqueA: number[];
  uniqueB: number[];
}

export function getPersonalNumberFrequencies(
  input: PersonalCondenserInput,
): PersonalNumberFrequencies {
  const excludedSet = new Set(input.excluded);
  const freqA: Record<number, number> = {};
  const freqB: Record<number, number> = {};

  const gamesA = Array.isArray(input.gamesA) ? input.gamesA : [];
  const gamesB = Array.isArray(input.gamesB) ? input.gamesB : [];

  let totalGamesA = 0;
  if (gamesA.length > 0) {
    totalGamesA = gamesA.length;
    for (const g of gamesA) {
      const seenInGame = new Set<number>();
      for (const n of g.numbers) {
        if (!excludedSet.has(n) && !seenInGame.has(n)) {
          seenInGame.add(n);
          freqA[n] = (freqA[n] ?? 0) + 1;
        }
      }
    }
  } else {
    const cleanA = input.groupA.filter((n) => !excludedSet.has(n));
    if (cleanA.length > 0) {
      totalGamesA = 1;
      for (const n of cleanA) {
        freqA[n] = 1;
      }
    }
  }

  let totalGamesB = 0;
  if (gamesB.length > 0) {
    totalGamesB = gamesB.length;
    for (const g of gamesB) {
      const seenInGame = new Set<number>();
      for (const n of g.numbers) {
        if (!excludedSet.has(n) && !seenInGame.has(n)) {
          seenInGame.add(n);
          freqB[n] = (freqB[n] ?? 0) + 1;
        }
      }
    }
  } else {
    const cleanB = input.groupB.filter((n) => !excludedSet.has(n));
    if (cleanB.length > 0) {
      totalGamesB = 1;
      for (const n of cleanB) {
        freqB[n] = 1;
      }
    }
  }

  const uniqueA = Object.keys(freqA)
    .map(Number)
    .sort((a, b) => a - b);
  const uniqueB = Object.keys(freqB)
    .map(Number)
    .sort((a, b) => a - b);

  return {
    freqA,
    freqB,
    totalGamesA,
    totalGamesB,
    uniqueA,
    uniqueB,
  };
}
