import type {
  GeneratedPensionTicket,
  PurchasePlan,
  PurchaseSlotPlan,
  PurchaseUnitMode,
} from '../types/p720';

export const MAX_SLOTS = 12;
export const MAX_COUNT_PER_SLOT = 10;

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export function createPurchaseSlot(
  id?: string,
  mode: PurchaseUnitMode = 'allGroupsSet',
  count = 1,
  allowSameNumbersWithOtherSets = false,
): PurchaseSlotPlan {
  return {
    id: id || `p720-slot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    mode,
    count: clampInt(count, 1, MAX_COUNT_PER_SLOT, 1),
    allowSameNumbersWithOtherSets,
    presetId: 'current',
  };
}

export const DEFAULT_PURCHASE_PLAN: PurchasePlan = {
  slots: [
    {
      id: 'slot-1',
      mode: 'allGroupsSet',
      count: 1,
      allowSameNumbersWithOtherSets: false,
      presetId: 'current',
    },
  ],
};

function normalizeFixedDigits(raw: unknown): (number | null)[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: (number | null)[] = Array.from({ length: 6 }, (_, idx) => {
    const v = raw[idx];
    if (v === null || v === undefined || v === '') return null;
    const d = Number(v);
    return Number.isInteger(d) && d >= 0 && d <= 9 ? d : null;
  });
  return out.some((x) => x !== null) ? out : undefined;
}

function normalizeSlotExcludedByPos(raw: unknown): number[][] | undefined {
  if (!Array.isArray(raw)) return undefined;
  let anyNonEmpty = false;
  const out = Array.from({ length: 6 }, (_, idx) => {
    const row = raw[idx];
    if (!Array.isArray(row)) return [];
    const seen = new Set<number>();
    const vals: number[] = [];
    for (const item of row) {
      const d = Number(item);
      if (Number.isInteger(d) && d >= 0 && d <= 9 && !seen.has(d)) {
        seen.add(d);
        vals.push(d);
        if (vals.length >= 9) break;
      }
    }
    if (vals.length > 0) anyNonEmpty = true;
    return vals.sort((a, b) => a - b);
  });
  return anyNonEmpty ? out : undefined;
}

export function normalizePurchasePlan(raw: unknown): PurchasePlan {
  if (!raw || typeof raw !== 'object') {
    return { slots: [{ ...DEFAULT_PURCHASE_PLAN.slots[0] }] };
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.slots) || obj.slots.length === 0) {
    return { slots: [{ ...DEFAULT_PURCHASE_PLAN.slots[0] }] };
  }

  const slots: PurchaseSlotPlan[] = [];
  for (let i = 0; i < obj.slots.length && slots.length < MAX_SLOTS; i += 1) {
    const item = obj.slots[i];
    const s = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const mode: PurchaseUnitMode = s.mode === 'singleTicket' ? 'singleTicket' : 'allGroupsSet';
    const count = clampInt(s.count, 1, MAX_COUNT_PER_SLOT, 1);
    const fixedGroupRaw =
      s.fixedGroup === null || s.fixedGroup === undefined ? null : Number(s.fixedGroup);
    const fixedGroup =
      fixedGroupRaw !== null && Number.isInteger(fixedGroupRaw) && fixedGroupRaw >= 1 && fixedGroupRaw <= 5
        ? fixedGroupRaw
        : undefined;
    const fixedDigits = normalizeFixedDigits(s.fixedDigits);
    const excludedByPos = normalizeSlotExcludedByPos(s.excludedByPos);
    const excludedGroups = Array.isArray(s.excludedGroups)
      ? Array.from(
          new Set(
            s.excludedGroups
              .map(Number)
              .filter((g) => Number.isInteger(g) && g >= 1 && g <= 5),
          ),
        )
          .slice(0, 4)
          .sort((a, b) => a - b)
      : undefined;

    slots.push({
      id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `slot-${i + 1}`,
      mode,
      count,
      allowSameNumbersWithOtherSets: Boolean(s.allowSameNumbersWithOtherSets ?? false),
      presetId: typeof s.presetId === 'string' && s.presetId.trim() ? s.presetId.trim() : 'current',
      ...(s.customWeights && typeof s.customWeights === 'object'
        ? { customWeights: { ...(s.customWeights as NonNullable<PurchaseSlotPlan['customWeights']>) } }
        : {}),
      ...(s.customEnabled && typeof s.customEnabled === 'object'
        ? { customEnabled: { ...(s.customEnabled as NonNullable<PurchaseSlotPlan['customEnabled']>) } }
        : {}),
      ...(s.customParams && typeof s.customParams === 'object'
        ? { customParams: { ...(s.customParams as NonNullable<PurchaseSlotPlan['customParams']>) } }
        : {}),
      ...(s.customFilterConfig && typeof s.customFilterConfig === 'object'
        ? {
            customFilterConfig: {
              ...(s.customFilterConfig as NonNullable<PurchaseSlotPlan['customFilterConfig']>),
            },
          }
        : {}),
      ...(fixedDigits ? { fixedDigits } : {}),
      ...(fixedGroup !== undefined ? { fixedGroup } : {}),
      ...(excludedByPos ? { excludedByPos } : {}),
      ...(excludedGroups && excludedGroups.length > 0 ? { excludedGroups } : {}),
    });
  }

  return { slots };
}

export interface PurchasePlanSummary {
  slotCount: number;
  totalSets: number;
  totalSingles: number;
  totalDistinctCombos: number;
  totalSheets: number;
  totalBudget: number;
}

export function summarizePurchasePlan(plan: PurchasePlan): PurchasePlanSummary {
  let totalSets = 0;
  let totalSingles = 0;
  let totalDistinctCombos = 0;
  let totalSheets = 0;

  for (const s of plan.slots) {
    totalDistinctCombos += s.count;
    if (s.mode === 'allGroupsSet') {
      totalSets += s.count;
      totalSheets += s.count * 5;
    } else {
      totalSingles += s.count;
      totalSheets += s.count;
    }
  }

  return {
    slotCount: plan.slots.length,
    totalSets,
    totalSingles,
    totalDistinctCombos,
    totalSheets,
    totalBudget: totalSheets * 1000,
  };
}

export function groupTicketsBySlot(tickets: GeneratedPensionTicket[]): {
  slotNo: number;
  tickets: GeneratedPensionTicket[];
  totalSheets: number;
  totalCost: number;
  strategyLabel?: string;
}[] {
  const map = new Map<number, GeneratedPensionTicket[]>();
  for (const t of tickets) {
    const slotNo = t.slotIndex || 1;
    const arr = map.get(slotNo) ?? [];
    arr.push(t);
    map.set(slotNo, arr);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a - b)
    .map(([slotNo, list]) => {
      const totalSheets = list.reduce((acc, t) => acc + (t.groups?.length || (t.mode === 'allGroupsSet' ? 5 : 1)), 0);
      return {
        slotNo,
        tickets: list,
        totalSheets,
        totalCost: totalSheets * 1000,
        strategyLabel: list[0]?.strategyLabel,
      };
    });
}
