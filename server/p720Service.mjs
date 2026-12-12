import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readDevJson, writeDevJson } from './devJsonFile.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DRAWS_FILE = path.join(DATA_DIR, 'p720_draws.json');
const DEV_USER_STATES_FILE = path.join(DATA_DIR, 'dev_p720_user_states.json');
const SYNC_COOLDOWN_MS = 30000;
let lastSyncAttemptMs = 0;

const DH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Referer: 'https://www.dhlottery.co.kr/pt720/result',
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

function parseSixDigits(raw) {
  if (Array.isArray(raw) && raw.length === 6) {
    const nums = raw.map(Number);
    return nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 9) ? nums : null;
  }
  const str = String(raw ?? '').trim();
  if (!/^\d{1,6}$/.test(str)) return null;
  return str.padStart(6, '0').split('').map(Number);
}

function normalizeListDrawItem(item) {
  if (!item || typeof item !== 'object') return null;
  const round = Number(item.psltEpsd ?? item.round);
  if (!Number.isInteger(round) || round <= 0) return null;

  const group = Number(item.wnBndNo ?? item.group);
  if (!Number.isInteger(group) || group < 1 || group > 5) return null;

  const digits = parseSixDigits(item.wnRnkVl ?? item.digits);
  const bonusDigits = parseSixDigits(item.bnsRnkVl ?? item.bonusDigits);
  if (!digits || !bonusDigits) return null;

  return {
    round,
    date: formatDateYmd(item.psltRflYmd ?? item.date),
    group,
    digits,
    bonusDigits,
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
  const url = `https://www.dhlottery.co.kr/pt720/selectPstPt720WnList.do?_=${ts}`;
  const payload = await fetchJsonWithTimeout(url, 25000);
  const list = payload?.data?.result;
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('동행복권 연금복권 API 응답(data.result)이 비어 있습니다.');
  }
  const normalized = list.map(normalizeListDrawItem).filter(Boolean);
  if (normalized.length === 0) {
    throw new Error('동행복권 연금복권 API 응답 파싱 결과가 유효하지 않습니다.');
  }
  const byRound = new Map();
  for (const draw of normalized) {
    byRound.set(draw.round, draw);
  }
  return Array.from(byRound.values()).sort((a, b) => a.round - b.round);
}

async function fetchSingleRoundFromDhlottery(round) {
  const ts = Date.now();
  const url = `https://www.dhlottery.co.kr/pt720/selectPstPt720Info.do?srchPsltEpsd=${round}&_=${ts}`;
  const payload = await fetchJsonWithTimeout(url, 8000);
  const list = payload?.data?.result;
  if (!Array.isArray(list) || list.length === 0) {
    return null;
  }
  const rows = list.filter((x) => Number(x?.psltEpsd) === round);
  if (rows.length === 0) return null;

  const first = rows.find((x) => Number(x?.wnSqNo) === 1);
  const bonus = rows.find((x) => Number(x?.wnSqNo) === 21);
  if (!first || !bonus) return null;

  return normalizeListDrawItem({
    psltEpsd: round,
    psltRflYmd: first.psltRflYmd,
    wnBndNo: first.wnBndNo,
    wnRnkVl: first.wnRnkVl,
    bnsRnkVl: bonus.wnRnkVl,
  });
}

function generateDeterministicSeedDraws(count = 120) {
  let seed = 720202612;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const baseDate = new Date('2024-08-22T00:00:00Z');
  const draws = [];
  for (let i = 0; i < count; i += 1) {
    const round = 225 + i;
    const group = 1 + Math.floor(nextRand() * 5);
    const digits = Array.from({ length: 6 }, () => Math.floor(nextRand() * 10));
    const bonusDigits = Array.from({ length: 6 }, () => Math.floor(nextRand() * 10));
    const d = new Date(baseDate.getTime() + i * 7 * 86400 * 1000);
    draws.push({
      round,
      date: d.toISOString().slice(0, 10),
      group,
      digits,
      bonusDigits,
    });
  }
  return draws;
}

async function ensureDataDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

export async function readP720DrawsCache() {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(DRAWS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.draws) && parsed.draws.length > 0) {
      return {
        draws: parsed.draws,
        source: parsed.source || 'dhlottery',
        lastSyncedAt: parsed.lastSyncedAt || null,
        latestRound: parsed.draws[parsed.draws.length - 1].round,
      };
    }
  } catch {
    // Missing or invalid cache; fall through to sync
  }
  return await syncP720Draws({ bypassCooldown: true });
}

export async function syncP720Draws(options = {}) {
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

    const seedDraws = generateDeterministicSeedDraws(120);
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

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(num)));
}

function clampFloat(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

const VALID_FILL_TYPES = new Set(['manual', 'semi', 'auto']);

function normalizePickEntries(raw, prefix) {
  if (!Array.isArray(raw)) return [];
  const entries = [];
  for (let i = 0; i < raw.length && entries.length < 5; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const digits = parseSixDigits(item.digits);
    if (!digits) continue;
    const gRaw = item.group === null || item.group === undefined ? null : Number(item.group);
    const group = gRaw !== null && Number.isInteger(gRaw) && gRaw >= 1 && gRaw <= 5 ? gRaw : null;
    const fillType = VALID_FILL_TYPES.has(item.fillType) ? item.fillType : 'manual';
    const autoPositions = Array.isArray(item.autoPositions)
      ? Array.from(new Set(item.autoPositions.map(Number).filter((p) => Number.isInteger(p) && p >= 0 && p <= 5))).sort(
          (a, b) => a - b,
        )
      : undefined;
    entries.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `${prefix}-${i + 1}`,
      group,
      digits,
      fillType,
      ...(autoPositions && autoPositions.length > 0 ? { autoPositions } : {}),
    });
  }
  return entries;
}

function normalizeExcludedByPos(raw) {
  const out = Array.from({ length: 6 }, () => []);
  if (!Array.isArray(raw)) return out;
  for (let pos = 0; pos < 6; pos += 1) {
    const row = raw[pos];
    if (!Array.isArray(row)) continue;
    const seen = new Set();
    const vals = [];
    for (const item of row) {
      const d = Number(item);
      if (Number.isInteger(d) && d >= 0 && d <= 9 && !seen.has(d)) {
        seen.add(d);
        vals.push(d);
        if (vals.length >= 9) break;
      }
    }
    out[pos] = vals.sort((a, b) => a - b);
  }
  return out;
}

function normalizeFavoriteSets(raw) {
  const out = [];
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < raw.length && out.length < 20; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const gamesA = normalizePickEntries(item.gamesA, 'fav-a');
    const gamesB = normalizePickEntries(item.gamesB, 'fav-b');
    if (gamesA.length === 0 && gamesB.length === 0) continue;
    const name =
      typeof item.name === 'string' && item.name.trim()
        ? item.name.trim().slice(0, 40)
        : `자주 구매 #${out.length + 1}`;
    out.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id : `fav-${i + 1}`,
      name,
      gamesA,
      gamesB,
      createdAt:
        typeof item.createdAt === 'string' && item.createdAt.trim()
          ? item.createdAt
          : new Date().toISOString(),
    });
  }
  return out;
}

export function normalizeP720PersonalInput(raw) {
  const defaults = {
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
  if (!raw || typeof raw !== 'object') return defaults;

  const keepMinDigits = clampInt(raw.keepMinDigits, 1, 3, 1);
  const keepMaxDigits = clampInt(raw.keepMaxDigits, keepMinDigits, 4, Math.max(keepMinDigits, 2));
  const excludedGroups = Array.isArray(raw.excludedGroups)
    ? Array.from(new Set(raw.excludedGroups.map(Number).filter((g) => Number.isInteger(g) && g >= 1 && g <= 5)))
        .slice(0, 4)
        .sort((a, b) => a - b)
    : [];

  return {
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : true,
    gamesA: normalizePickEntries(raw.gamesA, 'p720-a'),
    gamesB: normalizePickEntries(raw.gamesB, 'p720-b'),
    favoriteSets: normalizeFavoriteSets(raw.favoriteSets),
    excludedByPos: normalizeExcludedByPos(raw.excludedByPos),
    excludedGroups,
    matchMode: raw.matchMode === 'anyPosition' ? 'anyPosition' : 'positional',
    maskBias:
      raw.maskBias === 'suffixWeighted' || raw.maskBias === 'luckAdaptive' ? raw.maskBias : 'uniform',
    keepMinDigits,
    keepMaxDigits,
    reversePenaltyStrength: clampFloat(raw.reversePenaltyStrength, 0, 1, 0.65),
  };
}

export function normalizeP720PurchasePlan(raw) {
  const fallback = {
    slots: [{ id: 'slot-1', mode: 'allGroupsSet', count: 1, presetId: 'current' }],
  };
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.slots) || raw.slots.length === 0) {
    return fallback;
  }

  const slots = [];
  for (let i = 0; i < raw.slots.length && slots.length < 12; i += 1) {
    const item = raw.slots[i];
    const s = item && typeof item === 'object' ? item : {};
    const mode = s.mode === 'singleTicket' ? 'singleTicket' : 'allGroupsSet';
    const count = clampInt(s.count, 1, 10, 1);
    const out = {
      id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `slot-${i + 1}`,
      mode,
      count,
      presetId: typeof s.presetId === 'string' && s.presetId.trim() ? s.presetId.trim() : 'current',
    };
    if (s.customWeights && typeof s.customWeights === 'object') out.customWeights = { ...s.customWeights };
    if (s.customEnabled && typeof s.customEnabled === 'object') out.customEnabled = { ...s.customEnabled };
    if (s.customParams && typeof s.customParams === 'object') out.customParams = { ...s.customParams };
    if (s.customFilterConfig && typeof s.customFilterConfig === 'object') {
      out.customFilterConfig = { ...s.customFilterConfig };
    }
    if (Array.isArray(s.fixedDigits)) {
      const fd = Array.from({ length: 6 }, (_, idx) => {
        const v = s.fixedDigits[idx];
        if (v === null || v === undefined || v === '') return null;
        const d = Number(v);
        return Number.isInteger(d) && d >= 0 && d <= 9 ? d : null;
      });
      if (fd.some((x) => x !== null)) out.fixedDigits = fd;
    }
    const fg = s.fixedGroup === null || s.fixedGroup === undefined ? null : Number(s.fixedGroup);
    if (fg !== null && Number.isInteger(fg) && fg >= 1 && fg <= 5) {
      out.fixedGroup = fg;
    }
    if (Array.isArray(s.excludedByPos)) {
      const eb = normalizeExcludedByPos(s.excludedByPos);
      if (eb.some((arr) => arr.length > 0)) out.excludedByPos = eb;
    }
    if (Array.isArray(s.excludedGroups)) {
      const eg = Array.from(new Set(s.excludedGroups.map(Number).filter((g) => Number.isInteger(g) && g >= 1 && g <= 5)))
        .slice(0, 4)
        .sort((a, b) => a - b);
      if (eg.length > 0) out.excludedGroups = eg;
    }
    slots.push(out);
  }
  return { slots };
}

export function getDefaultP720UserState() {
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
      metaAdaptive: 0,
      personalCondenser: 10,
    },
    personalInput: normalizeP720PersonalInput(null),
    purchasePlan: normalizeP720PurchasePlan(null),
  };
}

function normalizeUserStatePayload(raw) {
  const defaults = getDefaultP720UserState();
  return {
    ...defaults,
    ...(raw && typeof raw === 'object' ? raw : {}),
    weights: { ...defaults.weights, ...(raw?.weights || {}) },
    personalInput: normalizeP720PersonalInput(raw?.personalInput),
    purchasePlan: normalizeP720PurchasePlan(raw?.purchasePlan),
    savedTickets: Array.isArray(raw?.savedTickets) ? raw.savedTickets : [],
    manualPickHistory: Array.isArray(raw?.manualPickHistory) ? raw.manualPickHistory : [],
    customPresets: Array.isArray(raw?.customPresets) ? raw.customPresets : [],
  };
}

async function loadDevUserStatesMap() {
  await ensureDataDir();
  const parsed = await readDevJson(DEV_USER_STATES_FILE, () => ({}));
  return parsed && typeof parsed === 'object' ? parsed : {};
}

export async function readAllDevP720UserStates() {
  const map = await loadDevUserStatesMap();
  const out = {};
  for (const [k, v] of Object.entries(map)) {
    out[k] = normalizeUserStatePayload(v);
  }
  return out;
}

export async function readP720UserStateForUser(userId) {
  const map = await loadDevUserStatesMap();
  const key = String(userId);
  return normalizeUserStatePayload(map[key] || null);
}

export async function writeP720UserStateForUser(userId, nextState) {
  const map = await loadDevUserStatesMap();
  const key = String(userId);
  const normalized = normalizeUserStatePayload(nextState);
  map[key] = normalized;
  await writeDevJson(DEV_USER_STATES_FILE, map);
  return normalized;
}

export async function deleteP720UserStateForUser(userId) {
  const map = await loadDevUserStatesMap();
  const key = String(userId);
  if (Object.prototype.hasOwnProperty.call(map, key)) {
    delete map[key];
    await writeDevJson(DEV_USER_STATES_FILE, map);
  }
}
