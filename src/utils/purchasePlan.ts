import type {
  AlgorithmParams,
  ArrangementConfig,
  CombinationFilterConfig,
  GeneratedTicket,
  PredictorEnabledMap,
  PredictorId,
  PredictorWeights,
  PurchasePlan,
  SlipGroupKey,
  SlipPlan,
} from '../types/lotto';
import { DEFAULT_PARAMS } from './defaults';

export const MAX_SLIPS = 20;
export const MAX_GAMES_PER_SLIP = 5;
export const MAX_FIXED_PER_SLIP = 5;
export const MAX_EXCLUDED_PER_SLIP = 20;
export const MIN_POOL_SIZE = 15;
export const MAX_POOL_SIZE = 45;
export const SLIP_GROUP_KEYS: readonly SlipGroupKey[] = ['A', 'B', 'C', 'D', 'E'] as const;
export const ROW_LETTERS = SLIP_GROUP_KEYS;

const VALID_GROUP_KEYS = new Set<SlipGroupKey>(SLIP_GROUP_KEYS);

export const DEFAULT_PURCHASE_PLAN: PurchasePlan = {
  slips: [
    {
      id: 'slip-1',
      rows: ['A', 'A', 'B', 'C', 'D'],
      allowSameNumbersWithOtherSets: false,
      presetId: 'current',
    },
  ],
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(num)));
}

export function canonicalizeSlipRows(rawRows: unknown[]): SlipGroupKey[] {
  const valid: SlipGroupKey[] = [];
  for (const item of rawRows) {
    if (typeof item === 'string' && VALID_GROUP_KEYS.has(item as SlipGroupKey)) {
      valid.push(item as SlipGroupKey);
      if (valid.length >= MAX_GAMES_PER_SLIP) break;
    }
  }
  if (valid.length === 0) return ['A'];

  const remap = new Map<SlipGroupKey, SlipGroupKey>();
  const out: SlipGroupKey[] = [];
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

export interface SlipGroupStat {
  key: SlipGroupKey;
  count: number;
  firstIdx: number;
}

export function getSlipGroupStats(rows: SlipGroupKey[]): SlipGroupStat[] {
  const map = new Map<SlipGroupKey, SlipGroupStat>();
  rows.forEach((key, idx) => {
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(key, { key, count: 1, firstIdx: idx });
    }
  });
  return Array.from(map.values());
}

export function getNextGroupKey(rows: SlipGroupKey[]): SlipGroupKey | null {
  const usedCount = getSlipGroupStats(rows).length;
  return usedCount < SLIP_GROUP_KEYS.length ? SLIP_GROUP_KEYS[usedCount] : null;
}

export function formatSlipGroupsSummary(rows: SlipGroupKey[]): string {
  const stats = getSlipGroupStats(rows);
  return stats.map((s) => (s.count > 1 ? `${s.key}×${s.count}` : s.key)).join(' · ');
}

interface LegacySlipShape {
  id?: string;
  rows?: unknown[];
  allowSameNumbersWithOtherSets?: unknown;
  totalGames?: number;
  sameGamesPerSet?: number;
  duplicateSetCount?: number;
  algorithmGames?: number;
  sameNumberGames?: number;
  presetId?: string;
  customWeights?: Partial<PredictorWeights>;
  customEnabled?: Partial<PredictorEnabledMap>;
  customParams?: Partial<AlgorithmParams>;
  customFilterConfig?: Partial<CombinationFilterConfig>;
  fixedNumbers?: unknown[];
  excludedNumbers?: unknown[];
}

function sanitizeNumberList(raw: unknown, maxCount: number, forbidden?: Set<number>): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<number>();
  for (const item of raw) {
    const n = Math.floor(Number(item));
    if (!Number.isFinite(n) || n < 1 || n > 45) continue;
    if (forbidden?.has(n)) continue;
    seen.add(n);
    if (seen.size >= maxCount) break;
  }
  if (seen.size === 0) return undefined;
  return Array.from(seen).sort((a, b) => a - b);
}

const PREDICTOR_IDS: readonly PredictorId[] = [
  'meanReversion',
  'gapHazard',
  'emaMomentum',
  'markovSynergy',
  'hurstSpectral',
  'windowRule',
  'analogSegment',
  'separatedChain',
  'personalCondenser',
] as const;

function sanitizeWeights(raw: unknown): PredictorWeights | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out = {} as PredictorWeights;
  let hasAny = false;
  for (const id of PREDICTOR_IDS) {
    const val = Number(obj[id]);
    if (Number.isFinite(val)) hasAny = true;
    out[id] = Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0;
  }
  return hasAny ? out : undefined;
}

function sanitizeEnabled(raw: unknown): PredictorEnabledMap | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out = {} as PredictorEnabledMap;
  let hasAny = false;
  for (const id of PREDICTOR_IDS) {
    if (typeof obj[id] === 'boolean') hasAny = true;
    out[id] = Boolean(obj[id]);
  }
  return hasAny ? out : undefined;
}

function buildRowsFromCounts(
  totalGames: number,
  sameGamesPerSet: number,
  duplicateSetCount: number,
): SlipGroupKey[] {
  const rows: SlipGroupKey[] = [];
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

export function createSlipPlan(index: number, overrides: LegacySlipShape = {}): SlipPlan {
  const presetId =
    typeof overrides.presetId === 'string' && overrides.presetId.trim()
      ? overrides.presetId
      : 'current';
  const id =
    typeof overrides.id === 'string' && overrides.id.trim()
      ? overrides.id
      : `slip-${Date.now()}-${index}`;

  let rows: SlipGroupKey[];
  if (Array.isArray(overrides.rows) && overrides.rows.length > 0) {
    rows = canonicalizeSlipRows(overrides.rows);
  } else {
    const totalGames = clampInt(overrides.totalGames, 1, MAX_GAMES_PER_SLIP, MAX_GAMES_PER_SLIP);
    if (overrides.sameGamesPerSet !== undefined || overrides.duplicateSetCount !== undefined) {
      const rawPerSet = clampInt(overrides.sameGamesPerSet, 1, totalGames, 1);
      const maxSets = rawPerSet >= 2 ? Math.floor(totalGames / rawPerSet) : 0;
      const rawSets = clampInt(
        overrides.duplicateSetCount,
        0,
        maxSets,
        rawPerSet >= 2 && maxSets >= 1 ? 1 : 0,
      );
      if (rawPerSet >= 2 && rawSets >= 1) {
        rows = buildRowsFromCounts(totalGames, rawPerSet, rawSets);
      } else {
        rows = SLIP_GROUP_KEYS.slice(0, totalGames);
      }
    } else if (overrides.sameNumberGames !== undefined) {
      const legacySame = clampInt(overrides.sameNumberGames, 0, totalGames, 0);
      if (legacySame >= 2) {
        rows = buildRowsFromCounts(totalGames, legacySame, 1);
      } else {
        rows = SLIP_GROUP_KEYS.slice(0, totalGames);
      }
    } else {
      rows = SLIP_GROUP_KEYS.slice(0, totalGames);
    }
  }

  const customWeights = sanitizeWeights(overrides.customWeights);
  const customEnabled = sanitizeEnabled(overrides.customEnabled);
  const customParams =
    overrides.customParams && typeof overrides.customParams === 'object'
      ? {
          tolerancePct: Number(overrides.customParams.tolerancePct ?? DEFAULT_PARAMS.tolerancePct),
          convergenceWindowOverride:
            overrides.customParams.convergenceWindowOverride === null ||
            overrides.customParams.convergenceWindowOverride === undefined
              ? null
              : Number(overrides.customParams.convergenceWindowOverride),
          emaHalfLife: Number(overrides.customParams.emaHalfLife ?? DEFAULT_PARAMS.emaHalfLife),
          markovBlend: Number(overrides.customParams.markovBlend ?? DEFAULT_PARAMS.markovBlend),
          // Phase 9B: stored only when the recency weighting is on, so old plans stay byte-identical
          ...(Number(overrides.customParams.decayHalfLife) >= 1
            ? { decayHalfLife: Number(overrides.customParams.decayHalfLife) }
            : {}),
        }
      : undefined;
  const customFilterConfig =
    overrides.customFilterConfig && typeof overrides.customFilterConfig === 'object'
      ? {
          enabled: Boolean(overrides.customFilterConfig.enabled ?? true),
          minSum: Number(overrides.customFilterConfig.minSum ?? 90),
          maxSum: Number(overrides.customFilterConfig.maxSum ?? 180),
          minOdd: Number(overrides.customFilterConfig.minOdd ?? 1),
          maxOdd: Number(overrides.customFilterConfig.maxOdd ?? 5),
          minHigh: Number(overrides.customFilterConfig.minHigh ?? 1),
          maxHigh: Number(overrides.customFilterConfig.maxHigh ?? 5),
          maxConsecutive: Number(overrides.customFilterConfig.maxConsecutive ?? 3),
          maxSameDecade: Number(overrides.customFilterConfig.maxSameDecade ?? 3),
          minAC: Number(overrides.customFilterConfig.minAC ?? 7),
        }
      : undefined;

  const fixedNumbers = sanitizeNumberList(overrides.fixedNumbers, MAX_FIXED_PER_SLIP);
  const fixedSet = new Set(fixedNumbers ?? []);
  const excludedNumbers = sanitizeNumberList(
    overrides.excludedNumbers,
    MAX_EXCLUDED_PER_SLIP,
    fixedSet,
  );

  return {
    id,
    rows,
    allowSameNumbersWithOtherSets: Boolean(overrides.allowSameNumbersWithOtherSets ?? false),
    presetId,
    ...(customWeights ? { customWeights } : {}),
    ...(customEnabled ? { customEnabled } : {}),
    ...(customParams ? { customParams } : {}),
    ...(customFilterConfig ? { customFilterConfig } : {}),
    ...(fixedNumbers ? { fixedNumbers } : {}),
    ...(excludedNumbers ? { excludedNumbers } : {}),
  };
}

/** Sum over slips of the number of distinct group letters (rows sharing a letter are one game). */
export function countDistinctGames(plan: PurchasePlan): number {
  let total = 0;
  for (const slip of plan.slips ?? []) {
    total += getSlipGroupStats(slip.rows ?? []).length;
  }
  return total;
}

/**
 * Smallest spread pool whose round-hit probability (random draws) is within 0.5%p of the best,
 * for this many distinct games (Phase 7 G5; measured in
 * scripts/research/pool_tolerance_table_report.md). The pool size is set from this table for
 * every plan; there is no manual choice.
 */
export function recommendedPoolSize(distinctGames: number): number {
  if (distinctGames <= 3) return 15;
  if (distinctGames <= 4) return 21;
  if (distinctGames <= 5) return 24;
  if (distinctGames <= 6) return 28;
  if (distinctGames <= 7) return 32;
  if (distinctGames <= 12) return 36;
  if (distinctGames <= 14) return 40;
  return 45;
}

/**
 * Keeps a spread plan's pool size on `recommendedPoolSize` for its distinct game count (and drops
 * the retired `auto` flag). Returns the same object when nothing changes.
 */
export function withAutoPoolSize(plan: PurchasePlan): PurchasePlan {
  const arrangement = plan.arrangement;
  if (!arrangement || arrangement.mode !== 'spread') return plan;
  const poolSize = recommendedPoolSize(countDistinctGames(plan));
  if (arrangement.poolSize === poolSize && arrangement.auto === undefined) return plan;
  return {
    ...plan,
    arrangement: {
      mode: 'spread',
      poolSize,
      ...(arrangement.crowdAvoid ? { crowdAvoid: arrangement.crowdAvoid } : {}),
    },
  };
}

function normalizeArrangement(raw: unknown, slips: SlipPlan[]): ArrangementConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as { mode?: unknown; poolSize?: unknown; auto?: unknown; crowdAvoid?: unknown };
  if (obj.mode !== 'spread' && obj.mode !== 'concentrated') return undefined;
  const poolSize = clampInt(
    obj.poolSize,
    MIN_POOL_SIZE,
    MAX_POOL_SIZE,
    recommendedPoolSize(countDistinctGames({ slips })),
  );
  return {
    mode: obj.mode,
    poolSize,
    ...(typeof obj.auto === 'boolean' ? { auto: obj.auto } : {}),
    // Phase 9B: anything but 1 or 2 means off, and off is not stored
    ...(typeof obj.crowdAvoid === 'number' || typeof obj.crowdAvoid === 'string'
      ? Number(obj.crowdAvoid) === 1 || Number(obj.crowdAvoid) === 2
        ? { crowdAvoid: Number(obj.crowdAvoid) as 1 | 2 }
        : {}
      : {}),
  };
}

/**
 * Fills a default arrangement (spread, recommended pool) only when the plan has none.
 * Call at the App level only; normalizePurchasePlan deliberately never adds one.
 */
export function ensureArrangement(plan: PurchasePlan): PurchasePlan {
  if (plan.arrangement) return plan;
  return {
    ...plan,
    arrangement: {
      mode: 'spread',
      poolSize: recommendedPoolSize(countDistinctGames(plan)),
      auto: false,
    },
  };
}

interface LegacyPurchasePlan {
  totalBudget?: number;
  sameGamesPerSet?: number;
  duplicateSetCount?: number;
  slipPresets?: unknown[];
}

export function normalizePurchasePlan(raw: unknown): PurchasePlan {
  if (raw && typeof raw === 'object') {
    const obj = raw as { slips?: unknown; arrangement?: unknown } & LegacyPurchasePlan;

    if (Array.isArray(obj.slips) && obj.slips.length > 0) {
      const normalizedSlips = obj.slips.slice(0, MAX_SLIPS).map((item, idx) => {
        const s = item && typeof item === 'object' ? (item as LegacySlipShape) : {};
        return createSlipPlan(idx + 1, {
          id: typeof s.id === 'string' && s.id.trim() ? s.id : `slip-${idx + 1}`,
          rows: s.rows,
          allowSameNumbersWithOtherSets: s.allowSameNumbersWithOtherSets,
          totalGames: s.totalGames,
          sameGamesPerSet: s.sameGamesPerSet,
          duplicateSetCount: s.duplicateSetCount,
          algorithmGames: s.algorithmGames,
          sameNumberGames: s.sameNumberGames,
          presetId: s.presetId,
          customWeights: s.customWeights,
          customEnabled: s.customEnabled,
          customParams: s.customParams,
          customFilterConfig: s.customFilterConfig,
          fixedNumbers: s.fixedNumbers,
          excludedNumbers: s.excludedNumbers,
        });
      });
      const arrangement = normalizeArrangement(obj.arrangement, normalizedSlips);
      return arrangement ? { slips: normalizedSlips, arrangement } : { slips: normalizedSlips };
    }

    if (typeof obj.totalBudget === 'number' && Number.isFinite(obj.totalBudget)) {
      const totalGames = clampInt(
        Math.floor(obj.totalBudget / 1000),
        1,
        MAX_SLIPS * MAX_GAMES_PER_SLIP,
        MAX_GAMES_PER_SLIP,
      );
      const slipCount = Math.ceil(totalGames / MAX_GAMES_PER_SLIP);
      const sameGames = clampInt(obj.sameGamesPerSet, 1, MAX_GAMES_PER_SLIP, 1);
      const maxSets = Math.floor(totalGames / sameGames);
      const setCount = clampInt(obj.duplicateSetCount, 0, maxSets, 0);
      const legacyPresets = Array.isArray(obj.slipPresets) ? obj.slipPresets : [];

      const slips: SlipPlan[] = [];
      for (let s = 0; s < slipCount; s += 1) {
        const cap = s < slipCount - 1 ? MAX_GAMES_PER_SLIP : totalGames - s * MAX_GAMES_PER_SLIP;
        const hasSet = s < setCount && sameGames >= 2 && cap >= sameGames;
        const presetRaw = legacyPresets[s];
        slips.push(
          createSlipPlan(s + 1, {
            id: `slip-${s + 1}`,
            totalGames: cap,
            sameGamesPerSet: hasSet ? sameGames : 1,
            duplicateSetCount: hasSet ? 1 : 0,
            presetId: typeof presetRaw === 'string' && presetRaw.trim() ? presetRaw : 'current',
          }),
        );
      }
      return { slips };
    }
  }

  return {
    slips: DEFAULT_PURCHASE_PLAN.slips.map((s) => ({ ...s, rows: [...s.rows] })),
  };
}

export interface PurchasePlanSummary {
  slipCount: number;
  totalGames: number;
  totalBudget: number;
  totalSharedGames: number;
  totalDistinctCombos: number;
  totalSingleGames: number;
}

export function summarizePurchasePlan(plan: PurchasePlan): PurchasePlanSummary {
  const normalized = normalizePurchasePlan(plan);
  let totalGames = 0;
  let totalSharedGames = 0;
  let totalDistinctCombos = 0;

  for (const slip of normalized.slips) {
    totalGames += slip.rows.length;
    const stats = getSlipGroupStats(slip.rows);
    totalDistinctCombos += stats.length;
    for (const g of stats) {
      if (g.count > 1) {
        totalSharedGames += g.count;
      }
    }
  }

  return {
    slipCount: normalized.slips.length,
    totalGames,
    totalBudget: totalGames * 1000,
    totalSharedGames,
    totalDistinctCombos,
    totalSingleGames: totalGames - totalSharedGames,
  };
}

export interface GroupedSlipTickets {
  slipNo: number;
  totalGames: number;
  rows: SlipGroupKey[];
  summaryText: string;
  strategyLabel?: string;
  tickets: GeneratedTicket[];
}

export function groupTicketsBySlip(
  tickets: GeneratedTicket[],
  purchasePlan?: PurchasePlan,
): GroupedSlipTickets[] {
  const grouped = new Map<number, GeneratedTicket[]>();
  for (const t of tickets) {
    const slipNo = t.slipIndex ?? Math.floor((t.index - 1) / MAX_GAMES_PER_SLIP) + 1;
    const arr = grouped.get(slipNo) ?? [];
    arr.push(t);
    grouped.set(slipNo, arr);
  }

  if (purchasePlan?.slips && purchasePlan.slips.length > 0) {
    const normalized = normalizePurchasePlan(purchasePlan);
    const result: GroupedSlipTickets[] = [];
    normalized.slips.forEach((slip, sIdx) => {
      const slipNo = sIdx + 1;
      const slipTickets = grouped.get(slipNo) ?? [];
      if (slipTickets.length === 0) return;
      const rows = slipTickets.map((t, rIdx) => t.groupKey ?? slip.rows[rIdx] ?? SLIP_GROUP_KEYS[rIdx]);
      const canonical = canonicalizeSlipRows(rows);
      result.push({
        slipNo,
        totalGames: slipTickets.length,
        rows: canonical,
        summaryText: formatSlipGroupsSummary(canonical),
        strategyLabel: slipTickets[0]?.strategyLabel,
        tickets: slipTickets,
      });
    });
    if (result.length > 0) {
      return result;
    }
  }

  return Array.from(grouped.entries())
    .sort(([a], [b]) => a - b)
    .map(([slipNo, list]) => {
      const hasGroupKeys = list.some((t) => Boolean(t.groupKey));
      let rows: SlipGroupKey[];
      if (hasGroupKeys) {
        rows = canonicalizeSlipRows(
          list.map((t, i) => t.groupKey ?? SLIP_GROUP_KEYS[i] ?? 'A'),
        );
      } else {
        const comboToKey = new Map<string, SlipGroupKey>();
        rows = canonicalizeSlipRows(
          list.map((t) => {
            const comboKey = t.numbers.join(',');
            let mapped = comboToKey.get(comboKey);
            if (!mapped) {
              mapped = SLIP_GROUP_KEYS[Math.min(comboToKey.size, SLIP_GROUP_KEYS.length - 1)];
              comboToKey.set(comboKey, mapped);
            }
            return mapped;
          }),
        );
      }
      return {
        slipNo,
        totalGames: list.length,
        rows,
        summaryText: formatSlipGroupsSummary(rows),
        strategyLabel: list[0]?.strategyLabel,
        tickets: list,
      };
    });
}

/** Every slip on the current strategy: what applying a ratio does to the plan. */
export function resetSlipStrategies(plan: PurchasePlan): PurchasePlan {
  return {
    ...plan,
    slips: plan.slips.map((slip) => ({
      ...slip,
      presetId: 'current',
      customWeights: undefined,
      customEnabled: undefined,
      customParams: undefined,
      customFilterConfig: undefined,
    })),
  };
}
