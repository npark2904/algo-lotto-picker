import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readDevJson, writeDevJson } from './devJsonFile.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DRAWS_FILE = path.join(DATA_DIR, 'lotto_draws.json');
const USER_STATE_FILE = path.join(DATA_DIR, 'user_state.json');
const DEV_USER_STATES_FILE = path.join(DATA_DIR, 'dev_user_states.json');
const SYNC_COOLDOWN_MS = 30000;
let lastSyncAttemptMs = 0;

const DH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Referer: 'https://www.dhlottery.co.kr/lt645/result',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
};

function formatDateYmd(raw) {
  const s = String(raw ?? '').replace(/[^0-9]/g, '');
  if (s.length === 8) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return String(raw ?? '');
}

function normalizeDrawItem(item) {
  if (!item) return null;
  const round = Number(item.ltEpsd ?? item.drwNo);
  if (!Number.isFinite(round) || round <= 0) return null;

  const rawNums = [
    item.tm1WnNo ?? item.drwtNo1,
    item.tm2WnNo ?? item.drwtNo2,
    item.tm3WnNo ?? item.drwtNo3,
    item.tm4WnNo ?? item.drwtNo4,
    item.tm5WnNo ?? item.drwtNo5,
    item.tm6WnNo ?? item.drwtNo6,
  ].map(Number);

  if (rawNums.some((n) => !Number.isInteger(n) || n < 1 || n > 45)) {
    return null;
  }

  const unique = new Set(rawNums);
  if (unique.size !== 6) return null;

  const bonus = Number(item.bnsWnNo ?? item.bnusNo);
  if (!Number.isInteger(bonus) || bonus < 1 || bonus > 45) return null;

  return {
    round,
    date: formatDateYmd(item.ltRflYmd ?? item.drwNoDate),
    numbers: rawNums.sort((a, b) => a - b),
    bonus,
    firstPrizeAmount: Number(item.rnk1WnAmt ?? item.firstWinamnt ?? 0) || 0,
    firstPrizeWinners: Number(item.rnk1WnNope ?? item.firstPrzwnerCo ?? 0) || 0,
    secondPrizeAmount: Number(item.rnk2WnAmt ?? 0) || 0,
    thirdPrizeAmount: Number(item.rnk3WnAmt ?? 0) || 0,
    fourthPrizeAmount: Number(item.rnk4WnAmt ?? 50000) || 50000,
    fifthPrizeAmount: Number(item.rnk5WnAmt ?? 5000) || 5000,
  };
}

async function fetchJsonWithTimeout(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: DH_HEADERS, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchAllFromDhlottery() {
  const ts = Date.now();
  const url = `https://www.dhlottery.co.kr/lt645/selectPstLt645Info.do?srchLtEpsd=all&_=${ts}`;
  const payload = await fetchJsonWithTimeout(url, 25000);
  const list = payload?.data?.list;
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('동행복권 API 응답에 당첨 리스트(data.list)가 비어 있습니다.');
  }
  const normalized = list.map(normalizeDrawItem).filter(Boolean);
  if (normalized.length === 0) {
    throw new Error('동행복권 API 응답 파싱 결과가 유효하지 않습니다.');
  }
  const byRound = new Map();
  for (const draw of normalized) {
    byRound.set(draw.round, draw);
  }
  return Array.from(byRound.values()).sort((a, b) => a.round - b.round);
}

async function fetchSingleRoundFromDhlottery(round) {
  const ts = Date.now();
  const url = `https://www.dhlottery.co.kr/lt645/selectPstLt645Info.do?srchLtEpsd=${round}&_=${ts}`;
  const payload = await fetchJsonWithTimeout(url, 8000);
  const list = payload?.data?.list;
  if (!Array.isArray(list) || list.length === 0) {
    return null;
  }
  return normalizeDrawItem(list[0]);
}

function generateDeterministicSeedDraws(count = 160) {
  // Deterministic fallback seed only when network is completely blocked and local file is absent.
  let seed = 20261205;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const baseDate = new Date('2023-11-11T00:00:00Z');
  const draws = [];
  for (let i = 0; i < count; i += 1) {
    const round = 1093 + i;
    const pool = Array.from({ length: 45 }, (_, idx) => idx + 1);
    for (let j = pool.length - 1; j > 0; j -= 1) {
      const k = Math.floor(nextRand() * (j + 1));
      [pool[j], pool[k]] = [pool[k], pool[j]];
    }
    const numbers = pool.slice(0, 6).sort((a, b) => a - b);
    const bonus = pool[6];
    const d = new Date(baseDate.getTime() + i * 7 * 86400 * 1000);
    const date = d.toISOString().slice(0, 10);
    draws.push({
      round,
      date,
      numbers,
      bonus,
      firstPrizeAmount: 1800000000 + Math.floor(nextRand() * 1400000000),
      firstPrizeWinners: 8 + Math.floor(nextRand() * 14),
      secondPrizeAmount: 55000000,
      thirdPrizeAmount: 1450000,
      fourthPrizeAmount: 50000,
      fifthPrizeAmount: 5000,
    });
  }
  return draws;
}

async function ensureDataDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

export async function readDrawsCache() {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(DRAWS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.draws) && parsed.draws.length > 0) {
      const lastDraw = parsed.draws[parsed.draws.length - 1];
      if (lastDraw && lastDraw.secondPrizeAmount !== undefined) {
        return {
          draws: parsed.draws,
          source: parsed.source || 'dhlottery',
          lastSyncedAt: parsed.lastSyncedAt || null,
          latestRound: lastDraw.round,
        };
      }
    }
  } catch {
    // Cache file missing or invalid; proceed to sync or seed.
  }

  return await syncDraws();
}

export async function syncDraws(options = {}) {
  const bypassCooldown = Boolean(options?.bypassCooldown);
  if (!bypassCooldown) {
    const now = Date.now();
    if (lastSyncAttemptMs > 0 && now - lastSyncAttemptMs < SYNC_COOLDOWN_MS) {
      const remainSec = Math.max(1, Math.ceil((SYNC_COOLDOWN_MS - (now - lastSyncAttemptMs)) / 1000));
      const err = new Error(`동기화는 잠시 후(${remainSec}초 뒤) 다시 시도해 주세요.`);
      err.statusCode = 429;
      err.retryAfterSec = remainSec;
      throw err;
    }
    lastSyncAttemptMs = now;
  }
  await ensureDataDir();
  let existing = [];
  let existingSource = null;
  try {
    const raw = await fs.readFile(DRAWS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.draws)) {
      existing = parsed.draws;
      existingSource = parsed.source || null;
    }
  } catch {
    // ignore
  }

  try {
    const allDraws = await fetchAllFromDhlottery();
    const result = {
      source: 'dhlottery',
      lastSyncedAt: new Date().toISOString(),
      latestRound: allDraws[allDraws.length - 1].round,
      draws: allDraws,
    };
    await fs.writeFile(DRAWS_FILE, JSON.stringify(result), 'utf8');
    return result;
  } catch (allErr) {
    // If we already have real cached draws, try incremental fetching from latestRound + 1
    if (existing.length > 0 && existingSource === 'dhlottery') {
      const byRound = new Map(existing.map((d) => [d.round, d]));
      let nextRound = existing[existing.length - 1].round + 1;
      let added = 0;
      for (let step = 0; step < 30; step += 1) {
        try {
          const item = await fetchSingleRoundFromDhlottery(nextRound);
          if (!item) break;
          byRound.set(item.round, item);
          nextRound += 1;
          added += 1;
        } catch {
          break;
        }
      }
      const merged = Array.from(byRound.values()).sort((a, b) => a.round - b.round);
      const result = {
        source: 'dhlottery',
        lastSyncedAt: added > 0 ? new Date().toISOString() : null,
        latestRound: merged[merged.length - 1].round,
        draws: merged,
        warning: added > 0 ? undefined : `최신 회차 조회 실패 (${allErr.message}) — 로컬 캐시 사용 중`,
      };
      if (added > 0) {
        await fs.writeFile(DRAWS_FILE, JSON.stringify(result), 'utf8');
      }
      return result;
    }

    // No valid cache and network failed -> fallback deterministic seed
    const seedDraws = generateDeterministicSeedDraws(160);
    const fallback = {
      source: 'fallback-seed',
      lastSyncedAt: new Date().toISOString(),
      latestRound: seedDraws[seedDraws.length - 1].round,
      draws: seedDraws,
      warning: `동행복권 서버 접속 실패 (${allErr.message}) — 오프라인 테스트 시드 데이터 로드됨`,
    };
    await fs.writeFile(DRAWS_FILE, JSON.stringify(fallback), 'utf8');
    return fallback;
  }
}

const MAX_SLIPS = 20;
const MAX_GAMES_PER_SLIP = 5;
const MAX_FIXED_PER_SLIP = 5;
const MAX_EXCLUDED_PER_SLIP = 20;
const MAX_PERSONAL_GAMES_PER_SLIP = 5;
const VALID_FILL_TYPES = new Set(['manual', 'semi', 'auto']);

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(num)));
}

function normalizeNumberList(raw, maxLen) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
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

function normalizePersonalGamesArray(rawGames, prefix) {
  if (!Array.isArray(rawGames)) return [];
  const games = [];
  for (let i = 0; i < rawGames.length && games.length < MAX_PERSONAL_GAMES_PER_SLIP; i += 1) {
    const g = rawGames[i];
    if (!g || typeof g !== 'object') continue;
    const numbers = normalizeNumberList(g.numbers, 6);
    if (numbers.length !== 6) continue;
    const fillType = VALID_FILL_TYPES.has(g.fillType) ? g.fillType : 'manual';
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

function extractUniqueFromGames(games) {
  const seen = new Set();
  for (const g of games) {
    for (const n of g.numbers) {
      if (Number.isInteger(n) && n >= 1 && n <= 45) seen.add(n);
    }
  }
  return Array.from(seen).sort((a, b) => a - b);
}

export function normalizePersonalInput(raw) {
  const defaults = {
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
  if (!raw || typeof raw !== 'object') return defaults;

  const excluded = normalizeNumberList(raw.excluded, 20);
  const rawGroupA = normalizeNumberList(raw.groupA);
  const rawGroupB = normalizeNumberList(raw.groupB);

  let gamesA = [];
  if (Array.isArray(raw.gamesA)) {
    gamesA = normalizePersonalGamesArray(raw.gamesA, 'pick-a');
  } else if (rawGroupA.length === 6) {
    gamesA = [{ id: 'pick-a-1', numbers: rawGroupA, fillType: 'manual' }];
  }

  let gamesB = [];
  if (Array.isArray(raw.gamesB)) {
    gamesB = normalizePersonalGamesArray(raw.gamesB, 'pick-b');
  } else if (rawGroupB.length === 6) {
    gamesB = [{ id: 'pick-b-1', numbers: rawGroupB, fillType: 'manual' }];
  }

  const groupA =
    gamesA.length > 0
      ? extractUniqueFromGames(gamesA)
      : Array.isArray(raw.gamesA)
        ? []
        : rawGroupA;
  const groupB =
    gamesB.length > 0
      ? extractUniqueFromGames(gamesB)
      : Array.isArray(raw.gamesB)
        ? []
        : rawGroupB;

  const pickMinA = clampInt(raw.pickMinA, 1, 4, 1);
  const pickMaxA = clampInt(raw.pickMaxA, pickMinA, 4, Math.max(pickMinA, 2));
  const pickMinB = clampInt(raw.pickMinB, 0, 4, 1);
  const pickMaxB = clampInt(raw.pickMaxB, pickMinB, 4, Math.max(pickMinB, 2));

  const favoriteSets = [];
  if (Array.isArray(raw.favoriteSets)) {
    for (let i = 0; i < raw.favoriteSets.length && favoriteSets.length < 20; i += 1) {
      const item = raw.favoriteSets[i];
      if (!item || typeof item !== 'object') continue;
      const favA = normalizePersonalGamesArray(item.gamesA, 'fav-a');
      const favB = normalizePersonalGamesArray(item.gamesB, 'fav-b');
      if (favA.length === 0 && favB.length === 0) continue;
      const name =
        typeof item.name === 'string' && item.name.trim()
          ? item.name.trim().slice(0, 40)
          : `자주 구매 #${favoriteSets.length + 1}`;
      favoriteSets.push({
        id: typeof item.id === 'string' && item.id.trim() ? item.id : `fav-${i + 1}`,
        name,
        gamesA: favA,
        gamesB: favB,
        createdAt:
          typeof item.createdAt === 'string' && item.createdAt.trim()
            ? item.createdAt
            : new Date().toISOString(),
      });
    }
  }

  return {
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : true,
    groupA,
    groupB,
    gamesA,
    gamesB,
    favoriteSets,
    excluded,
    pickMinA,
    pickMaxA,
    pickMinB,
    pickMaxB,
    condensedLines: clampInt(raw.condensedLines, 0, 10, 3),
    hedgeLines: clampInt(raw.hedgeLines, 0, 10, 2),
  };
}

const SLIP_GROUP_KEYS = ['A', 'B', 'C', 'D', 'E'];
const VALID_GROUP_KEYS = new Set(SLIP_GROUP_KEYS);

function canonicalizeSlipRows(rawRows) {
  const valid = [];
  for (const item of rawRows) {
    if (typeof item === 'string' && VALID_GROUP_KEYS.has(item)) {
      valid.push(item);
      if (valid.length >= MAX_GAMES_PER_SLIP) break;
    }
  }
  if (valid.length === 0) return ['A'];
  const remap = new Map();
  const out = [];
  for (const key of valid) {
    let mapped = remap.get(key);
    if (!mapped) {
      mapped = SLIP_GROUP_KEYS[remap.size];
      remap.set(key, mapped);
    }
    out.push(mapped);
  }
  return out;
}

function buildRowsFromCounts(totalGames, sameGamesPerSet, duplicateSetCount) {
  const rows = [];
  let keyIdx = 0;
  for (let s = 0; s < duplicateSetCount; s += 1) {
    const key = SLIP_GROUP_KEYS[keyIdx++];
    for (let k = 0; k < sameGamesPerSet && rows.length < totalGames; k += 1) {
      rows.push(key);
    }
  }
  while (rows.length < totalGames && keyIdx < SLIP_GROUP_KEYS.length) {
    rows.push(SLIP_GROUP_KEYS[keyIdx++]);
  }
  return canonicalizeSlipRows(rows);
}

function getDefaultPurchasePlan() {
  return {
    slips: [
      {
        id: 'slip-1',
        rows: ['A', 'A', 'B', 'C', 'D'],
        presetId: 'current',
      },
    ],
  };
}

// Mirrors sanitizeNumberList in src/utils/purchasePlan.ts
function sanitizeSlipNumberList(raw, maxCount, forbidden) {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set();
  for (const item of raw) {
    const n = Math.floor(Number(item));
    if (!Number.isFinite(n) || n < 1 || n > 45) continue;
    if (forbidden && forbidden.has(n)) continue;
    seen.add(n);
    if (seen.size >= maxCount) break;
  }
  if (seen.size === 0) return undefined;
  return Array.from(seen).sort((a, b) => a - b);
}

// Mirrors recommendedPoolSize in src/utils/purchasePlan.ts
function recommendedPoolSize(distinctGames) {
  if (distinctGames <= 3) return 15;
  if (distinctGames <= 4) return 21;
  if (distinctGames <= 5) return 24;
  if (distinctGames <= 6) return 28;
  if (distinctGames <= 7) return 32;
  if (distinctGames <= 12) return 36;
  if (distinctGames <= 14) return 40;
  return 45;
}

function normalizeArrangement(raw, slips) {
  if (!raw || typeof raw !== 'object') return undefined;
  if (raw.mode !== 'spread' && raw.mode !== 'concentrated') return undefined;
  const distinctGames = slips.reduce((acc, slip) => acc + new Set(slip.rows).size, 0);
  return {
    mode: raw.mode,
    poolSize: clampInt(raw.poolSize, 15, 45, recommendedPoolSize(distinctGames)),
    ...(typeof raw.auto === 'boolean' ? { auto: raw.auto } : {}),
    // Phase 9B: only 1 or 2 are stored (0 / anything else = off)
    ...(typeof raw.crowdAvoid === 'number' || typeof raw.crowdAvoid === 'string'
      ? Number(raw.crowdAvoid) === 1 || Number(raw.crowdAvoid) === 2
        ? { crowdAvoid: Number(raw.crowdAvoid) }
        : {}
      : {}),
  };
}

export function normalizePurchasePlan(raw) {
  if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.slips) && raw.slips.length > 0) {
      const slips = raw.slips.slice(0, MAX_SLIPS).map((item, idx) => {
        const s = item && typeof item === 'object' ? item : {};
        let rows;
        if (Array.isArray(s.rows) && s.rows.length > 0) {
          rows = canonicalizeSlipRows(s.rows);
        } else {
          const totalGames = clampInt(s.totalGames, 1, MAX_GAMES_PER_SLIP, MAX_GAMES_PER_SLIP);
          if (s.sameGamesPerSet !== undefined || s.duplicateSetCount !== undefined) {
            const rawPerSet = clampInt(s.sameGamesPerSet, 1, totalGames, 1);
            const maxSets = rawPerSet >= 2 ? Math.floor(totalGames / rawPerSet) : 0;
            const rawSets = clampInt(
              s.duplicateSetCount,
              0,
              maxSets,
              rawPerSet >= 2 && maxSets >= 1 ? 1 : 0,
            );
            rows =
              rawPerSet >= 2 && rawSets >= 1
                ? buildRowsFromCounts(totalGames, rawPerSet, rawSets)
                : SLIP_GROUP_KEYS.slice(0, totalGames);
          } else if (s.sameNumberGames !== undefined) {
            const legacySame = clampInt(s.sameNumberGames, 0, totalGames, 0);
            rows =
              legacySame >= 2
                ? buildRowsFromCounts(totalGames, legacySame, 1)
                : SLIP_GROUP_KEYS.slice(0, totalGames);
          } else {
            rows = SLIP_GROUP_KEYS.slice(0, totalGames);
          }
        }

        const customWeights =
          s.customWeights && typeof s.customWeights === 'object' ? { ...s.customWeights } : undefined;
        const customEnabled =
          s.customEnabled && typeof s.customEnabled === 'object' ? { ...s.customEnabled } : undefined;
        const customParams =
          s.customParams && typeof s.customParams === 'object' ? { ...s.customParams } : undefined;
        const customFilterConfig =
          s.customFilterConfig && typeof s.customFilterConfig === 'object'
            ? { ...s.customFilterConfig }
            : undefined;
        const fixedNumbers = sanitizeSlipNumberList(s.fixedNumbers, MAX_FIXED_PER_SLIP);
        const excludedNumbers = sanitizeSlipNumberList(
          s.excludedNumbers,
          MAX_EXCLUDED_PER_SLIP,
          new Set(fixedNumbers ?? []),
        );

        return {
          id: typeof s.id === 'string' && s.id.trim() ? s.id : `slip-${idx + 1}`,
          rows,
          allowSameNumbersWithOtherSets: Boolean(s.allowSameNumbersWithOtherSets ?? false),
          presetId:
            typeof s.presetId === 'string' && s.presetId.trim() ? s.presetId : 'current',
          ...(customWeights ? { customWeights } : {}),
          ...(customEnabled ? { customEnabled } : {}),
          ...(customParams ? { customParams } : {}),
          ...(customFilterConfig ? { customFilterConfig } : {}),
          ...(fixedNumbers ? { fixedNumbers } : {}),
          ...(excludedNumbers ? { excludedNumbers } : {}),
        };
      });
      const arrangement = normalizeArrangement(raw.arrangement, slips);
      return arrangement ? { slips, arrangement } : { slips };
    }

    if (typeof raw.totalBudget === 'number' && Number.isFinite(raw.totalBudget)) {
      const totalGames = clampInt(
        Math.floor(raw.totalBudget / 1000),
        1,
        MAX_SLIPS * MAX_GAMES_PER_SLIP,
        MAX_GAMES_PER_SLIP,
      );
      const slipCount = Math.ceil(totalGames / MAX_GAMES_PER_SLIP);
      const sameGames = clampInt(raw.sameGamesPerSet, 1, MAX_GAMES_PER_SLIP, 1);
      const maxSets = Math.floor(totalGames / sameGames);
      const setCount = clampInt(raw.duplicateSetCount, 0, maxSets, 0);
      const legacyPresets = Array.isArray(raw.slipPresets) ? raw.slipPresets : [];

      const slips = [];
      for (let s = 0; s < slipCount; s += 1) {
        const cap = s < slipCount - 1 ? MAX_GAMES_PER_SLIP : totalGames - s * MAX_GAMES_PER_SLIP;
        const hasSet = s < setCount && sameGames >= 2 && cap >= sameGames;
        const presetRaw = legacyPresets[s];
        slips.push({
          id: `slip-${s + 1}`,
          rows: hasSet ? buildRowsFromCounts(cap, sameGames, 1) : SLIP_GROUP_KEYS.slice(0, cap),
          presetId:
            typeof presetRaw === 'string' && presetRaw.trim() ? presetRaw : 'current',
        });
      }
      return { slips };
    }
  }

  return getDefaultPurchasePlan();
}

export function getDefaultUserState() {
  return {
    savedTickets: [],
    manualPickHistory: [],
    customPresets: [],
    activePreset: 'balanced',
    weights: {
      meanReversion: 35,
      gapHazard: 25,
      emaMomentum: 15,
      markovSynergy: 15,
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 10,
    },
    personalInput: normalizePersonalInput(null),
    purchasePlan: getDefaultPurchasePlan(),
  };
}

export async function readUserState() {
  await ensureDataDir();
  const parsed = await readDevJson(USER_STATE_FILE, () => null);
  if (parsed === null) {
    const defaults = getDefaultUserState();
    await writeDevJson(USER_STATE_FILE, defaults);
    return defaults;
  }
  const defaults = getDefaultUserState();
  return {
    ...defaults,
    ...parsed,
    weights: { ...defaults.weights, ...(parsed?.weights || {}) },
    personalInput: normalizePersonalInput(parsed?.personalInput),
    purchasePlan: normalizePurchasePlan(parsed?.purchasePlan),
    savedTickets: Array.isArray(parsed?.savedTickets) ? parsed.savedTickets : [],
    manualPickHistory: Array.isArray(parsed?.manualPickHistory) ? parsed.manualPickHistory : [],
    customPresets: Array.isArray(parsed?.customPresets) ? parsed.customPresets : [],
  };
}

export async function writeUserState(nextState) {
  await ensureDataDir();
  const defaults = getDefaultUserState();
  const merged = {
    ...defaults,
    ...nextState,
    weights: { ...defaults.weights, ...(nextState?.weights || {}) },
    personalInput: normalizePersonalInput(nextState?.personalInput),
    purchasePlan: normalizePurchasePlan(nextState?.purchasePlan),
    savedTickets: Array.isArray(nextState?.savedTickets) ? nextState.savedTickets : [],
    manualPickHistory: Array.isArray(nextState?.manualPickHistory) ? nextState.manualPickHistory : [],
    customPresets: Array.isArray(nextState?.customPresets) ? nextState.customPresets : [],
  };
  await writeDevJson(USER_STATE_FILE, merged);
  return merged;
}

function normalizeUserStatePayload(raw) {
  const defaults = getDefaultUserState();
  const merged = {
    ...defaults,
    ...(raw && typeof raw === 'object' ? raw : {}),
    weights: { ...defaults.weights, ...(raw?.weights || {}) },
    personalInput: normalizePersonalInput(raw?.personalInput),
    purchasePlan: normalizePurchasePlan(raw?.purchasePlan),
    savedTickets: Array.isArray(raw?.savedTickets) ? raw.savedTickets : [],
    manualPickHistory: Array.isArray(raw?.manualPickHistory) ? raw.manualPickHistory : [],
    customPresets: Array.isArray(raw?.customPresets) ? raw.customPresets : [],
  };
  return merged;
}

async function loadDevUserStatesMap() {
  await ensureDataDir();
  const parsed = await readDevJson(DEV_USER_STATES_FILE, () => ({}));
  return parsed && typeof parsed === 'object' ? parsed : {};
}

export async function readAllDevUserStates() {
  const map = await loadDevUserStatesMap();
  const out = {};
  for (const [k, v] of Object.entries(map)) {
    out[k] = normalizeUserStatePayload(v);
  }
  return out;
}

export async function readUserStateForUser(userId) {
  const map = await loadDevUserStatesMap();
  const key = String(userId);
  return normalizeUserStatePayload(map[key] || null);
}

export async function writeUserStateForUser(userId, nextState) {
  const map = await loadDevUserStatesMap();
  const key = String(userId);
  const normalized = normalizeUserStatePayload(nextState);
  map[key] = normalized;
  await writeDevJson(DEV_USER_STATES_FILE, map);
  return normalized;
}

export async function deleteUserStateForUser(userId) {
  const map = await loadDevUserStatesMap();
  const key = String(userId);
  if (Object.prototype.hasOwnProperty.call(map, key)) {
    delete map[key];
    await writeDevJson(DEV_USER_STATES_FILE, map);
  }
}
