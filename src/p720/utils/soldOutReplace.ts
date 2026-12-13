import {
  chooseGroupForTicket,
  generateBackupCandidates,
  generateSingleSixDigits,
  getPureStatSlotScores,
  SuffixUsage,
} from '../algorithms/ticketGenerator';
import { buildAdjacentDigitMatrix } from '../algorithms/markovSynergy';
import {
  DIGIT_POSITIONS,
  type BackupCandidate,
  type CompositeEvaluation,
  type DigitSource,
  type GeneratedPensionTicket,
  type PensionDraw,
  type PensionFilterConfig,
  type PensionPersonalInput,
  type PredictorEnabledMap,
  type PredictorWeights,
  type PurchasePlan,
  type PurchaseSlotPlan,
  type SixDigits,
} from '../types/p720';
import { createSecureHybridRng } from '../../utils/secureRng';
import { computePensionMetrics } from './pensionRules';
import { getPersonalDigitFrequencies, normalizePersonalInput } from './personalInput';

/** 교체 후보를 고를 때 쓰는 점수 상위권 버퍼(최종 번호 생성과 같은 값). */
const REPLACE_TOP_BUFFER = 0.25;
const MAX_SOLD_OUT_KEYS = 30;
const MAX_REPLACED_FROM = 10;

export interface ReplacementCandidate {
  group: number | null;
  groups: number[];
  digits: SixDigits;
  digitSources: GeneratedPensionTicket['digitSources'];
  groupSource: DigitSource;
  compositeScore: number;
  /** `조-6자리` (1~5조 세트는 `*-6자리`) */
  key: string;
  /** 이 후보를 대표 번호로 삼았을 때의 대안 후보 */
  backups: BackupCandidate[];
}

/** 매진 기록용 키. 1~5조 세트는 조 대신 `*`. */
export function soldOutKey(group: number | null, digits: ArrayLike<number>): string {
  return `${group ?? '*'}-${Array.from(digits).join('')}`;
}

export function ticketSoldOutKey(t: Pick<GeneratedPensionTicket, 'mode' | 'group' | 'digits'>): string {
  return soldOutKey(t.mode === 'allGroupsSet' ? null : t.group, t.digits);
}

/** 매진 키에서 6자리만 뽑는다. 매진 단위가 조+번호인지 번호인지 알 수 없어, 제외는 6자리 기준으로 넓게 한다. */
function digitsOfKey(key: string): string {
  const i = key.indexOf('-');
  return i >= 0 ? key.slice(i + 1) : key;
}

/** 여러 번호가 가진 매진 기록에서 6자리 키 집합을 만든다. */
export function collectSoldOutDigitKeys(
  tickets: Iterable<Pick<GeneratedPensionTicket, 'soldOutKeys'>>,
): Set<string> {
  const out = new Set<string>();
  for (const t of tickets) {
    for (const k of t.soldOutKeys ?? []) out.add(digitsOfKey(k));
  }
  return out;
}

export interface SuggestReplacementsInput {
  /** 매진된 번호 */
  target: GeneratedPensionTicket;
  /** 같은 구매(저장 세트 하나 또는 4단계 목록)의 모든 번호. target도 들어 있어야 한다. */
  tickets: GeneratedPensionTicket[];
  /** 같은 회차의 다른 저장 세트 번호들. 이미 산 번호와 겹치지 않게 한다. */
  otherTickets?: GeneratedPensionTicket[];
  plan: PurchasePlan;
  evaluation: CompositeEvaluation;
  weights?: PredictorWeights;
  enabledMap?: PredictorEnabledMap;
  personalInput: PensionPersonalInput;
  usePersonalPicks: boolean;
  filterConfig: PensionFilterConfig;
  drawsForSynergy: PensionDraw[];
  includeBonus: boolean;
  /** 추가로 제외할 6자리(화면에서 방금 매진 처리한 후보 등) */
  extraExcludeDigits?: Iterable<string>;
  count: number;
  rng?: () => number;
}

/**
 * 매진된 번호 하나를 통째로 새 번호로 바꿀 후보를 만든다.
 * 같은 구매의 다른 번호·매진 번호·후보끼리 겹치지 않고, 끝자리는 같은 구매 안에서 가장 덜 쓴 것을 우선한다.
 */
export function suggestSoldOutReplacements(input: SuggestReplacementsInput): ReplacementCandidate[] {
  const {
    target,
    tickets,
    plan,
    evaluation,
    filterConfig,
    drawsForSynergy,
    includeBonus,
    usePersonalPicks,
  } = input;
  const rng = input.rng ?? createSecureHybridRng(null);
  const personalInput = normalizePersonalInput({ ...input.personalInput, enabled: true });
  const freq = getPersonalDigitFrequencies(personalInput);
  const adjacentMatrix =
    drawsForSynergy.length > 0 ? buildAdjacentDigitMatrix(drawsForSynergy, includeBonus) : null;
  const pureStatScores = getPureStatSlotScores(evaluation, input.weights, input.enabledMap);

  const slot: PurchaseSlotPlan =
    plan.slots[target.slotIndex - 1] ?? { id: `slot-${target.slotIndex}`, mode: target.mode, count: 1 };
  const fixedDigits = Array.from(
    { length: 6 },
    (_, p) => slot.fixedDigits?.[p] ?? null,
  ) as (number | null)[];
  const excludedByPos = DIGIT_POSITIONS.map((pos) =>
    Array.from(
      new Set([...(personalInput.excludedByPos[pos] ?? []), ...(slot.excludedByPos?.[pos] ?? [])]),
    ),
  );
  const excludedGroups = Array.from(
    new Set([...personalInput.excludedGroups, ...(slot.excludedGroups ?? [])]),
  );
  const allowDup = Boolean(slot.allowSameNumbersWithOtherSets);

  const same = tickets.filter((t) => t.index !== target.index);
  const scope = allowDup ? same.filter((t) => t.slotIndex === target.slotIndex) : same;
  const totalCombos = allowDup ? slot.count : tickets.length;

  const used = new Set<string>();
  for (const t of scope) used.add(t.digits.join(''));
  if (!allowDup) for (const t of input.otherTickets ?? []) used.add(t.digits.join(''));
  used.add(target.digits.join(''));
  for (const k of collectSoldOutDigitKeys(tickets)) used.add(k);
  for (const k of collectSoldOutDigitKeys(input.otherTickets ?? [])) used.add(k);
  for (const k of input.extraExcludeDigits ?? []) used.add(digitsOfKey(k));

  const suffixUsage = new SuffixUsage();
  for (const t of scope) suffixUsage.record(t.digits);

  const out: ReplacementCandidate[] = [];
  const maxAttempts = Math.max(6, input.count * 4);
  for (let attempt = 0; attempt < maxAttempts && out.length < input.count; attempt += 1) {
    const { digits, sources, score } = generateSingleSixDigits({
      mask: [],
      fixedDigits,
      excludedByPos,
      evaluation,
      pureStatScores,
      personalInput,
      freq,
      usePersonal: usePersonalPicks,
      adjacentMatrix,
      filter: filterConfig,
      usedDigitKeys: used,
      suffixUsage,
      totalCombos,
      samplingMode: 'top',
      rng,
      comboOffset: target.index + attempt,
      topBuffer: REPLACE_TOP_BUFFER,
    });
    const digitKey = digits.join('');
    if (used.has(digitKey)) continue;
    used.add(digitKey);

    const { group, groups, groupSource } = chooseGroupForTicket(
      slot,
      evaluation,
      pureStatScores,
      personalInput,
      freq,
      usePersonalPicks,
      'top',
      rng,
      REPLACE_TOP_BUFFER,
    );
    const backups = generateBackupCandidates(
      group,
      digits,
      evaluation,
      excludedByPos,
      excludedGroups,
      adjacentMatrix,
      rng,
      used,
    );
    out.push({
      group,
      groups,
      digits,
      digitSources: sources,
      groupSource,
      compositeScore: Number(score.toFixed(2)),
      key: soldOutKey(slot.mode === 'allGroupsSet' ? null : group, digits),
      backups,
    });
  }
  return out;
}

function addSoldOutKey(list: string[] | undefined, key: string): string[] {
  const next = (list ?? []).filter((k) => k !== key);
  next.push(key);
  return next.slice(-MAX_SOLD_OUT_KEYS);
}

/** 번호(또는 후보)가 매진임을 기록한다. 대표 번호는 그대로. */
export function markTicketSoldOut(ticket: GeneratedPensionTicket, key: string): GeneratedPensionTicket {
  return { ...ticket, soldOutKeys: addSoldOutKey(ticket.soldOutKeys, key) };
}

/**
 * 매진된 대표 번호를 후보로 통째로 바꾼다. 매진된 옛 번호는 기록에 남기고, 실구매 표시는 해제한다.
 */
export function applyReplacement(
  ticket: GeneratedPensionTicket,
  candidate: ReplacementCandidate,
  at: string = new Date().toISOString(),
): GeneratedPensionTicket {
  const metrics = computePensionMetrics(candidate.digits);
  const oldKey = ticketSoldOutKey(ticket);
  const history = [
    ...(ticket.replacedFrom ?? []),
    {
      group: ticket.mode === 'allGroupsSet' ? null : ticket.group,
      digits: [...ticket.digits] as SixDigits,
      at,
    },
  ].slice(-MAX_REPLACED_FROM);
  return {
    ...ticket,
    group: ticket.mode === 'allGroupsSet' ? null : candidate.group,
    groups: candidate.groups,
    digits: [...candidate.digits] as SixDigits,
    digitSources: candidate.digitSources,
    groupSource: candidate.groupSource,
    maskedPositions: [],
    sum: metrics.sum,
    oddCount: metrics.oddCount,
    highCount: metrics.highCount,
    maxRepeatDigit: metrics.maxRepeatDigit,
    maxConsecutiveSame: metrics.maxConsecutiveSame,
    maxConsecutiveRun: metrics.maxConsecutiveRun,
    compositeScore: candidate.compositeScore,
    summary: '매진 교체 (새 번호)',
    backups: candidate.backups,
    purchased: false,
    soldOutKeys: addSoldOutKey(ticket.soldOutKeys, oldKey),
    replacedFrom: history,
  };
}
