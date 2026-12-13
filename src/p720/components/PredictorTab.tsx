import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Ban,
  BookmarkCheck,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Check,
  Copy,
  Edit3,
  FolderOpen,
  Pin,
  Plus,
  RefreshCw,
  Shield,
  Sliders,
  Sparkles,
  Target,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  getPresetDisplayLabel,
  isPresetDisabledWithoutPersonal,
  PREDICTOR_LIST,
  PREDICTOR_PRESETS,
  stripPersonalCondenser,
  usesPersonalCondenser,
} from '../algorithms/registry';
import { useBackOverlay } from '../../utils/backNavigation';
import { SoldOutReplacePanel } from './SoldOutReplacePanel';
import type { ReplacementCandidate } from '../utils/soldOutReplace';
import type { EntropyPayload } from '../services/dataClient';
import {
  DIGIT_POS_LABELS,
  DIGIT_POSITIONS,
  GROUP_NUMBERS,
  type CompositeEvaluation,
  type CustomPreset,
  type DigitPos,
  type FavoritePensionPickSet,
  type GeneratedPensionTicket,
  type ManualPensionPickRecord,
  type MaskBiasMode,
  type PensionAlgorithmParams,
  type PensionDraw,
  type PensionFilterConfig,
  type PensionPersonalInput,
  type PeriodPreset,
  type PersonalMatchMode,
  type PersonalPickEntry,
  type PredictorEnabledMap,
  type PredictorId,
  type PredictorWeights,
  type PurchasePlan,
  type PurchaseSlotPlan,
  type PurchaseUnitMode,
  type SixDigits,
} from '../types/p720';
import {
  MAX_FAVORITE_PICK_SETS,
  MAX_PERSONAL_GAMES,
  normalizePersonalInput,
  pickSecureRandomPensionEntry,
} from '../utils/personalInput';
import {
  createPurchaseSlot,
  groupTicketsBySlot,
  MAX_COUNT_PER_SLOT,
  MAX_SLOTS,
  normalizePurchasePlan,
  summarizePurchasePlan,
} from '../utils/purchasePlan';
import { computeStrategyRatios } from '../utils/strategyRatio';
import type { SaveTicketsResult } from '../utils/savedTickets';
import { AssistantRequestMenu } from '../../components/AssistantRequestMenu';
import { buildAssistantRequestText } from '../utils/assistantRequest';
import { BacktestTab } from './BacktestTab';
import { PensionTicketRow } from './PensionTicketRow';
import { SlotNumberModal, type SlotNumberTab } from './SlotNumberModal';
import { StrategyAdvancedPanel } from './StrategyEditorModal';

export type PredictStep = 1 | 2 | 3 | 4;

const PREDICT_PERIOD_OPTIONS: { id: Exclude<PeriodPreset, 'custom'>; label: string }[] = [
  { id: '3m', label: '최근 3개월' },
  { id: '6m', label: '최근 6개월' },
  { id: '1y', label: '최근 1년' },
  { id: '3y', label: '최근 3년' },
  { id: 'all', label: '전체' },
];

interface PredictorTabProps {
  step: PredictStep;
  onChangeStep: (step: PredictStep) => void;
  isPremium?: boolean;
  allDraws: PensionDraw[];
  includeBonus: boolean;
  predictPeriodPreset: Exclude<PeriodPreset, 'custom'>;
  onChangePredictPeriodPreset: (next: Exclude<PeriodPreset, 'custom'>) => void;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  activePreset: string;
  customPresets: CustomPreset[];
  params: PensionAlgorithmParams;
  personalInput: PensionPersonalInput;
  manualPickHistory: ManualPensionPickRecord[];
  purchasePlan: PurchasePlan;
  filterConfig: PensionFilterConfig;
  evaluation: CompositeEvaluation;
  tickets: GeneratedPensionTicket[];
  nextRound: number;
  convergedWindow: number;
  entropyState: EntropyPayload;
  onSelectPreset: (presetId: string) => void;
  onAddCustomPreset: (
    label: string,
    weights?: PredictorWeights,
    enabled?: PredictorEnabledMap,
  ) => void;
  onDeleteCustomPreset: (presetId: string) => void;
  onChangeWeight: (id: PredictorId, val: number) => void;
  onTogglePredictor: (id: PredictorId) => void;
  onApplyTunedWeights: (
    weights: PredictorWeights,
    enabledMap: PredictorEnabledMap,
    presetLabel?: string,
  ) => void;
  onChangeParams: (next: PensionAlgorithmParams) => void;
  onChangePersonalInput: (next: PensionPersonalInput) => void;
  onChangePurchasePlan: (next: PurchasePlan) => void;
  onChangeFilterConfig: (next: PensionFilterConfig) => void;
  onRegenerateTickets: () => void;
  onSaveTickets: (onSaved?: (result: SaveTicketsResult) => void) => void;
  /** 매진 교체 후보를 만든다(4단계 번호 목록 기준). */
  onSuggestReplacements: (
    ticket: GeneratedPensionTicket,
    count: number,
    extraExcludeKeys: string[],
  ) => ReplacementCandidate[];
  onReplaceTicket: (ticketIndex: number, candidate: ReplacementCandidate) => void;
  onMarkTicketSoldOut: (ticketIndex: number, key: string) => void;
}

type PickPaintMode = 'A' | 'B';

export const PredictorTab: React.FC<PredictorTabProps> = ({
  step,
  onChangeStep,
  isPremium = false,
  allDraws,
  includeBonus,
  predictPeriodPreset,
  onChangePredictPeriodPreset,
  weights,
  enabledMap,
  activePreset,
  customPresets,
  params,
  personalInput,
  manualPickHistory,
  purchasePlan,
  filterConfig,
  evaluation,
  tickets,
  nextRound,
  convergedWindow,
  entropyState,
  onSelectPreset,
  onAddCustomPreset,
  onDeleteCustomPreset,
  onChangeWeight,
  onTogglePredictor,
  onApplyTunedWeights,
  onChangeParams,
  onChangePersonalInput,
  onChangePurchasePlan,
  onChangeFilterConfig,
  onRegenerateTickets,
  onSaveTickets,
  onSuggestReplacements,
  onReplaceTicket,
  onMarkTicketSoldOut,
}) => {
  const [paintMode, setPaintMode] = useState<PickPaintMode>('A');
  const [draftGroup, setDraftGroup] = useState<number | null>(null);
  const [draftDigits, setDraftDigits] = useState<(number | null)[]>([
    null,
    null,
    null,
    null,
    null,
    null,
  ]);
  const [draftAutoPositions, setDraftAutoPositions] = useState<DigitPos[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showScoreBoard, setShowScoreBoard] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<{ kind: 'group' | DigitPos; val: number }>({
    kind: 5,
    val: evaluation.topDigitsByPos[5][0] ?? 0,
  });
  const [newPresetName, setNewPresetName] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [step1Notice, setStep1Notice] = useState<string | null>(null);
  const [step1Info, setStep1Info] = useState<string | null>(null);
  const [favoriteModalOpen, setFavoriteModalOpen] = useState(false);
  const [favoriteDraftName, setFavoriteDraftName] = useState('');
  const [editingFavId, setEditingFavId] = useState<string | null>(null);
  const [editingFavName, setEditingFavName] = useState('');
  const [step3Toast, setStep3Toast] = useState<string | null>(null);
  const [openBackups, setOpenBackups] = useState<Record<number, boolean>>({});
  const [openReplace, setOpenReplace] = useState<Record<number, boolean>>({});
  const [numberModalState, setNumberModalState] = useState<{
    slotIdx: number;
    tab: SlotNumberTab;
  } | null>(null);

  useBackOverlay(favoriteModalOpen, () => {
    setFavoriteModalOpen(false);
    setEditingFavId(null);
  });

  const normPersonal = normalizePersonalInput(personalInput);
  const favoriteSets = normPersonal.favoriteSets ?? [];
  const hasPersonalMarkings = normPersonal.gamesA.length > 0 || normPersonal.gamesB.length > 0;
  const effectiveTuningStrategy = !hasPersonalMarkings
    ? stripPersonalCondenser(weights, enabledMap)
    : { weights, enabledMap };

  const singlePresets = PREDICTOR_PRESETS.filter((p) => p.category === 'single');
  const comboPresets = PREDICTOR_PRESETS.filter((p) => p.category !== 'single');
  const step3RatioInfo = computeStrategyRatios(
    effectiveTuningStrategy.weights,
    effectiveTuningStrategy.enabledMap,
  );
  const normPlan = normalizePurchasePlan(purchasePlan);
  const planSummary = summarizePurchasePlan(normPlan);
  const slotGroups = groupTicketsBySlot(tickets);

  const flashStep1Notice = (msg: string) => {
    setStep1Notice(msg);
    window.setTimeout(() => setStep1Notice(null), 2600);
  };

  const flashStep1Info = (msg: string) => {
    setStep1Info(msg);
    window.setTimeout(() => setStep1Info(null), 2600);
  };

  const cloneEntries = (list: PersonalPickEntry[]): PersonalPickEntry[] =>
    list.map((g) => ({
      ...g,
      digits: [...g.digits] as SixDigits,
      ...(g.autoPositions ? { autoPositions: [...g.autoPositions] } : {}),
    }));

  const handleSaveFavorite = (name: string): boolean => {
    if (normPersonal.gamesA.length === 0 && normPersonal.gamesB.length === 0) return false;
    if (favoriteSets.length >= MAX_FAVORITE_PICK_SETS) return false;
    const resolvedName = name.trim() || `자주 구매 #${favoriteSets.length + 1}`;
    const newSet: FavoritePensionPickSet = {
      id: `fav-${Date.now()}`,
      name: resolvedName,
      gamesA: cloneEntries(normPersonal.gamesA),
      gamesB: cloneEntries(normPersonal.gamesB),
      createdAt: new Date().toISOString(),
    };
    onChangePersonalInput({
      ...normPersonal,
      favoriteSets: [newSet, ...favoriteSets],
    });
    flashStep1Info(`'${resolvedName}' 세트를 자주 구매 번호 리스트에 저장했습니다.`);
    return true;
  };

  const flashToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 3000);
  };

  const handleDraftAuto = () => {
    setStep1Notice(null);
    const picked = pickSecureRandomPensionEntry(
      normPersonal.excludedGroups,
      normPersonal.excludedByPos,
      entropyState.nistHex,
    );
    setDraftGroup(picked.group);
    setDraftDigits([...picked.digits]);
    setDraftAutoPositions([...DIGIT_POSITIONS]);
  };

  const handleDraftSemiAuto = () => {
    setStep1Notice(null);
    const picked = pickSecureRandomPensionEntry(
      normPersonal.excludedGroups,
      normPersonal.excludedByPos,
      entropyState.nistHex,
    );
    const autoPos: DigitPos[] = [];
    const nextDigits = DIGIT_POSITIONS.map((pos) => {
      if (draftDigits[pos] !== null && !draftAutoPositions.includes(pos)) {
        return draftDigits[pos];
      }
      autoPos.push(pos);
      return picked.digits[pos];
    });
    if (autoPos.length === 0) {
      flashStep1Notice('6자리가 이미 모두 수동 선택되어 있습니다.');
      return;
    }
    setDraftGroup((prev) => prev ?? picked.group);
    setDraftDigits(nextDigits);
    setDraftAutoPositions(autoPos);
  };

  const handleAddDraftPick = () => {
    if (draftDigits.some((d) => d === null)) {
      flashStep1Notice('십만~일 6개 자리에 각각 0~9 숫자를 선택하거나 [자동/반자동]을 눌러주세요.');
      return;
    }
    const targetList = paintMode === 'A' ? normPersonal.gamesA : normPersonal.gamesB;
    if (targetList.length >= MAX_PERSONAL_GAMES) {
      flashStep1Notice(`${paintMode === 'A' ? '1차' : '2차'} 직감 픽은 최대 ${MAX_PERSONAL_GAMES}개까지 등록할 수 있습니다.`);
      return;
    }

    const digits = draftDigits as SixDigits;
    const isAllAuto = draftAutoPositions.length === 6;
    const fillType = isAllAuto ? 'auto' : draftAutoPositions.length > 0 ? 'semi' : 'manual';
    const newEntry: PersonalPickEntry = {
      id: `p720-${paintMode.toLowerCase()}-${Date.now()}`,
      group: draftGroup,
      digits,
      fillType,
      ...(draftAutoPositions.length > 0 && !isAllAuto ? { autoPositions: draftAutoPositions } : {}),
    };

    if (paintMode === 'A') {
      onChangePersonalInput({
        ...normPersonal,
        enabled: true,
        gamesA: [...normPersonal.gamesA, newEntry],
      });
    } else {
      onChangePersonalInput({
        ...normPersonal,
        enabled: true,
        gamesB: [...normPersonal.gamesB, newEntry],
      });
    }
    setDraftGroup(null);
    setDraftDigits([null, null, null, null, null, null]);
    setDraftAutoPositions([]);
  };

  const updateSlot = (idx: number, patch: Partial<PurchaseSlotPlan>) => {
    const nextSlots = normPlan.slots.map((s, i) => (i === idx ? { ...s, ...patch } : s));
    onChangePurchasePlan(normalizePurchasePlan({ slots: nextSlots }));
  };

  const addSlot = (mode: PurchaseUnitMode = 'allGroupsSet') => {
    if (normPlan.slots.length >= MAX_SLOTS) return;
    onChangePurchasePlan(
      normalizePurchasePlan({
        slots: [...normPlan.slots, createPurchaseSlot(undefined, mode, 1)],
      }),
    );
  };

  const removeSlot = (idx: number) => {
    if (normPlan.slots.length <= 1) return;
    onChangePurchasePlan(
      normalizePurchasePlan({
        slots: normPlan.slots.filter((_, i) => i !== idx),
      }),
    );
  };

  const handleSaveNewPreset = () => {
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    onAddCustomPreset(trimmed);
    setNewPresetName('');
    setStep3Toast(`'${trimmed}' 사용자 정의 프리셋이 저장되었습니다.`);
    window.setTimeout(() => setStep3Toast(null), 2800);
  };

  const copyAllTickets = async () => {
    const lines = tickets.map((t, i) => {
      const gLabel = t.group === null ? '1~5조' : `${t.group}조`;
      return `${i + 1}) [${gLabel}] ${t.digits.join('')} (${t.strategyLabel})`;
    });
    const text = `[720PGC ${nextRound}회차 추천 번호]\n${lines.join('\n')}`;
    try {
      await navigator.clipboard.writeText(text);
      flashToast('추천 번호가 클립보드에 복사되었습니다.');
    } catch {
      flashToast('클립보드 복사에 실패했습니다.');
    }
  };

  const currentPresetLabel =
    PREDICTOR_PRESETS.find((p) => p.id === activePreset)?.label ||
    customPresets.find((cp) => cp.id === activePreset)?.label ||
    '현재 조정 비율';

  return (
    <div className="stack-md">
      {/* Desktop Stepper Bar */}
      <div className="wizard-header-bar wizard-desktop-stepper">
        <button
          type="button"
          className={`wizard-step-chip ${step === 1 ? 'active' : step > 1 ? 'done' : ''}`}
          onClick={() => onChangeStep(1)}
        >
          1단계 · 불운 역전 마킹
        </button>
        <ChevronRight size={14} className="muted" />
        <button
          type="button"
          className={`wizard-step-chip ${step === 2 ? 'active' : step > 2 ? 'done' : ''}`}
          onClick={() => onChangeStep(2)}
        >
          2단계 · 구매 계획
        </button>
        <ChevronRight size={14} className="muted" />
        <button
          type="button"
          className={`wizard-step-chip ${step === 3 ? 'active' : step > 3 ? 'done' : ''}`}
          onClick={() => onChangeStep(3)}
        >
          3단계 · 전략 · 검증
        </button>
        <ChevronRight size={14} className="muted" />
        <button
          type="button"
          className={`wizard-step-chip ${step === 4 ? 'active' : ''}`}
          onClick={() => onChangeStep(4)}
        >
          4단계 · 최종 추천 번호
        </button>
      </div>

      {/* STEP 1: Unlucky Reversal Intuition Marking */}
      {step === 1 && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="step-hero-title">
                <Target size={20} color="#fbbf24" /> 1단계: 불운 역전 마킹 (선택)
              </h2>
              <p className="step-hero-desc">
                고른 6자리 중 1~2자리만 랜덤으로 유지하고 나머지는 통계로 채웁니다. 사용하지 않으려면 바로 다음으로 이동하세요.
              </p>
            </div>
            <span className="tag tag-blue">
              불운 역전{' '}
              {hasPersonalMarkings &&
              enabledMap.personalCondenser &&
              (weights.personalCondenser ?? 0) > 0
                ? `ON (${weights.personalCondenser}%)`
                : 'OFF'}
            </span>
          </div>

          <div className="step-witty-box">
            <div className="step-witty-quote">
              &ldquo;숫자는 몇 개씩 맞는데, 왜 6자리 한 줄엔 안 모일까?&rdquo;
            </div>
            <p className="step-witty-copy">
              이 단계는 그 <strong>불운한 직감 패턴을 역이용하는 전략</strong>입니다. 1차·2차 픽에
              평소 고르는 숫자를 입력해 두면, 그중 <strong>1~2자리만 랜덤으로 살려두고</strong>{' '}
              나머지 자리는 내가 고른 숫자를 피하면서 통계 상위 숫자로 채워드립니다.
            </p>
          </div>

          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: 12, gap: 8 }}>
            <div className="period-pills">
              <button
                type="button"
                className={`period-btn ${paintMode === 'A' ? 'active' : ''}`}
                onClick={() => setPaintMode('A')}
              >
                1차 직감 픽 (A · {normPersonal.gamesA.length}/{MAX_PERSONAL_GAMES})
              </button>
              <button
                type="button"
                className={`period-btn ${paintMode === 'B' ? 'active' : ''}`}
                onClick={() => setPaintMode('B')}
              >
                2차 후보 픽 (B · {normPersonal.gamesB.length}/{MAX_PERSONAL_GAMES})
              </button>
            </div>

            <div className="row-wrap" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={handleDraftSemiAuto}>
                반자동 채우기
              </button>
              <button type="button" className="btn btn-sm" onClick={handleDraftAuto}>
                <Sparkles size={13} /> 물리난수 자동
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setDraftGroup(null);
                  setDraftDigits([null, null, null, null, null, null]);
                  setDraftAutoPositions([]);
                }}
              >
                비우기
              </button>
            </div>
          </div>

          <div className="row-wrap" style={{ gap: 6, marginBottom: 12 }}>
            <button
              type="button"
              className="btn btn-sm btn-emerald"
              disabled={
                (normPersonal.gamesA.length === 0 && normPersonal.gamesB.length === 0) ||
                favoriteSets.length >= MAX_FAVORITE_PICK_SETS
              }
              title={
                normPersonal.gamesA.length === 0 && normPersonal.gamesB.length === 0
                  ? '1차 또는 2차 픽에 최소 1개를 먼저 추가해 주세요.'
                  : favoriteSets.length >= MAX_FAVORITE_PICK_SETS
                    ? `최대 ${MAX_FAVORITE_PICK_SETS}세트까지만 저장할 수 있습니다.`
                    : '현재 마킹한 번호를 자주 구매 번호 리스트에 저장합니다.'
              }
              onClick={() => handleSaveFavorite('')}
            >
              <BookmarkPlus size={13} /> 현재 번호 저장
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setFavoriteModalOpen(true)}
            >
              <FolderOpen size={13} /> 자주 구매 번호 불러오기 · 관리 ({favoriteSets.length}/
              {MAX_FAVORITE_PICK_SETS})
            </button>
          </div>

          {step1Info && (
            <div className="banner-info" style={{ marginBottom: 10 }}>
              <span>{step1Info}</span>
            </div>
          )}

          {step1Notice && (
            <div className="banner-warn" style={{ marginBottom: 10 }}>
              <span>{step1Notice}</span>
            </div>
          )}

          {/* 7-Slot Keypad */}
          <div className="p720-dial-grid">
            <div className="p720-dial-col">
              <div className="p720-dial-head">조 (선택)</div>
              <div className="p720-dial-nums group-col">
                <button
                  type="button"
                  className={`p720-dial-btn ${
                    draftGroup === null ? (paintMode === 'A' ? 'selected-A' : 'selected-B') : ''
                  }`}
                  onClick={() => setDraftGroup(null)}
                >
                  조 무관
                </button>
                {GROUP_NUMBERS.map((g) => {
                  const isSel = draftGroup === g;
                  return (
                    <button
                      key={g}
                      type="button"
                      className={`p720-dial-btn ${
                        isSel ? (paintMode === 'A' ? 'selected-A' : 'selected-B') : ''
                      }`}
                      onClick={() => setDraftGroup((prev) => (prev === g ? null : g))}
                    >
                      {g}조
                    </button>
                  );
                })}
              </div>
            </div>

            {DIGIT_POSITIONS.map((pos) => (
              <div key={pos} className="p720-dial-col">
                <div className="p720-dial-head">{DIGIT_POS_LABELS[pos]}자리</div>
                <div className="p720-dial-nums">
                  {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => {
                    const isSel = draftDigits[pos] === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        className={`p720-dial-btn ${
                          isSel ? (paintMode === 'A' ? 'selected-A' : 'selected-B') : ''
                        }`}
                        onClick={() => {
                          setDraftDigits((prev) => {
                            const next = [...prev];
                            next[pos] = next[pos] === d ? null : d;
                            return next;
                          });
                          setDraftAutoPositions((prev) => prev.filter((p) => p !== pos));
                        }}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div
            className="row-wrap"
            style={{
              justifyContent: 'space-between',
              marginTop: 12,
              padding: '10px 12px',
              borderRadius: 10,
              background: 'var(--bg-surface-2)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div className="row-wrap" style={{ gap: 8 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                현재 입력:
              </span>
              <strong style={{ fontSize: 14, letterSpacing: '0.08em' }}>
                [{draftGroup === null ? '조무관' : `${draftGroup}조`}]{' '}
                {draftDigits.map((d) => (d === null ? '_' : d)).join(' ')}
              </strong>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleAddDraftPick}>
              <Plus size={14} /> {paintMode === 'A' ? '1차 픽(A)' : '2차 후보(B)'}에 추가
            </button>
          </div>

          {/* Registered Picks List */}
          {(normPersonal.gamesA.length > 0 || normPersonal.gamesB.length > 0) && (
            <div className="grid-2" style={{ marginTop: 14 }}>
              <div className="p720-slot-card">
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <strong style={{ fontSize: 13, color: '#fde68a' }}>
                    1차 직감 픽(A) · {normPersonal.gamesA.length}개
                  </strong>
                  {normPersonal.gamesA.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onChangePersonalInput({ ...normPersonal, gamesA: [] })}
                    >
                      비우기
                    </button>
                  )}
                </div>
                {normPersonal.gamesA.length === 0 ? (
                  <div className="muted" style={{ fontSize: 12 }}>
                    등록된 1차 픽이 없습니다.
                  </div>
                ) : (
                  normPersonal.gamesA.map((g) => (
                    <div
                      key={g.id}
                      className="row-wrap"
                      style={{ justifyContent: 'space-between', gap: 6 }}
                    >
                      <PensionTicketRow
                        group={g.group}
                        groupLabelOverride={g.group === null ? '조무관' : undefined}
                        digits={g.digits}
                        size="sm"
                      />
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          onChangePersonalInput({
                            ...normPersonal,
                            gamesA: normPersonal.gamesA.filter((x) => x.id !== g.id),
                          })
                        }
                        aria-label="1차 픽 삭제"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="p720-slot-card">
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <strong style={{ fontSize: 13, color: '#ddd6fe' }}>
                    2차 후보 픽(B) · {normPersonal.gamesB.length}개
                  </strong>
                  {normPersonal.gamesB.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onChangePersonalInput({ ...normPersonal, gamesB: [] })}
                    >
                      비우기
                    </button>
                  )}
                </div>
                {normPersonal.gamesB.length === 0 ? (
                  <div className="muted" style={{ fontSize: 12 }}>
                    등록된 2차 후보가 없습니다.
                  </div>
                ) : (
                  normPersonal.gamesB.map((g) => (
                    <div
                      key={g.id}
                      className="row-wrap"
                      style={{ justifyContent: 'space-between', gap: 6 }}
                    >
                      <PensionTicketRow
                        group={g.group}
                        groupLabelOverride={g.group === null ? '조무관' : undefined}
                        digits={g.digits}
                        size="sm"
                      />
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          onChangePersonalInput({
                            ...normPersonal,
                            gamesB: normPersonal.gamesB.filter((x) => x.id !== g.id),
                          })
                        }
                        aria-label="2차 후보 삭제"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Unlucky Reversal Masking Options */}
          <div className="grid-2" style={{ marginTop: 14 }}>
            <div className="p720-slot-card">
              <strong style={{ fontSize: 13 }}>1. 내 직감에서 몇 자리 · 어떻게 가져올지 설정</strong>
              <div className="stack-xs">
                <div className="row-wrap" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                  <span style={{ fontWeight: 600 }}>조합 1개당 살릴 내 직감 자리 수</span>
                  <div className="row-wrap" style={{ gap: 6 }}>
                    <select
                      className="input-field"
                      style={{ width: 68, padding: '3px 6px' }}
                      value={normPersonal.keepMinDigits}
                      onChange={(e) => {
                        const minV = Number(e.target.value);
                        onChangePersonalInput({
                          ...normPersonal,
                          keepMinDigits: minV,
                          keepMaxDigits: Math.max(minV, normPersonal.keepMaxDigits),
                        });
                      }}
                    >
                      {[1, 2, 3].map((v) => (
                        <option key={v} value={v}>
                          {v}자리
                        </option>
                      ))}
                    </select>
                    <span>~</span>
                    <select
                      className="input-field"
                      style={{ width: 68, padding: '3px 6px' }}
                      value={normPersonal.keepMaxDigits}
                      onChange={(e) => {
                        const maxV = Number(e.target.value);
                        onChangePersonalInput({
                          ...normPersonal,
                          keepMaxDigits: Math.max(normPersonal.keepMinDigits, maxV),
                        });
                      }}
                    >
                      {[1, 2, 3, 4]
                        .filter((v) => v >= normPersonal.keepMinDigits)
                        .map((v) => (
                          <option key={v} value={v}>
                            {v}자리
                          </option>
                        ))}
                    </select>
                  </div>
                </div>
                <div className="muted" style={{ fontSize: 11 }}>
                  내가 찍은 6자리 중 보통 1~2자리만 맞는다고 보고, 그 개수만큼만 직감을 남깁니다.
                </div>
              </div>

              <div className="stack-xs">
                <div className="row-wrap" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                  <span style={{ fontWeight: 600 }}>내 번호 가져오는 방식</span>
                  <select
                    className="input-field"
                    style={{ width: 220, padding: '4px 8px' }}
                    value={normPersonal.matchMode}
                    onChange={(e) =>
                      onChangePersonalInput({
                        ...normPersonal,
                        matchMode: e.target.value as PersonalMatchMode,
                      })
                    }
                  >
                    <option value="positional">같은 자리 그대로 쓰기</option>
                    <option value="anyPosition">자리 상관없이 섞어서 쓰기</option>
                  </select>
                </div>
                <div className="muted" style={{ fontSize: 11 }}>
                  {normPersonal.matchMode === 'positional'
                    ? '선택된 자리에 내가 그 자리(예: 일의 자리)에 찍었던 숫자를 그대로 넣습니다.'
                    : '숫자는 맞는데 자리가 자꾸 어긋날 때: 내가 고른 모든 숫자를 섞어 다른 자리에도 배치합니다.'}
                </div>
              </div>
            </div>

            <div className="p720-slot-card">
              <strong style={{ fontSize: 13 }}>2. 어느 자리를 살리고, 나머지는 얼마나 피할지 설정</strong>
              <div className="stack-xs">
                <div className="row-wrap" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                  <span style={{ fontWeight: 600 }}>살릴 자리를 고르는 기준</span>
                  <select
                    className="input-field"
                    style={{ width: 220, padding: '4px 8px' }}
                    value={normPersonal.maskBias}
                    onChange={(e) =>
                      onChangePersonalInput({
                        ...normPersonal,
                        maskBias: e.target.value as MaskBiasMode,
                      })
                    }
                  >
                    <option value="uniform">6자리 골고루 랜덤</option>
                    <option value="suffixWeighted">오른쪽 끝자리(십·일) 우선</option>
                    <option value="luckAdaptive">과거에 내가 잘 맞힌 자리 우선</option>
                  </select>
                </div>
                <div className="muted" style={{ fontSize: 11 }}>
                  {normPersonal.maskBias === 'uniform'
                    ? '어느 자리가 맞을지 모르므로 6개 자리를 똑같은 확률로 고르게 선택합니다.'
                    : normPersonal.maskBias === 'suffixWeighted'
                      ? '7등·6등 당첨을 결정하는 오른쪽 끝자리(십·일)에 직감을 더 자주 배치합니다.'
                      : '내 직감 적중 이력이 5회 이상 쌓이면 실제로 잘 맞혔던 자리 비중을 높입니다.'}
                </div>
              </div>

              <div className="stack-xs">
                <div className="row-wrap" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                  <span style={{ fontWeight: 600 }}>나머지 자리에서 내 숫자 피하기</span>
                  <div className="row-wrap" style={{ gap: 8 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(normPersonal.reversePenaltyStrength * 100)}
                      onChange={(e) =>
                        onChangePersonalInput({
                          ...normPersonal,
                          reversePenaltyStrength: Number(e.target.value) / 100,
                        })
                      }
                      style={{ width: 120, accentColor: '#f59e0b' }}
                    />
                    <strong>{Math.round(normPersonal.reversePenaltyStrength * 100)}%</strong>
                  </div>
                </div>
                <div className="muted" style={{ fontSize: 11 }}>
                  직감을 안 가져온 나머지 자리는 "내 번호가 빗나갈 자리"로 보고, 내가 찍은 숫자의
                  점수를 {Math.round(normPersonal.reversePenaltyStrength * 100)}% 깎은 뒤 통계 상위
                  숫자로 채웁니다.
                </div>
              </div>
            </div>
          </div>

          <div className="wizard-footer">
            <span className="muted" style={{ fontSize: 12 }}>
              직감 번호를 입력하지 않고 바로 다음 단계로 넘어가도 통계 알고리즘으로 생성되며, 이후
              단계에서 &apos;불운 역전&apos; 알고리즘 및 관련 프리셋은 비활성화됩니다.
            </span>
            <button type="button" className="btn btn-primary" onClick={() => onChangeStep(2)}>
              다음 (2단계) <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: Purchase Plan (All-groups 5-sheet set vs Single ticket) */}
      {step === 2 && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="step-hero-title">
                <Wallet size={20} color="#38bdf8" /> 2단계: 구매 계획
              </h2>
              <p className="step-hero-desc">
                구매할 세트(5,000원)와 낱장(1,000원) 수량을 구성하고, 묶음마다 고정·제외 숫자를 정하세요.
              </p>
            </div>
            <span className="tag tag-blue">
              총 {planSummary.totalSheets}매 ({planSummary.totalBudget.toLocaleString()}원)
            </span>
          </div>

          <div className="plan-summary-bar">
            <div className="row-wrap" style={{ gap: 8 }}>
              <span style={{ fontWeight: 700, color: '#e2e8f0' }}>
                {planSummary.slotCount}개 항목 · 고유 번호 {planSummary.totalDistinctCombos}조합 ·{' '}
                {planSummary.totalSheets}매 ({planSummary.totalBudget.toLocaleString()}원)
              </span>
              {planSummary.totalSets > 0 && (
                <span className="tag tag-emerald">모든조 세트 {planSummary.totalSets}세트</span>
              )}
              {planSummary.totalSingles > 0 && (
                <span className="tag tag-amber">낱장 {planSummary.totalSingles}매</span>
              )}
            </div>
            <div className="row-wrap" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={normPlan.slots.length >= MAX_SLOTS}
                onClick={() => addSlot('allGroupsSet')}
                title="새 모든조 세트 묶음을 추가합니다. 묶음마다 고정·제외 숫자를 따로 정할 수 있습니다"
              >
                <Plus size={14} /> 세트 묶음 추가
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={normPlan.slots.length >= MAX_SLOTS}
                onClick={() => addSlot('singleTicket')}
                title="새 낱장 묶음을 추가합니다. 묶음마다 고정·제외 숫자를 따로 정할 수 있습니다"
              >
                <Plus size={14} /> 낱장 묶음 추가
              </button>
            </div>
          </div>

          <div className="grid-2" style={{ marginTop: 12 }}>
            {normPlan.slots.map((slot, idx) => (
              <div key={slot.id} className="p720-slot-card">
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <div className="row-wrap" style={{ gap: 8 }}>
                    <span className="plan-slip-num">{idx + 1}</span>
                    <div>
                      <strong>{idx + 1}번 구매 묶음</strong>
                      <div className="muted" style={{ fontSize: 11 }}>
                        같은 전략·고정수로 서로 다른 {slot.count}개 번호 생성
                      </div>
                    </div>
                  </div>
                  <div className="row-wrap" style={{ gap: 6 }}>
                    <span className="tag tag-emerald">
                      {(
                        slot.count * (slot.mode === 'allGroupsSet' ? 5000 : 1000)
                      ).toLocaleString()}
                      원
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={normPlan.slots.length <= 1}
                      onClick={() => removeSlot(idx)}
                      aria-label={`${idx + 1}번 항목 삭제`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                <div className="row-wrap" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                  <div className="period-pills">
                    <button
                      type="button"
                      className={`period-btn ${slot.mode === 'allGroupsSet' ? 'active' : ''}`}
                      onClick={() => updateSlot(idx, { mode: 'allGroupsSet' })}
                    >
                      모든 조 5장 세트 (5,000원)
                    </button>
                    <button
                      type="button"
                      className={`period-btn ${slot.mode === 'singleTicket' ? 'active' : ''}`}
                      onClick={() => updateSlot(idx, { mode: 'singleTicket' })}
                    >
                      낱장 (1,000원)
                    </button>
                  </div>

                  <div className="row-wrap" style={{ gap: 6 }}>
                    <span className="muted">수량:</span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={slot.count <= 1}
                      onClick={() => updateSlot(idx, { count: Math.max(1, slot.count - 1) })}
                    >
                      -
                    </button>
                    <strong style={{ minWidth: 22, textAlign: 'center' }}>{slot.count}</strong>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={slot.count >= MAX_COUNT_PER_SLOT}
                      onClick={() =>
                        updateSlot(idx, { count: Math.min(MAX_COUNT_PER_SLOT, slot.count + 1) })
                      }
                    >
                      +
                    </button>
                  </div>
                </div>

                {(() => {
                  const fixedCount =
                    (slot.fixedDigits?.filter((x) => x !== null).length ?? 0) +
                    (slot.fixedGroup !== undefined && slot.fixedGroup !== null ? 1 : 0);
                  const exCount =
                    (slot.excludedByPos?.reduce((a, arr) => a + arr.length, 0) ?? 0) +
                    (slot.excludedGroups?.length ?? 0);
                  return (
                    <div className="row-wrap" style={{ justifyContent: 'flex-end', gap: 6 }}>
                      <button
                        type="button"
                        className={`btn btn-sm ${fixedCount > 0 ? 'btn-primary' : ''}`}
                        onClick={() => setNumberModalState({ slotIdx: idx, tab: 'fixed' })}
                      >
                        <Pin size={11} /> 고정{fixedCount > 0 ? `(${fixedCount})` : ''}
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${exCount > 0 ? 'btn-danger' : ''}`}
                        onClick={() => setNumberModalState({ slotIdx: idx, tab: 'excluded' })}
                      >
                        <Ban size={11} /> 제외{exCount > 0 ? `(${exCount})` : ''}
                      </button>
                    </div>
                  );
                })()}

                <div className="dup-switch-row dark">
                  <span className="dup-switch-label">다른 세트와 같은 번호 허용</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(slot.allowSameNumbersWithOtherSets)}
                    aria-label={`${idx + 1}번 항목 다른 세트와 같은 번호 허용`}
                    className={`dup-switch-btn ${slot.allowSameNumbersWithOtherSets ? 'on' : 'off'}`}
                    onClick={() =>
                      updateSlot(idx, {
                        allowSameNumbersWithOtherSets: !slot.allowSameNumbersWithOtherSets,
                      })
                    }
                  >
                    <span className="dup-switch-track">
                      <span className="dup-switch-thumb" />
                    </span>
                    <span className="dup-switch-state">
                      {slot.allowSameNumbersWithOtherSets ? 'ON' : 'OFF'}
                    </span>
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="wizard-footer">
            <button type="button" className="btn" onClick={() => onChangeStep(1)}>
              <ArrowLeft size={16} /> 이전 (1단계)
            </button>
            <button type="button" className="btn btn-primary" onClick={() => onChangeStep(3)}>
              다음 (3단계) <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: Strategy + validation of the purchase plan */}
      {step === 3 && (
        <div className="step2-stack">
          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="step-hero-title">
                  <Sliders size={20} color="#38bdf8" /> 3단계: 전략 · 검증
                </h2>
                <p className="step-hero-desc">
                  알고리즘이 참고할 데이터 기간과 비율을 조정하고, 아래에서 구매 계획으로 과거 회차에 샀다면 어땠을지 확인한 뒤 프리셋으로 저장하세요.
                </p>
              </div>
            </div>

            <div className="stack-sm" style={{ marginBottom: 12 }}>
              <div className="row-wrap" style={{ gap: 6 }}>
                <span className="muted" style={{ fontSize: 12, fontWeight: 700, minWidth: 118 }}>
                  알고리즘 참고 기간:
                </span>
                {PREDICT_PERIOD_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`btn btn-sm ${predictPeriodPreset === opt.id ? 'btn-primary' : ''}`}
                    onClick={() => onChangePredictPeriodPreset(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="row-wrap" style={{ gap: 6 }}>
                <span className="muted" style={{ fontSize: 12, fontWeight: 700, minWidth: 96 }}>
                  단일 알고리즘:
                </span>
                {singlePresets.map((preset) => {
                  const disabledByPersonal =
                    !hasPersonalMarkings && usesPersonalCondenser(preset.weights, preset.enabled);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={disabledByPersonal}
                      className={`btn btn-sm ${
                        !disabledByPersonal && activePreset === preset.id ? 'btn-primary' : ''
                      }`}
                      title={
                        disabledByPersonal
                          ? '1단계에서 직감 번호를 마킹해야 사용할 수 있습니다'
                          : preset.description
                      }
                      onClick={() => onSelectPreset(preset.id)}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <div className="row-wrap" style={{ gap: 6 }}>
                <span className="muted" style={{ fontSize: 12, fontWeight: 700, minWidth: 96 }}>
                  복합 추천:
                </span>
                {comboPresets.map((preset) => {
                  const disabledByPersonal = isPresetDisabledWithoutPersonal(
                    preset.id,
                    preset.weights,
                    preset.enabled,
                    hasPersonalMarkings,
                  );
                  const displayLabel = getPresetDisplayLabel(
                    preset.id,
                    preset.label,
                    hasPersonalMarkings,
                  );
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={disabledByPersonal}
                      className={`btn btn-sm ${
                        !disabledByPersonal && activePreset === preset.id ? 'btn-primary' : ''
                      }`}
                      title={
                        disabledByPersonal
                          ? '1단계에서 직감 번호를 마킹해야 사용할 수 있습니다'
                          : !hasPersonalMarkings && preset.id === 'balanced'
                            ? '1단계 마킹이 없어 불운 역전을 제외하고 적용됩니다'
                            : preset.description
                      }
                      onClick={() => onSelectPreset(preset.id)}
                    >
                      {displayLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            {customPresets.length > 0 && (
              <div className="row-wrap" style={{ marginBottom: 12 }}>
                <span className="muted" style={{ fontSize: 12, fontWeight: 700 }}>
                  내 저장 프리셋:
                </span>
                {customPresets.map((cp) => {
                  const disabledByPersonal =
                    !hasPersonalMarkings && usesPersonalCondenser(cp.weights, cp.enabled);
                  return (
                    <div
                      key={cp.id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        borderRadius: 9,
                        opacity: disabledByPersonal ? 0.5 : 1,
                        border:
                          !disabledByPersonal && activePreset === cp.id
                            ? '1px solid rgba(52, 211, 153, 0.55)'
                            : '1px solid var(--border-subtle)',
                        background:
                          !disabledByPersonal && activePreset === cp.id
                            ? 'rgba(16, 185, 129, 0.16)'
                            : 'var(--bg-surface-2)',
                      }}
                    >
                      <button
                        type="button"
                        disabled={disabledByPersonal}
                        className="btn btn-sm"
                        style={{ border: 'none', background: 'transparent' }}
                        title={
                          disabledByPersonal
                            ? '1단계에서 직감 번호를 마킹해야 사용할 수 있습니다'
                            : undefined
                        }
                        onClick={() => onSelectPreset(cp.id)}
                      >
                        {cp.label}
                      </button>
                      <button
                        type="button"
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--text-muted)',
                          cursor: 'pointer',
                          padding: '4px 7px 4px 2px',
                        }}
                        onClick={() => onDeleteCustomPreset(cp.id)}
                        aria-label={`${cp.label} 삭제`}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {step3Toast && (
              <div className="banner-info" style={{ marginBottom: 12 }}>
                <span>{step3Toast}</span>
              </div>
            )}

            <div className="grid-2">
              {PREDICTOR_LIST.map((pred) => {
                const lockedByStep1 = pred.id === 'personalCondenser' && !hasPersonalMarkings;
                const isOn =
                  !lockedByStep1 && Boolean(effectiveTuningStrategy.enabledMap[pred.id]);
                const weight = lockedByStep1
                  ? 0
                  : (effectiveTuningStrategy.weights[pred.id] ?? 0);
                const eff = step3RatioInfo.items.find((i) => i.id === pred.id)?.effectivePct ?? 0;
                return (
                  <div
                    key={pred.id}
                    className={`algo-row ${lockedByStep1 ? 'algo-row-disabled' : ''}`}
                    style={{ marginBottom: 0 }}
                  >
                    <div className="algo-row-top">
                      <label
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 7,
                          cursor: lockedByStep1 ? 'not-allowed' : 'pointer',
                          fontWeight: 700,
                          fontSize: 13,
                        }}
                      >
                        <input
                          type="checkbox"
                          disabled={lockedByStep1}
                          checked={isOn}
                          onChange={() => {
                            if (!lockedByStep1) onTogglePredictor(pred.id);
                          }}
                        />
                        {pred.shortName}
                      </label>
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 700,
                          color: lockedByStep1 ? '#fbbf24' : '#93c5fd',
                        }}
                      >
                        {lockedByStep1
                          ? '1단계 미마킹 · 비활성화'
                          : !isOn
                            ? 'OFF'
                            : step3RatioInfo.rawSum !== 100 && weight > 0
                              ? `${weight}% (실제 ${eff}%)`
                              : `${weight}%`}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                      {pred.description}
                    </div>
                    <div className="algo-slider-wrap">
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        disabled={!isOn || lockedByStep1}
                        value={weight}
                        onChange={(e) => {
                          if (!lockedByStep1) onChangeWeight(pred.id, Number(e.target.value));
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div
              className="row-wrap"
              style={{
                marginTop: 12,
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--bg-surface-2)',
                border: '1px solid var(--border-subtle)',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 600 }}>조정한 전략을 내 프리셋으로 저장:</span>
              <div className="row-wrap" style={{ gap: 6 }}>
                <input
                  type="text"
                  className="input-field"
                  style={{ width: 175, padding: '5px 9px', fontSize: 12 }}
                  placeholder="프리셋 이름 입력"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-emerald"
                  disabled={!newPresetName.trim()}
                  onClick={handleSaveNewPreset}
                >
                  <Plus size={13} /> 프리셋 저장
                </button>
              </div>
            </div>

            <div style={{ marginTop: 12 }}>
              <StrategyAdvancedPanel
                params={params}
                onChangeParams={onChangeParams}
                filterConfig={filterConfig}
                onChangeFilterConfig={onChangeFilterConfig}
                convergedWindow={convergedWindow}
                isOpen={showAdvanced}
                onToggle={() => setShowAdvanced((v) => !v)}
              />
            </div>
          </div>

          <BacktestTab
            isPremium={isPremium}
            allDraws={allDraws}
            includeBonus={includeBonus}
            periodPreset={predictPeriodPreset}
            weights={weights}
            enabledMap={enabledMap}
            customPresets={customPresets}
            params={params}
            filterConfig={filterConfig}
            personalInput={personalInput}
            manualPickHistory={manualPickHistory}
            purchasePlan={purchasePlan}
            onApplyTunedWeights={onApplyTunedWeights}
          />

          <div className="wizard-footer" style={{ padding: '4px 2px' }}>
            <button
              type="button"
              className="btn"
              onClick={() => onChangeStep(2)}
            >
              <ArrowLeft size={16} /> 이전 (2단계)
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onChangeStep(4)}
            >
              다음 (4단계) <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 4: Final Recommended Pension Tickets + Sold-out Backups */}
      {step === 4 && (
        <div className="stack-md">
          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="step-hero-title">
                  <Sparkles size={20} color="#34d399" /> 4단계: {nextRound}회차 최종 추천 번호
                </h2>
                <p className="step-hero-desc">
                  3단계 전략과 2단계 구매 계획 기준으로 계산된 최종 추천 번호입니다.
                </p>
              </div>
              <div className="row-wrap" style={{ gap: 6 }}>
                <span className="tag tag-emerald">
                  <Shield size={12} />{' '}
                  {entropyState.source === 'nist-hybrid'
                    ? 'NIST 물리난수 ⊕ CSPRNG'
                    : 'OS 하드웨어 CSPRNG'}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    if (
                      tickets.some((t) => (t.replacedFrom?.length ?? 0) > 0 || (t.soldOutKeys?.length ?? 0) > 0) &&
                      !window.confirm('매진 교체한 번호가 사라지고 번호를 새로 뽑습니다. 계속할까요?')
                    ) {
                      return;
                    }
                    setOpenReplace({});
                    onRegenerateTickets();
                  }}
                >
                  <RefreshCw size={13} /> 난수 새로 뽑기
                </button>
                <AssistantRequestMenu
                  ariaLabel={`${nextRound}회차 AI 비서 요청`}
                  items={[
                    {
                      key: 'check',
                      label: '매진 확인',
                      build: () => ({
                        text: buildAssistantRequestText(
                          {
                            id: 'draft',
                            createdAt: new Date().toISOString(),
                            targetRound: nextRound,
                            presetName: '',
                            purchasePlan,
                            tickets,
                          },
                          'check',
                        ),
                        title: 'AI 비서 매진 확인 요청',
                        right: `연금복권 ${nextRound}회`,
                        fileName: `p720-${nextRound}-check.png`,
                      }),
                    },
                  ]}
                />
              </div>
            </div>

            {toastMsg && (
              <div className="banner-info" style={{ marginBottom: 12 }}>
                <span>{toastMsg}</span>
              </div>
            )}

            <div className="slips-grid">
              {slotGroups.map((sg) => (
                <div key={sg.slotNo} className="result-slip-card">
                  <div className="result-slip-head">
                    <div className="row-wrap" style={{ gap: 6 }}>
                      <strong style={{ fontSize: 13, color: '#fde68a' }}>
                        {sg.slotNo}번 항목 ({sg.totalSheets}매 · {sg.totalCost.toLocaleString()}원)
                      </strong>
                    </div>
                    {sg.strategyLabel && (
                      <span className="tag tag-blue" style={{ fontSize: 10 }}>
                        {sg.strategyLabel}
                      </span>
                    )}
                  </div>

                  <div className="stack-sm">
                    {sg.tickets.map((t) => {
                      const backupsOpen = Boolean(openBackups[t.index]);
                      return (
                        <div
                          key={t.index}
                          className="p720-slot-card"
                          style={{ padding: '10px 12px', background: 'rgba(15, 23, 42, 0.55)' }}
                        >
                          <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 8 }}>
                            <PensionTicketRow
                              group={t.group}
                              digits={t.digits}
                              size="md"
                              digitSources={t.digitSources}
                              maskedPositions={t.maskedPositions}
                              showPosLabels
                            />
                            <div className="row-wrap" style={{ gap: 6 }}>
                              <span className="tag tag-blue" style={{ fontSize: 11 }}>
                                {t.compositeScore.toFixed(1)}점
                              </span>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() =>
                                  setOpenBackups((prev) => ({
                                    ...prev,
                                    [t.index]: !prev[t.index],
                                  }))
                                }
                              >
                                {backupsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                                품절 대안 {t.backups.length}
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                aria-label={`${t.index}번 번호 매진 교체`}
                                onClick={() =>
                                  setOpenReplace((prev) => ({ ...prev, [t.index]: !prev[t.index] }))
                                }
                              >
                                <ArrowRightLeft size={13} /> 매진 교체
                              </button>
                            </div>
                          </div>

                          <div className="muted" style={{ fontSize: 11.5 }}>
                            {t.summary} · 합계 {t.sum} · 홀짝 {t.oddCount}:{6 - t.oddCount}
                            {(t.replacedFrom?.length ?? 0) > 0 && ' · 매진 교체됨'}
                          </div>

                          {openReplace[t.index] && (
                            <SoldOutReplacePanel
                              key={`${t.index}-${t.digits.join('')}`}
                              ticket={t}
                              suggest={(count, extra) => onSuggestReplacements(t, count, extra)}
                              onReplace={(c) => {
                                onReplaceTicket(t.index, c);
                                setOpenReplace((prev) => ({ ...prev, [t.index]: false }));
                              }}
                              onMarkSoldOut={(key) => onMarkTicketSoldOut(t.index, key)}
                            />
                          )}

                          {backupsOpen && t.backups.length > 0 && (
                            <div className="p720-backup-box">
                              <div style={{ fontSize: 11, fontWeight: 700, color: '#93c5fd' }}>
                                품절 시 대체 후보 (끝자리 보존 / 차순위 통계)
                              </div>
                              {t.backups.map((bk, bIdx) => (
                                <div
                                  key={bIdx}
                                  className="row-wrap"
                                  style={{ justifyContent: 'space-between', gap: 6 }}
                                >
                                  <PensionTicketRow
                                    group={t.mode === 'allGroupsSet' ? null : bk.group}
                                    digits={bk.digits}
                                    size="sm"
                                  />
                                  <span className="muted" style={{ fontSize: 11 }}>
                                    {bk.note} ({bk.compositeScore.toFixed(1)}점)
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="wizard-footer">
              <button type="button" className="btn" onClick={() => onChangeStep(3)}>
                <ArrowLeft size={16} /> 이전 (3단계)
              </button>
              <div className="row-wrap">
                <button type="button" className="btn" onClick={copyAllTickets}>
                  <Copy size={14} /> 조합 복사
                </button>
                <button
                  type="button"
                  className="btn btn-emerald"
                  onClick={() => {
                    onSaveTickets((result) => {
                      const hasManual =
                        normPersonal.gamesA.length > 0 || normPersonal.gamesB.length > 0;
                      const partial =
                        result.savedCombos < tickets.length
                          ? `${tickets.length}조합 중 ${result.savedCombos}조합(${result.savedSheets}장)만 `
                          : '';
                      flashToast(
                        hasManual
                          ? `${nextRound}회차 추천 조합${partial ? ` ${partial}저장되었고` : '(품절 대안 포함)이 저장되었고'}, 직감 마킹 번호도 적중 통계에 자동 기록되었습니다.`
                          : `${nextRound}회차 추천 조합${partial ? ` ${partial}저장되어` : '과 품절 대안 후보가'} 결과 확인 저장함에 보관되었습니다.`,
                      );
                    });
                  }}
                >
                  <BookmarkPlus size={14} /> 구매 번호로 저장
                </button>
              </div>
            </div>
          </div>

          {/* 7-Slot Scoreboard Accordion */}
          <div className="card">
            <div className="card-header" style={{ marginBottom: showScoreBoard ? 14 : 0 }}>
              <div>
                <h2 className="card-title">7개 슬롯 알고리즘 종합 점수판 ({currentPresetLabel})</h2>
                <p className="card-subtitle">
                  조(1~5)와 십만~일 자리 숫자(0~9)가 5개 알고리즘에서 받은 점수를 확인합니다.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowScoreBoard((v) => !v)}
              >
                {showScoreBoard ? '점수판 접기 ▲' : '점수판 펼치기 ▼'}
              </button>
            </div>

            {showScoreBoard && (
              <div className="stack-md">
                <div className="row-wrap" style={{ gap: 6 }}>
                  <span className="muted" style={{ fontSize: 12, fontWeight: 700 }}>
                    조(1~5) 종합 점수:
                  </span>
                  {GROUP_NUMBERS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      className={`btn btn-sm ${
                        selectedSlot.kind === 'group' && selectedSlot.val === g
                          ? 'btn-primary'
                          : ''
                      }`}
                      onClick={() => setSelectedSlot({ kind: 'group', val: g })}
                    >
                      {g}조 ({(evaluation.compositeScores.group[g] ?? 50).toFixed(0)}점)
                    </button>
                  ))}
                </div>

                <div className="data-table-wrap">
                  <table className="p720-heatmap-table">
                    <thead>
                      <tr>
                        <th>자리 \ 숫자</th>
                        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                          <th key={d}>{d}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {DIGIT_POSITIONS.map((pos) => (
                        <tr key={pos}>
                          <th>{DIGIT_POS_LABELS[pos]}</th>
                          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => {
                            const score = evaluation.compositeScores.digits[pos][d] ?? 50;
                            const isSel = selectedSlot.kind === pos && selectedSlot.val === d;
                            const alpha = (0.08 + (score / 100) * 0.34).toFixed(2);
                            return (
                              <td
                                key={d}
                                style={{
                                  background: `rgba(16, 185, 129, ${alpha})`,
                                  cursor: 'pointer',
                                  outline: isSel ? '2px solid #fbbf24' : undefined,
                                }}
                                onClick={() => setSelectedSlot({ kind: pos, val: d })}
                              >
                                <strong>{score.toFixed(0)}</strong>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div
                  style={{
                    padding: 13,
                    borderRadius: 10,
                    background: 'var(--bg-surface-2)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                    <strong>
                      {selectedSlot.kind === 'group'
                        ? `${selectedSlot.val}조`
                        : `${DIGIT_POS_LABELS[selectedSlot.kind]}자리 [${selectedSlot.val}]`}{' '}
                      알고리즘별 기여도
                    </strong>
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#38bdf8' }}>
                      종합{' '}
                      {(selectedSlot.kind === 'group'
                        ? evaluation.compositeScores.group[selectedSlot.val]
                        : evaluation.compositeScores.digits[selectedSlot.kind][selectedSlot.val]
                      )?.toFixed(1)}
                      점
                    </span>
                  </div>

                  <div className="stack-sm">
                    {PREDICTOR_LIST.map((pred) => {
                      const subScore =
                        selectedSlot.kind === 'group'
                          ? evaluation.breakdown.group[selectedSlot.val]?.[pred.id] ?? 0
                          : evaluation.breakdown.digits[selectedSlot.kind][selectedSlot.val]?.[
                              pred.id
                            ] ?? 0;
                      const reason =
                        selectedSlot.kind === 'group'
                          ? evaluation.results[pred.id]?.reasons.group[selectedSlot.val] ?? ''
                          : evaluation.results[pred.id]?.reasons.digits[selectedSlot.kind][
                              selectedSlot.val
                            ] ?? '';
                      return (
                        <div key={pred.id} style={{ fontSize: 12 }}>
                          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                            <span>
                              <strong>{pred.shortName}</strong>{' '}
                              <span className="muted">
                                ({enabledMap[pred.id] ? `${weights[pred.id]}%` : 'OFF'})
                              </span>
                            </span>
                            <strong>{subScore.toFixed(1)}점</strong>
                          </div>
                          <div className="muted">{reason}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {numberModalState && normPlan.slots[numberModalState.slotIdx] && (
        <SlotNumberModal
          isOpen
          slotIndex={numberModalState.slotIdx}
          initialTab={numberModalState.tab}
          isSingleMode={normPlan.slots[numberModalState.slotIdx].mode === 'singleTicket'}
          fixedGroup={normPlan.slots[numberModalState.slotIdx].fixedGroup ?? null}
          fixedDigits={
            normPlan.slots[numberModalState.slotIdx].fixedDigits ?? [
              null,
              null,
              null,
              null,
              null,
              null,
            ]
          }
          excludedGroups={normPlan.slots[numberModalState.slotIdx].excludedGroups ?? []}
          excludedByPos={
            normPlan.slots[numberModalState.slotIdx].excludedByPos ?? [[], [], [], [], [], []]
          }
          onCancel={() => setNumberModalState(null)}
          onApply={(next) => {
            updateSlot(numberModalState.slotIdx, {
              fixedGroup: next.fixedGroup,
              fixedDigits: next.fixedDigits,
              excludedGroups: next.excludedGroups,
              excludedByPos: next.excludedByPos,
            });
            setNumberModalState(null);
          }}
        />
      )}

      {favoriteModalOpen && (
        <div
          className="strategy-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="자주 구매하는 번호 리스트 관리"
          onClick={() => {
            setFavoriteModalOpen(false);
            setEditingFavId(null);
          }}
        >
          <div
            className="strategy-modal-card"
            style={{ width: 'min(580px, 100%)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="strategy-modal-header">
              <div className="row-wrap" style={{ gap: 8 }}>
                <BookmarkCheck size={17} color="#fbbf24" />
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>
                  자주 구매하는 번호 리스트 ({favoriteSets.length}/{MAX_FAVORITE_PICK_SETS})
                </h3>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setFavoriteModalOpen(false);
                  setEditingFavId(null);
                }}
                aria-label="자주 구매 번호 창 닫기"
              >
                <X size={14} />
              </button>
            </div>

            <div className="strategy-modal-body stack-md" style={{ fontSize: 13 }}>
              <div
                className="stack-sm"
                style={{
                  padding: 12,
                  borderRadius: 10,
                  background: 'rgba(15, 23, 42, 0.55)',
                  border: '1px solid rgba(148, 163, 184, 0.2)',
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: '#fde68a' }}>
                  현재 마킹된 번호를 리스트에 저장 (1차 {normPersonal.gamesA.length}개 · 2차{' '}
                  {normPersonal.gamesB.length}개)
                </div>
                <div className="row-wrap" style={{ gap: 6 }}>
                  <input
                    type="text"
                    className="input-field"
                    style={{ flex: 1, minWidth: 160, padding: '6px 9px', fontSize: 12.5 }}
                    placeholder={`세트 이름 (비우면 '자주 구매 #${favoriteSets.length + 1}')`}
                    maxLength={40}
                    value={favoriteDraftName}
                    onChange={(e) => setFavoriteDraftName(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-emerald"
                    disabled={
                      (normPersonal.gamesA.length === 0 && normPersonal.gamesB.length === 0) ||
                      favoriteSets.length >= MAX_FAVORITE_PICK_SETS
                    }
                    onClick={() => {
                      if (handleSaveFavorite(favoriteDraftName)) setFavoriteDraftName('');
                    }}
                  >
                    <BookmarkPlus size={13} /> 현재 번호 저장
                  </button>
                </div>
                {favoriteSets.length >= MAX_FAVORITE_PICK_SETS && (
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    최대 {MAX_FAVORITE_PICK_SETS}세트까지 저장할 수 있습니다. 기존 세트를 삭제한 후
                    새로 저장해 주세요.
                  </div>
                )}
              </div>

              {favoriteSets.length === 0 ? (
                <div className="muted" style={{ padding: '18px 8px', textAlign: 'center', fontSize: 12.5 }}>
                  아직 저장된 자주 구매 번호 세트가 없습니다.
                  <br />
                  1차 또는 2차 픽에 번호를 등록한 뒤 위에서 저장해 보세요.
                </div>
              ) : (
                <div className="stack-sm" style={{ maxHeight: 340, overflowY: 'auto' }}>
                  {favoriteSets.map((fav) => {
                    const isEditing = editingFavId === fav.id;
                    return (
                      <div
                        key={fav.id}
                        style={{
                          padding: '10px 12px',
                          borderRadius: 10,
                          background: 'var(--bg-root)',
                          border: '1px solid var(--border-subtle)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 8 }}>
                          {isEditing ? (
                            <div className="row-wrap" style={{ flex: 1, gap: 6 }}>
                              <input
                                type="text"
                                className="input-field"
                                style={{ flex: 1, padding: '4px 8px', fontSize: 12.5 }}
                                maxLength={40}
                                value={editingFavName}
                                onChange={(e) => setEditingFavName(e.target.value)}
                              />
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => {
                                  const nextName = editingFavName.trim() || fav.name;
                                  onChangePersonalInput({
                                    ...normPersonal,
                                    favoriteSets: favoriteSets.map((item) =>
                                      item.id === fav.id ? { ...item, name: nextName } : item,
                                    ),
                                  });
                                  setEditingFavId(null);
                                }}
                              >
                                <Check size={12} /> 저장
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setEditingFavId(null)}
                              >
                                취소
                              </button>
                            </div>
                          ) : (
                            <div className="row-wrap" style={{ gap: 6 }}>
                              <strong style={{ fontSize: 13 }}>{fav.name}</strong>
                              <span className="tag tag-amber" style={{ fontSize: 10.5 }}>
                                1차 {fav.gamesA.length}개
                              </span>
                              <span className="tag tag-blue" style={{ fontSize: 10.5 }}>
                                2차 {fav.gamesB.length}개
                              </span>
                            </div>
                          )}

                          {!isEditing && (
                            <div className="row-wrap" style={{ gap: 5 }}>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => {
                                  onChangePersonalInput({
                                    ...normPersonal,
                                    enabled: true,
                                    gamesA: cloneEntries(fav.gamesA),
                                    gamesB: cloneEntries(fav.gamesB),
                                  });
                                  setDraftGroup(null);
                                  setDraftDigits([null, null, null, null, null, null]);
                                  setDraftAutoPositions([]);
                                  setFavoriteModalOpen(false);
                                  flashStep1Info(`'${fav.name}' 자주 구매 번호를 불러왔습니다.`);
                                }}
                              >
                                불러오기
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                  setEditingFavId(fav.id);
                                  setEditingFavName(fav.name);
                                }}
                                aria-label={`${fav.name} 이름 수정`}
                                title="이름 수정"
                              >
                                <Edit3 size={12} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                onClick={() => {
                                  onChangePersonalInput({
                                    ...normPersonal,
                                    favoriteSets: favoriteSets.filter((item) => item.id !== fav.id),
                                  });
                                  flashStep1Info(`'${fav.name}' 세트를 삭제했습니다.`);
                                }}
                                aria-label={`${fav.name} 삭제`}
                                title="삭제"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="stack-sm" style={{ gap: 4, fontSize: 11.5 }}>
                          {fav.gamesA.map((g, gIdx) => (
                            <div key={`a-${g.id}-${gIdx}`} className="row-wrap" style={{ gap: 6 }}>
                              <span className="muted" style={{ minWidth: 34 }}>
                                1차-{gIdx + 1}
                              </span>
                              <PensionTicketRow
                                group={g.group}
                                groupLabelOverride={g.group === null ? '조무관' : undefined}
                                digits={g.digits}
                                size="sm"
                              />
                            </div>
                          ))}
                          {fav.gamesB.map((g, gIdx) => (
                            <div key={`b-${g.id}-${gIdx}`} className="row-wrap" style={{ gap: 6 }}>
                              <span className="muted" style={{ minWidth: 34 }}>
                                2차-{gIdx + 1}
                              </span>
                              <PensionTicketRow
                                group={g.group}
                                groupLabelOverride={g.group === null ? '조무관' : undefined}
                                digits={g.digits}
                                size="sm"
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
