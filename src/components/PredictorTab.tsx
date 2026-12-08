import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  ChevronRight,
  Copy,
  Edit3,
  FolderOpen,
  Plus,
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
import type { EntropyPayload } from '../services/dataClient';
import type {
  AlgorithmParams,
  CombinationFilterConfig,
  CompositeEvaluation,
  CustomPreset,
  FavoritePersonalPickSet,
  GeneratedTicket,
  LottoDraw,
  ManualPickRecord,
  PeriodPreset,
  PersonalCondenserInput,
  PersonalPickGame,
  PredictorEnabledMap,
  PredictorId,
  PredictorWeights,
  PurchasePlan,
  SlipGroupKey,
  SlipPlan,
} from '../types/lotto';
import {
  extractUniqueNumbersFromGames,
  getPersonalNumberFrequencies,
  MAX_FAVORITE_PICK_SETS,
  MAX_PERSONAL_GAMES_PER_SLIP,
  normalizePersonalInput,
} from '../utils/personalInput';
import {
  canonicalizeSlipRows,
  createSlipPlan,
  formatSlipGroupsSummary,
  getNextGroupKey,
  getSlipGroupStats,
  MAX_GAMES_PER_SLIP,
  MAX_SLIPS,
  normalizePurchasePlan,
  ROW_LETTERS,
  summarizePurchasePlan,
} from '../utils/purchasePlan';
import { useBackOverlay } from '../utils/backNavigation';
import { pickSecureRandomLottoNumbers } from '../utils/secureRng';
import { computeStrategyRatios } from '../utils/strategyRatio';
import { BacktestTab } from './BacktestTab';
import { LottoBall } from './LottoBall';
import { NumericInput } from './NumericInput';
import { SlipNumberModal, type SlipNumberTab } from './SlipNumberModal';
import {
  StrategyAdvancedPanel,
  StrategyEditorModal,
  type StrategyDraftConfig,
} from './StrategyEditorModal';

export type PredictStep = 1 | 2 | 3 | 4 | 5;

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
  allDraws: LottoDraw[];
  includeBonus: boolean;
  predictPeriodPreset: Exclude<PeriodPreset, 'custom'>;
  onChangePredictPeriodPreset: (next: Exclude<PeriodPreset, 'custom'>) => void;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  activePreset: string;
  customPresets: CustomPreset[];
  params: AlgorithmParams;
  personalInput: PersonalCondenserInput;
  manualPickHistory: ManualPickRecord[];
  purchasePlan: PurchasePlan;
  filterConfig: CombinationFilterConfig;
  evaluation: CompositeEvaluation;
  tickets: GeneratedTicket[];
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
  onChangeParams: (next: AlgorithmParams) => void;
  onChangePersonalInput: (next: PersonalCondenserInput) => void;
  onChangePurchasePlan: (next: PurchasePlan) => void;
  onChangeFilterConfig: (next: CombinationFilterConfig) => void;
  onSaveTickets: (onSaved?: (savedCount: number) => void) => void;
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
  onSaveTickets,
}) => {
  const [paintMode, setPaintMode] = useState<PickPaintMode>('A');
  const [draftNumbers, setDraftNumbers] = useState<number[]>([]);
  const [draftAutoNumbers, setDraftAutoNumbers] = useState<number[]>([]);
  const [selectedNum, setSelectedNum] = useState<number>(evaluation.topNumbers[0] || 1);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showScoreBoard, setShowScoreBoard] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [step1Toast, setStep1Toast] = useState<string | null>(null);
  const [step2Notice, setStep2Notice] = useState<string | null>(null);
  const [customModalSlipIdx, setCustomModalSlipIdx] = useState<number | null>(null);
  const [modalDraft, setModalDraft] = useState<StrategyDraftConfig | null>(null);
  const [numberModalState, setNumberModalState] = useState<{
    slipIdx: number;
    tab: SlipNumberTab;
  } | null>(null);
  const [favoriteModalOpen, setFavoriteModalOpen] = useState(false);
  const [favoriteDraftName, setFavoriteDraftName] = useState('');
  const [editingFavId, setEditingFavId] = useState<string | null>(null);
  const [editingFavName, setEditingFavName] = useState('');

  useBackOverlay(favoriteModalOpen, () => {
    setFavoriteModalOpen(false);
    setEditingFavId(null);
  });

  const normalizedPersonal = normalizePersonalInput(personalInput);
  const gamesA = normalizedPersonal.gamesA ?? [];
  const gamesB = normalizedPersonal.gamesB ?? [];
  const favoriteSets = normalizedPersonal.favoriteSets ?? [];
  const personalFreq = getPersonalNumberFrequencies(normalizedPersonal);
  const hasPersonalMarkings =
    personalFreq.uniqueA.length > 0 || personalFreq.uniqueB.length > 0;
  const effectiveTuningStrategy = !hasPersonalMarkings
    ? stripPersonalCondenser(weights, enabledMap)
    : { weights, enabledMap };

  const singlePresets = PREDICTOR_PRESETS.filter((p) => p.category === 'single');
  const comboPresets = PREDICTOR_PRESETS.filter((p) => p.category !== 'single');
  const step2RatioInfo = computeStrategyRatios(
    effectiveTuningStrategy.weights,
    effectiveTuningStrategy.enabledMap,
  );
  const activePresetObj =
    PREDICTOR_PRESETS.find((p) => p.id === activePreset) ||
    customPresets.find((cp) => cp.id === activePreset);
  const resolvedDefaultSlipPresetId = !activePresetObj
    ? 'slip-custom'
    : isPresetDisabledWithoutPersonal(
          activePresetObj.id,
          activePresetObj.weights,
          activePresetObj.enabled,
          hasPersonalMarkings,
        )
      ? 'convergence'
      : activePreset;

  const flashStep2Notice = (msg: string) => {
    setStep2Notice(msg);
    setTimeout(() => setStep2Notice(null), 2600);
  };

  const handleSaveNewPreset = () => {
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    onAddCustomPreset(trimmed);
    setNewPresetName('');
    setStep1Toast(`'${trimmed}' 사용자 정의 프리셋이 저장되었습니다.`);
    setTimeout(() => setStep1Toast(null), 2800);
  };

  const flashToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3000);
  };

  const switchPaintMode = (nextMode: PickPaintMode) => {
    setPaintMode(nextMode);
    setDraftNumbers([]);
    setDraftAutoNumbers([]);
    setStep2Notice(null);
  };

  const updateGamesForSlip = (target: 'A' | 'B', nextGames: PersonalPickGame[]) => {
    const trimmed = nextGames.slice(0, MAX_PERSONAL_GAMES_PER_SLIP);
    const uniqueNums = extractUniqueNumbersFromGames(trimmed);
    if (target === 'A') {
      onChangePersonalInput({
        ...normalizedPersonal,
        gamesA: trimmed,
        groupA: uniqueNums,
      });
    } else {
      onChangePersonalInput({
        ...normalizedPersonal,
        gamesB: trimmed,
        groupB: uniqueNums,
      });
    }
  };

  const toggleNumberInPicker = (num: number) => {
    setStep2Notice(null);

    const exists = draftNumbers.includes(num);
    if (!exists && draftNumbers.length >= 6) {
      flashStep2Notice(
        '한 게임에는 최대 6개까지만 마킹할 수 있습니다. (기존 번호를 누르면 해제됩니다)',
      );
      return;
    }
    const nextDraft = exists
      ? draftNumbers.filter((n) => n !== num)
      : [...draftNumbers, num].sort((a, b) => a - b);
    setDraftNumbers(nextDraft);
    if (exists) {
      setDraftAutoNumbers((prev) => prev.filter((n) => n !== num));
    }
  };

  const handleDraftAuto = () => {
    setStep2Notice(null);
    const picked = pickSecureRandomLottoNumbers(6, [], entropyState.nistHex);
    if (picked.length < 6) {
      flashStep2Notice('6개 번호를 뽑을 수 없습니다.');
      return;
    }
    setDraftNumbers(picked);
    setDraftAutoNumbers(picked);
  };

  const handleDraftSemiAuto = () => {
    setStep2Notice(null);
    const manualPart = draftNumbers.filter((n) => !draftAutoNumbers.includes(n));
    if (manualPart.length >= 6) {
      flashStep2Notice('이미 수동으로 6개가 모두 선택되어 있습니다. 일부를 해제하고 반자동을 누르세요.');
      return;
    }
    if (manualPart.length === 0) {
      handleDraftAuto();
      return;
    }
    const needed = 6 - manualPart.length;
    const autoPart = pickSecureRandomLottoNumbers(
      needed,
      manualPart,
      entropyState.nistHex,
    );
    if (autoPart.length < needed) {
      flashStep2Notice('나머지 번호를 채울 수 없습니다.');
      return;
    }
    setDraftNumbers([...manualPart, ...autoPart].sort((a, b) => a - b));
    setDraftAutoNumbers(autoPart);
  };

  const handleAddDraftGame = () => {
    const targetGames = paintMode === 'A' ? gamesA : gamesB;
    const slipLabel = paintMode === 'A' ? '픽1(1차)' : '픽2(2차)';
    if (targetGames.length >= MAX_PERSONAL_GAMES_PER_SLIP) {
      flashStep2Notice(`${slipLabel} 용지는 최대 ${MAX_PERSONAL_GAMES_PER_SLIP}게임까지만 추가할 수 있습니다.`);
      return;
    }
    if (draftNumbers.length !== 6) {
      flashStep2Notice('6개 번호를 모두 마킹(또는 자동/반자동)한 뒤 추가해 주세요.');
      return;
    }
    const autoSet = new Set(draftAutoNumbers);
    const validAutos = draftNumbers.filter((n) => autoSet.has(n));
    const fillType =
      validAutos.length === 6 ? 'auto' : validAutos.length > 0 ? 'semi' : 'manual';
    const newGame: PersonalPickGame = {
      id: `pick-${paintMode.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      numbers: [...draftNumbers].sort((a, b) => a - b),
      fillType,
      ...(validAutos.length > 0 ? { autoNumbers: validAutos } : {}),
    };
    updateGamesForSlip(paintMode, [...targetGames, newGame]);
    setDraftNumbers([]);
    setDraftAutoNumbers([]);
  };

  const handleDuplicatePickGame = (target: 'A' | 'B', idx: number) => {
    const list = target === 'A' ? gamesA : gamesB;
    if (list.length >= MAX_PERSONAL_GAMES_PER_SLIP) {
      flashStep2Notice(`최대 ${MAX_PERSONAL_GAMES_PER_SLIP}게임까지만 담을 수 있습니다.`);
      return;
    }
    const src = list[idx];
    if (!src) return;
    const copy: PersonalPickGame = {
      id: `pick-${target.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      numbers: [...src.numbers],
      fillType: src.fillType,
      ...(src.autoNumbers ? { autoNumbers: [...src.autoNumbers] } : {}),
    };
    const next = [...list];
    next.splice(idx + 1, 0, copy);
    updateGamesForSlip(target, next);
  };

  const handleRemovePickGame = (target: 'A' | 'B', idx: number) => {
    const list = target === 'A' ? gamesA : gamesB;
    updateGamesForSlip(
      target,
      list.filter((_, i) => i !== idx),
    );
  };

  const normalizedPlan = normalizePurchasePlan(purchasePlan);
  const planSlips = normalizedPlan.slips;
  const planSummary = summarizePurchasePlan(normalizedPlan);

  const commitSlips = (nextSlips: SlipPlan[]) => {
    onChangePurchasePlan({ slips: nextSlips });
  };

  const addSlip = () => {
    if (planSlips.length >= MAX_SLIPS) return;
    const nextSlip = createSlipPlan(planSlips.length + 1, {
      id: `slip-${Date.now()}-${planSlips.length + 1}`,
      rows: ['A'],
      presetId: resolvedDefaultSlipPresetId,
      ...(resolvedDefaultSlipPresetId === 'slip-custom'
        ? {
            customWeights: { ...weights },
            customEnabled: { ...enabledMap },
          }
        : {}),
    });
    commitSlips([...planSlips, nextSlip]);
  };

  const duplicateSlip = (idx: number) => {
    if (planSlips.length >= MAX_SLIPS) return;
    const target = planSlips[idx];
    if (!target) return;
    const copy = createSlipPlan(planSlips.length + 1, {
      id: `slip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      rows: [...target.rows],
      allowSameNumbersWithOtherSets: target.allowSameNumbersWithOtherSets,
      presetId: target.presetId,
      customWeights: target.customWeights,
      customEnabled: target.customEnabled,
      customParams: target.customParams,
      customFilterConfig: target.customFilterConfig,
      fixedNumbers: target.fixedNumbers,
      excludedNumbers: target.excludedNumbers,
    });
    const next = [...planSlips];
    next.splice(idx + 1, 0, copy);
    commitSlips(next);
  };

  const removeSlip = (idx: number) => {
    if (planSlips.length <= 1) return;
    commitSlips(planSlips.filter((_, i) => i !== idx));
  };

  const updateSlip = (idx: number, patch: Partial<SlipPlan>) => {
    const next = planSlips.map((slip, i) => {
      if (i !== idx) return slip;
      const nextRows = patch.rows ? canonicalizeSlipRows(patch.rows) : slip.rows;
      return {
        ...slip,
        ...patch,
        rows: nextRows,
      };
    });
    commitSlips(next);
  };

  const applyOptimizedStrategies = (presetIds: string[]) => {
    const nextSlips = planSlips.map((slip, idx) => {
      const nextPresetId = presetIds[idx] ?? slip.presetId;
      return {
        ...slip,
        presetId: nextPresetId,
        customWeights: undefined,
        customEnabled: undefined,
        customParams: undefined,
        customFilterConfig: undefined,
      };
    });
    commitSlips(nextSlips);
  };

  const appendSlipRow = (slipIdx: number, groupKey: SlipGroupKey) => {
    const target = planSlips[slipIdx];
    if (!target || target.rows.length >= MAX_GAMES_PER_SLIP) return;
    updateSlip(slipIdx, { rows: [...target.rows, groupKey] });
  };

  const removeSlipRow = (slipIdx: number, rowIdx: number) => {
    const target = planSlips[slipIdx];
    if (!target || target.rows.length <= 1) return;
    updateSlip(slipIdx, { rows: target.rows.filter((_, idx) => idx !== rowIdx) });
  };

  const resolveSlipStrategyConfig = (slip: SlipPlan) => {
    if (slip.presetId === 'slip-custom' && slip.customWeights && slip.customEnabled) {
      return {
        weights: { ...slip.customWeights },
        enabled: { ...slip.customEnabled },
      };
    }
    const pid = slip.presetId || 'current';
    if (pid !== 'current') {
      const found =
        PREDICTOR_PRESETS.find((p) => p.id === pid) ||
        customPresets.find((p) => p.id === pid);
      if (found) {
        return {
          weights: { ...found.weights },
          enabled: { ...found.enabled },
        };
      }
    }
    return {
      weights: { ...weights },
      enabled: { ...enabledMap },
    };
  };

  const openSlipCustomModal = (slipIdx: number) => {
    const target = planSlips[slipIdx];
    if (!target) return;
    const base = resolveSlipStrategyConfig(target);
    setModalDraft({
      weights: base.weights,
      enabled: base.enabled,
      params: { ...(target.customParams ?? params) },
      filterConfig: { ...(target.customFilterConfig ?? filterConfig) },
    });
    setCustomModalSlipIdx(slipIdx);
  };

  const handleSelectSlipStrategy = (slipIdx: number, nextPresetId: string) => {
    const target = planSlips[slipIdx];
    if (!target) return;
    if (nextPresetId === 'slip-custom') {
      openSlipCustomModal(slipIdx);
      return;
    }
    updateSlip(slipIdx, {
      presetId: nextPresetId,
      customWeights: undefined,
      customEnabled: undefined,
      customParams: undefined,
      customFilterConfig: undefined,
    });
  };

  const closeCustomModal = () => {
    setCustomModalSlipIdx(null);
    setModalDraft(null);
  };

  useBackOverlay(customModalSlipIdx !== null && Boolean(modalDraft), closeCustomModal);
  useBackOverlay(Boolean(numberModalState), () => setNumberModalState(null));

  const applyCustomModal = () => {
    if (customModalSlipIdx === null || !modalDraft) return;
    updateSlip(customModalSlipIdx, {
      presetId: 'slip-custom',
      customWeights: { ...modalDraft.weights },
      customEnabled: { ...modalDraft.enabled },
      customParams: { ...modalDraft.params },
      customFilterConfig: { ...modalDraft.filterConfig },
    });
    closeCustomModal();
  };

  const copyAllTickets = async () => {
    const grouped = new Map<number, GeneratedTicket[]>();
    for (const t of tickets) {
      const slipNo = t.slipIndex ?? Math.floor((t.index - 1) / 5) + 1;
      const arr = grouped.get(slipNo) ?? [];
      arr.push(t);
      grouped.set(slipNo, arr);
    }
    const text = Array.from(grouped.entries())
      .sort(([a], [b]) => a - b)
      .map(([slipNo, list]) => {
        const slipWon = (list.length * 1000).toLocaleString();
        const rows = list
          .map(
            (t) =>
              `  ${t.groupKey ?? t.rowLetter ?? t.index}: ${t.numbers.join(', ')} (${t.setLabel ?? '개별'} · ${t.compositeScore.toFixed(2)}점)`,
          )
          .join('\n');
        return `=== ${slipNo}번째 용지 (${list.length}게임 · ${slipWon}원) ===\n${rows}`;
      })
      .join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      flashToast('용지별 추천 번호가 클립보드에 복사되었습니다.');
    } catch {
      flashToast('클립보드 복사를 사용할 수 없습니다.');
    }
  };

  const goToFinalStep = () => {
    onChangeStep(5);
  };

  const maxComposite = Math.max(...Object.values(evaluation.compositeScores), 1);
  const minComposite = Math.min(...Object.values(evaluation.compositeScores), 0);

  return (
    <div className="stack-md">
      {/* Desktop Wizard Progress Header */}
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
          3단계 · 전략 · 알고리즘 튜닝
        </button>
        <ChevronRight size={14} className="muted" />
        <button
          type="button"
          className={`wizard-step-chip ${step === 4 ? 'active' : step > 4 ? 'done' : ''}`}
          onClick={() => onChangeStep(4)}
        >
          4단계 · 전략 적용/검증
        </button>
        <ChevronRight size={14} className="muted" />
        <button
          type="button"
          className={`wizard-step-chip ${step === 5 ? 'active' : ''}`}
          onClick={() => onChangeStep(5)}
        >
          5단계 · 최종 추천 번호
        </button>
      </div>

      {/* STEP 2: Purchase Plan */}
      {step === 2 && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="step-hero-title">
                <Wallet size={20} color="#38bdf8" /> 2단계: 구매 계획
              </h2>
              <p className="step-hero-desc">
                구매할 용지 장수와 각 용지의 게임 구성(신규·복사)을 정하세요.
              </p>
            </div>
            <span className="tag tag-blue">
              용지 {planSummary.slipCount}장 · 총 {planSummary.totalGames}게임 (
              {planSummary.totalBudget.toLocaleString()}원)
            </span>
          </div>

          <div className="plan-summary-bar">
            <div className="row-wrap" style={{ gap: 8 }}>
              <span style={{ fontWeight: 700, color: '#e2e8f0' }}>
                총 {planSummary.slipCount}장 · {planSummary.totalGames}게임 (
                {planSummary.totalBudget.toLocaleString()}원)
              </span>
              <span className="tag tag-amber">동일 그룹 {planSummary.totalSharedGames}게임</span>
              <span className="tag tag-emerald">단독 {planSummary.totalSingleGames}게임</span>
              <span className="tag tag-blue">고유 조합 {planSummary.totalDistinctCombos}종</span>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={planSlips.length >= MAX_SLIPS}
              onClick={addSlip}
            >
              <Plus size={14} /> 용지 추가 ({planSlips.length}/{MAX_SLIPS})
            </button>
          </div>

          <div className="plan-slips-grid">
            {planSlips.map((slip, sIdx) => {
              const rows = slip.rows;
              const stats = getSlipGroupStats(rows);
              const statByKey = new Map(stats.map((st) => [st.key, st]));
              const nextKey = getNextGroupKey(rows);
              const occSeen = new Map<SlipGroupKey, number>();

              return (
                <div key={slip.id} className="plan-slip">
                  <div className="plan-slip-header">
                    <div className="row-wrap" style={{ gap: 8 }}>
                      <span className="plan-slip-num">{sIdx + 1}</span>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 800, lineHeight: 1.2 }}>
                          로또 6/45 · {sIdx + 1}번째 용지
                        </div>
                        <div style={{ fontSize: 11, opacity: 0.92 }}>
                          구매 {rows.length}게임 · {(rows.length * 1000).toLocaleString()}원
                        </div>
                      </div>
                    </div>
                    <div className="row-wrap" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="plan-slip-icon-btn"
                        title="이 용지 복제"
                        disabled={planSlips.length >= MAX_SLIPS}
                        onClick={() => duplicateSlip(sIdx)}
                        aria-label={`${sIdx + 1}번째 용지 복제`}
                      >
                        <Copy size={13} />
                      </button>
                      <button
                        type="button"
                        className="plan-slip-icon-btn"
                        title={planSlips.length <= 1 ? '최소 1장은 필요합니다' : '이 용지 삭제'}
                        disabled={planSlips.length <= 1}
                        onClick={() => removeSlip(sIdx)}
                        aria-label={`${sIdx + 1}번째 용지 삭제`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  {/* Actual OMR-style 5-row preview with inline Add/Copy actions */}
                  <div className="plan-slip-body">
                    <div className="plan-timing-col" aria-hidden="true">
                      {ROW_LETTERS.map((letter) => (
                        <span key={letter} className="plan-timing-mark" />
                      ))}
                    </div>

                    <div className="plan-omr-rows">
                      {Array.from({ length: MAX_GAMES_PER_SLIP }, (_, rIdx) => {
                        if (rIdx < rows.length) {
                          const groupKey = rows[rIdx];
                          const totalInGroup = statByKey.get(groupKey)?.count ?? 1;
                          const occ = (occSeen.get(groupKey) ?? 0) + 1;
                          occSeen.set(groupKey, occ);

                          return (
                            <div key={rIdx} className={`plan-omr-row group-${groupKey}`}>
                              <span className={`plan-group-chip group-${groupKey}`}>
                                {groupKey}
                              </span>
                              <span className={`plan-row-badge group-${groupKey}`}>
                                {totalInGroup > 1 ? `${groupKey}그룹 ${occ}/${totalInGroup}` : '단독'}
                              </span>
                              <span className="plan-omr-dots" aria-hidden="true">
                                {Array.from({ length: 6 }, (_, d) => (
                                  <span key={d} className="plan-omr-dot" />
                                ))}
                              </span>
                              <span className="plan-row-detail">
                                {totalInGroup > 1 ? '같은 번호' : '신규 번호'}
                              </span>
                              <button
                                type="button"
                                className="plan-row-remove-btn"
                                disabled={rows.length <= 1}
                                onClick={() => removeSlipRow(sIdx, rIdx)}
                                title={
                                  rows.length <= 1
                                    ? '최소 1게임은 있어야 합니다'
                                    : `${rIdx + 1}번째 줄 삭제`
                                }
                                aria-label={`${rIdx + 1}번째 줄 삭제`}
                              >
                                <X size={12} />
                              </button>
                            </div>
                          );
                        }

                        if (rIdx === rows.length) {
                          return (
                            <div key={rIdx} className="plan-omr-row next-slot">
                              {nextKey && (
                                <button
                                  type="button"
                                  className="plan-inline-btn new"
                                  onClick={() => appendSlipRow(sIdx, nextKey)}
                                >
                                  + 신규({nextKey})
                                </button>
                              )}
                              {stats.map((st) => (
                                <button
                                  key={st.key}
                                  type="button"
                                  className={`plan-inline-btn copy group-${st.key}`}
                                  onClick={() => appendSlipRow(sIdx, st.key)}
                                  title={`${st.key}그룹과 동일한 번호를 한 게임 추가`}
                                >
                                  {st.key}복사
                                </button>
                              ))}
                            </div>
                          );
                        }

                        return (
                          <div key={rIdx} className="plan-omr-row empty">
                            <span className="plan-row-empty-text">미구매</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="plan-slip-footer">
                    <span>
                      구성: <strong>{formatSlipGroupsSummary(rows)}</strong>
                    </span>
                    <button
                      type="button"
                      className="slip-clear-btn"
                      disabled={rows.length === 1 && rows[0] === 'A'}
                      onClick={() => updateSlip(sIdx, { rows: ['A'] })}
                    >
                      초기화
                    </button>
                  </div>
                </div>
              );
            })}

            {planSlips.length < MAX_SLIPS && (
              <button type="button" className="plan-add-card" onClick={addSlip}>
                <Plus size={24} />
                <strong>새 로또 용지 추가</strong>
                <span style={{ fontSize: 12 }}>
                  클릭하면 {planSlips.length + 1}번째 용지가 추가됩니다
                </span>
              </button>
            )}
          </div>

          <div className="wizard-footer">
            <button type="button" className="btn" onClick={() => onChangeStep(1)}>
              <ArrowLeft size={16} /> 이전 (1단계)
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onChangeStep(3)}
            >
              다음 (3단계) <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: Strategy & Algorithm Tuning + Unapplied Backtest */}
      {step === 3 && (
        <div className="step2-stack">
          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="step-hero-title">
                  <Sliders size={20} color="#38bdf8" /> 3단계: 전략 · 알고리즘 튜닝
                </h2>
                <p className="step-hero-desc">
                  알고리즘이 참고할 데이터 기간과 비율을 조정하고, 아래 테스트로 검증한 뒤 프리셋으로 저장하세요.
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
                        ? '1단계에서 불운 역전 번호를 마킹해야 사용할 수 있습니다'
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
                        ? '1단계에서 불운 역전 번호를 마킹해야 사용할 수 있습니다'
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
                      overflow: 'hidden',
                    }}
                  >
                    <button
                      type="button"
                      disabled={disabledByPersonal}
                      className="btn btn-sm"
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color:
                          !disabledByPersonal && activePreset === cp.id
                            ? '#6ee7b7'
                            : 'var(--text-primary)',
                      }}
                      title={
                        disabledByPersonal
                          ? '1단계에서 불운 역전 번호를 마킹해야 사용할 수 있습니다'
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
                        display: 'inline-flex',
                        alignItems: 'center',
                      }}
                      title={`${cp.label} 삭제`}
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

          {step1Toast && (
            <div
              style={{
                marginBottom: 12,
                padding: '8px 12px',
                borderRadius: 8,
                background: 'rgba(16, 185, 129, 0.14)',
                border: '1px solid rgba(16, 185, 129, 0.35)',
                color: '#6ee7b7',
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {step1Toast}
            </div>
          )}

          <div className="grid-2">
            {PREDICTOR_LIST.map((pred) => {
              const lockedByStep1 = pred.id === 'personalCondenser' && !hasPersonalMarkings;
              const isOn = !lockedByStep1 && Boolean(effectiveTuningStrategy.enabledMap[pred.id]);
              const weight = lockedByStep1 ? 0 : (effectiveTuningStrategy.weights[pred.id] ?? 0);
              const eff = step2RatioInfo.items.find((i) => i.id === pred.id)?.effectivePct ?? 0;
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
                          : step2RatioInfo.rawSum !== 100 && weight > 0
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
              marginTop: 14,
              padding: '10px 12px',
              borderRadius: 10,
              background: 'var(--bg-surface-2)',
              border: '1px solid var(--border-subtle)',
              justifyContent: 'space-between',
            }}
          >
            <span style={{ fontSize: 12, fontWeight: 600 }}>
              현재 조정한 알고리즘 ON/OFF 및 비율을 나만의 프리셋으로 저장:
            </span>
            <div className="row-wrap">
              <input
                type="text"
                className="input-field"
                style={{ width: 200, padding: '5px 10px', fontSize: 12 }}
                placeholder="프리셋 이름 (예: 내 수렴 50% 전략)"
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveNewPreset();
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-sm btn-emerald"
                disabled={!newPresetName.trim()}
                onClick={handleSaveNewPreset}
              >
                <Plus size={14} /> 사용자 프리셋 추가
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
            mode="tuning"
            isPremium={isPremium}
            allDraws={allDraws}
            includeBonus={includeBonus}
            periodPreset={predictPeriodPreset}
            weights={weights}
            enabledMap={enabledMap}
            activePreset={activePreset}
            customPresets={customPresets}
            params={params}
            filterConfig={filterConfig}
            personalInput={personalInput}
            manualPickHistory={manualPickHistory}
            purchasePlan={purchasePlan}
            resolvedDefaultSlipPresetId={resolvedDefaultSlipPresetId}
            onSelectSlipStrategy={handleSelectSlipStrategy}
            onOpenSlipCustomModal={openSlipCustomModal}
            onOpenSlipNumberModal={(slipIdx, tab) => setNumberModalState({ slipIdx, tab })}
            onToggleSlipAllowDuplicate={(slipIdx, allow) =>
              updateSlip(slipIdx, { allowSameNumbersWithOtherSets: allow })
            }
            onApplyOptimizedStrategies={applyOptimizedStrategies}
            onApplyTunedWeights={onApplyTunedWeights}
          />

          <div className="wizard-footer">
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

      {/* STEP 4: Strategy Application & Validation */}
      {step === 4 && (
        <div className="step2-stack">
          <BacktestTab
            mode="apply"
            isPremium={isPremium}
            allDraws={allDraws}
            includeBonus={includeBonus}
            periodPreset={predictPeriodPreset}
            weights={weights}
            enabledMap={enabledMap}
            activePreset={activePreset}
            customPresets={customPresets}
            params={params}
            filterConfig={filterConfig}
            personalInput={personalInput}
            manualPickHistory={manualPickHistory}
            purchasePlan={purchasePlan}
            resolvedDefaultSlipPresetId={resolvedDefaultSlipPresetId}
            onSelectSlipStrategy={handleSelectSlipStrategy}
            onOpenSlipCustomModal={openSlipCustomModal}
            onOpenSlipNumberModal={(slipIdx, tab) => setNumberModalState({ slipIdx, tab })}
            onToggleSlipAllowDuplicate={(slipIdx, allow) =>
              updateSlip(slipIdx, { allowSameNumbersWithOtherSets: allow })
            }
            onApplyOptimizedStrategies={applyOptimizedStrategies}
            onApplyTunedWeights={onApplyTunedWeights}
          />

          <div className="wizard-footer">
            <button
              type="button"
              className="btn"
              onClick={() => onChangeStep(3)}
            >
              <ArrowLeft size={16} /> 이전 (3단계)
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={goToFinalStep}
            >
              다음 (5단계) <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 1: Personal Intuition Condenser Input (Slip-based up to 5+5=10 games) */}
      {step === 1 && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="step-hero-title">
                <Target size={20} color="#fbbf24" /> 1단계: 불운 역전 마킹 (선택)
              </h2>
              <p className="step-hero-desc">
                직접 고른 번호(픽1·픽2)에서 일부만 남기고 나머지는 통계로 보완합니다. 입력하지
                않으면 <strong>&apos;불운 역전&apos; 알고리즘</strong> 및 해당 알고리즘이 포함된
                전략 프리셋·AI 최적화 기능은 사용할 수 없습니다.
              </p>
            </div>
          </div>

          <div className="step-witty-box">
            <div className="step-witty-quote">
              &ldquo;한 장 사면 1~2개, 또 한 장 사도 1~2개… 왜 내 번호는 한 줄에 안 모일까?&rdquo;
            </div>
            <p className="step-witty-copy">
              이 단계는 그 <strong>불운한 적중 패턴을 역이용하는 기묘한 전략</strong>을 위한 곳입니다.
              1차(픽1)와 2차(픽2) 용지에 평소처럼 번호를 찍어두면, 각 용지에서{' '}
              <strong>딱 1~2개씩만 맞는다 가정하고 한 줄로 합쳐</strong> 나머지 자리를 통계 상위
              번호로 채워드립니다. 특히{' '}
              <strong>내가 자주 구매하지만 잘 당첨되지 않는 번호</strong>를 입력해 두는 것을 권장하며,
              아래 자주 구매 번호 리스트(최대 {MAX_FAVORITE_PICK_SETS}세트)로 저장해 두고 언제든
              불러올 수 있습니다.
            </p>
          </div>

          {step2Notice && (
            <div
              style={{
                marginBottom: 12,
                padding: '8px 12px',
                borderRadius: 9,
                background: 'rgba(245, 158, 11, 0.14)',
                border: '1px solid rgba(245, 158, 11, 0.4)',
                color: '#fde68a',
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {step2Notice}
            </div>
          )}

          <div
            className="row-wrap"
            style={{ marginBottom: 12, justifyContent: 'space-between', gap: 8 }}
          >
            <div className="row-wrap" style={{ gap: 6 }}>
              <button
                type="button"
                className={`btn btn-sm ${paintMode === 'A' ? 'btn-amber' : ''}`}
                onClick={() => switchPaintMode('A')}
              >
                1차 마킹 용지 (픽1 · {gamesA.length}/{MAX_PERSONAL_GAMES_PER_SLIP}게임)
              </button>
              <button
                type="button"
                className={`btn btn-sm ${paintMode === 'B' ? 'btn-primary' : ''}`}
                onClick={() => switchPaintMode('B')}
              >
                2차 후보 용지 (픽2 · {gamesB.length}/{MAX_PERSONAL_GAMES_PER_SLIP}게임)
              </button>
            </div>
            <div className="row-wrap" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm btn-emerald"
                disabled={
                  (gamesA.length === 0 && gamesB.length === 0) ||
                  favoriteSets.length >= MAX_FAVORITE_PICK_SETS
                }
                title={
                  gamesA.length === 0 && gamesB.length === 0
                    ? '픽1 또는 픽2 용지에 최소 1게임을 먼저 추가해 주세요.'
                    : favoriteSets.length >= MAX_FAVORITE_PICK_SETS
                      ? `최대 ${MAX_FAVORITE_PICK_SETS}세트까지만 저장할 수 있습니다.`
                      : '현재 마킹한 번호를 자주 구매 번호 리스트에 저장합니다.'
                }
                onClick={() => {
                  if (gamesA.length === 0 && gamesB.length === 0) return;
                  if (favoriteSets.length >= MAX_FAVORITE_PICK_SETS) return;
                  const resolvedName = `자주 구매 #${favoriteSets.length + 1}`;
                  const cloneGames = (list: PersonalPickGame[]) =>
                    list.map((g) => ({
                      ...g,
                      numbers: [...g.numbers],
                      ...(g.autoNumbers ? { autoNumbers: [...g.autoNumbers] } : {}),
                    }));
                  const newSet: FavoritePersonalPickSet = {
                    id: `fav-${Date.now()}`,
                    name: resolvedName,
                    gamesA: cloneGames(gamesA),
                    gamesB: cloneGames(gamesB),
                    createdAt: new Date().toISOString(),
                  };
                  onChangePersonalInput({
                    ...normalizedPersonal,
                    favoriteSets: [newSet, ...favoriteSets],
                  });
                  flashToast(`'${resolvedName}' 세트를 자주 구매 번호 리스트에 저장했습니다.`);
                }}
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
          </div>

          <div className="grid-2" style={{ alignItems: 'start' }}>
            {/* Left: Single-game OMR marking sheet with Auto / Semi-Auto / Clear */}
            <div>
              <div className="lotto-slip">
                <div className={`lotto-slip-header ${paintMode === 'B' ? 'mode-b' : ''}`}>
                  <div className="row-wrap" style={{ gap: 9 }}>
                    <span className="lotto-slip-badge">{paintMode === 'A' ? '1' : '2'}</span>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 800, lineHeight: 1.2 }}>
                        로또 6/45 ·{' '}
                        {paintMode === 'A' ? '픽1 (1차 마킹 게임 입력)' : '픽2 (2차 후보 게임 입력)'}
                      </div>
                      <div style={{ fontSize: 10, opacity: 0.9 }}>
                        직접 6개 찍거나 아래 반자동·자동을 누르세요
                      </div>
                    </div>
                  </div>
                  <strong style={{ fontSize: 14 }}>{draftNumbers.length}/6</strong>
                </div>

                <div className="lotto-slip-body">
                  <div className="omr-timing-col" aria-hidden="true">
                    {Array.from({ length: 7 }, (_, idx) => (
                      <span key={idx} className="omr-timing-mark" />
                    ))}
                  </div>

                  <div className="omr-grid">
                    {Array.from({ length: 45 }, (_, i) => i + 1).map((num) => {
                      const isMarked = draftNumbers.includes(num);
                      const isAutoMarked = isMarked && draftAutoNumbers.includes(num);

                      const cellClass = isMarked
                        ? isAutoMarked
                          ? 'omr-cell marked-auto'
                          : 'omr-cell marked'
                        : 'omr-cell';

                      return (
                        <button
                          key={num}
                          type="button"
                          className={cellClass}
                          onClick={() => toggleNumberInPicker(num)}
                          aria-pressed={isMarked}
                          title={
                            isAutoMarked
                              ? '보안·물리 난수로 자동 채워진 번호'
                              : undefined
                          }
                        >
                          {num}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="lotto-slip-footer" style={{ flexDirection: 'column', gap: 8 }}>
                  <div
                    className="row-wrap"
                    style={{ width: '100%', justifyContent: 'space-between' }}
                  >
                    <div className="row-wrap" style={{ gap: 5 }}>
                      <button
                        type="button"
                        className="omr-action-btn"
                        onClick={handleDraftAuto}
                        title="보안·물리 난수로 6개 번호를 모두 자동 추첨합니다"
                      >
                        자동 (6개 랜덤)
                      </button>
                      <button
                        type="button"
                        className="omr-action-btn"
                        onClick={handleDraftSemiAuto}
                        title="직접 찍은 번호는 유지하고 빈 자리를 보안·물리 난수로 채웁니다"
                      >
                        반자동 (나머지 랜덤)
                      </button>
                    </div>
                    <button
                      type="button"
                      className="slip-clear-btn"
                      onClick={() => {
                        setDraftNumbers([]);
                        setDraftAutoNumbers([]);
                      }}
                    >
                      비우기
                    </button>
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ width: '100%' }}
                    disabled={
                      draftNumbers.length !== 6 ||
                      (paintMode === 'A' ? gamesA.length : gamesB.length) >=
                        MAX_PERSONAL_GAMES_PER_SLIP
                    }
                    onClick={handleAddDraftGame}
                  >
                    <Plus size={14} />
                    {(paintMode === 'A' ? gamesA.length : gamesB.length) >=
                    MAX_PERSONAL_GAMES_PER_SLIP
                      ? `${paintMode === 'A' ? '픽1' : '픽2'} 용지가 5게임으로 가득 찼습니다`
                      : draftNumbers.length === 6
                        ? `${paintMode === 'A' ? '픽1' : '픽2'} 용지에 게임 추가 (${
                            (paintMode === 'A' ? gamesA.length : gamesB.length) + 1
                          }/5)`
                        : `6개 마킹 시 ${paintMode === 'A' ? '픽1' : '픽2'} 용지에 추가 (${draftNumbers.length}/6)`}
                  </button>
                </div>
              </div>
              <div
                style={{
                  marginTop: 8,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'flex-end',
                }}
              >
                <span
                  className={`tag ${
                    entropyState.source === 'nist-hybrid' ? 'tag-emerald' : 'tag-blue'
                  }`}
                  title={
                    entropyState.source === 'nist-hybrid'
                      ? `NIST 물리 비콘 512bit 펄스(${entropyState.pulseTime ?? ''}) ⊕ OS 하드웨어 CSPRNG 결합`
                      : '로컬 OS 하드웨어 CSPRNG'
                  }
                >
                  <Shield size={11} />
                  {entropyState.source === 'nist-hybrid'
                    ? 'NIST 랜덤 사용'
                    : 'PC 보안 난수 사용'}
                </span>
              </div>
            </div>

            {/* Right: Active Pick Slip (up to 5 games) + Summary + Plan reflection */}
            <div
              className="stack-md"
              style={{
                padding: 14,
                borderRadius: 12,
                background: 'var(--bg-root)',
                border: '1px solid var(--border-subtle)',
                fontSize: 13,
              }}
            >
              <div>
                <div
                  className="row-wrap"
                  style={{ justifyContent: 'space-between', marginBottom: 8 }}
                >
                  <strong>
                    {paintMode === 'A' ? '픽1 (1차 마킹 용지)' : '픽2 (2차 후보 용지)'} ·{' '}
                    {(paintMode === 'A' ? gamesA : gamesB).length}/{MAX_PERSONAL_GAMES_PER_SLIP}
                    게임
                  </strong>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={(paintMode === 'A' ? gamesA : gamesB).length === 0}
                    onClick={() => updateGamesForSlip(paintMode, [])}
                  >
                    이 용지 비우기
                  </button>
                </div>

                <div className="stack-sm">
                  {ROW_LETTERS.map((letter, idx) => {
                    const activeList = paintMode === 'A' ? gamesA : gamesB;
                    const game = activeList[idx];
                    if (!game) {
                      return (
                        <div key={letter} className="pick-slip-row empty">
                          <span className="row-letter-chip">{letter}</span>
                          <span className="muted" style={{ fontSize: 12 }}>
                            비어 있음 — 좌측 용지에서 6개 선택 후 추가
                          </span>
                        </div>
                      );
                    }

                    const fillLabel =
                      game.fillType === 'auto'
                        ? '자동'
                        : game.fillType === 'semi'
                          ? '반자동'
                          : '수동';
                    const fillTagClass =
                      game.fillType === 'auto'
                        ? 'tag-blue'
                        : game.fillType === 'semi'
                          ? 'tag-emerald'
                          : 'tag-amber';
                    const autoNumSet = new Set(game.autoNumbers ?? []);

                    return (
                      <div key={game.id} className="pick-slip-row filled">
                        <div className="row-wrap" style={{ gap: 6 }}>
                          <span className="row-letter-chip">{letter}</span>
                          <span
                            className={`tag ${fillTagClass}`}
                            style={{ fontSize: 10, padding: '1px 6px' }}
                          >
                            {fillLabel}
                          </span>
                          <div className="balls-row" style={{ gap: 4 }}>
                            {game.numbers.map((n) => (
                              <LottoBall
                                key={n}
                                num={n}
                                size="sm"
                                highlight={autoNumSet.has(n)}
                                title={
                                  autoNumSet.has(n)
                                    ? `${n}번 (보안·물리 난수 자동 채움)`
                                    : `${n}번 (수동 선택)`
                                }
                              />
                            ))}
                          </div>
                        </div>

                        <div className="row-wrap" style={{ gap: 4 }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: '4px 7px', fontSize: 11 }}
                            disabled={activeList.length >= MAX_PERSONAL_GAMES_PER_SLIP}
                            onClick={() => handleDuplicatePickGame(paintMode, idx)}
                            title="이 게임을 그대로 복사해서 다음 줄에 추가"
                          >
                            <Copy size={12} /> 복사
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: '4px 7px', fontSize: 11 }}
                            onClick={() => handleRemovePickGame(paintMode, idx)}
                            title="이 게임 삭제"
                            aria-label={`${letter}줄 삭제`}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <hr style={{ borderColor: 'var(--border-subtle)', width: '100%', margin: 0 }} />

              <div>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>
                  불운 역전 용지 전체 요약 (픽1 {gamesA.length} + 픽2 {gamesB.length} = 총{' '}
                  {gamesA.length + gamesB.length}/10게임)
                </div>
                <div className="stack-sm" style={{ fontSize: 12 }}>
                  <div>
                    <span className="tag tag-amber">픽1(1차)</span>{' '}
                    {personalFreq.uniqueA.length > 0
                      ? personalFreq.uniqueA
                          .map((n) =>
                            personalFreq.freqA[n] > 1
                              ? `${n}(${personalFreq.freqA[n]}회)`
                              : `${n}`,
                          )
                          .join(', ')
                      : '선택 없음'}
                  </div>
                  <div>
                    <span className="tag tag-blue">픽2(2차)</span>{' '}
                    {personalFreq.uniqueB.length > 0
                      ? personalFreq.uniqueB
                          .map((n) =>
                            personalFreq.freqB[n] > 1
                              ? `${n}(${personalFreq.freqB[n]}회)`
                              : `${n}`,
                          )
                          .join(', ')
                      : '선택 없음'}
                  </div>
                </div>
              </div>

              <div className="row-wrap" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                <span>픽1(1차)에서 몇 개가 맞는다고 가정할까요?</span>
                <div className="row-wrap">
                  <NumericInput
                    className="input-field"
                    style={{ width: 46, padding: '3px 4px', textAlign: 'center' }}
                    min={1}
                    max={4}
                    value={normalizedPersonal.pickMinA}
                    defaultValue={1}
                    onChangeValue={(v) => {
                      onChangePersonalInput({
                        ...normalizedPersonal,
                        pickMinA: v,
                        pickMaxA: Math.max(v, normalizedPersonal.pickMaxA),
                      });
                    }}
                  />
                  <span>~</span>
                  <NumericInput
                    className="input-field"
                    style={{ width: 46, padding: '3px 4px', textAlign: 'center' }}
                    min={normalizedPersonal.pickMinA}
                    max={4}
                    value={normalizedPersonal.pickMaxA}
                    defaultValue={Math.max(normalizedPersonal.pickMinA, 2)}
                    onChangeValue={(v) => {
                      onChangePersonalInput({ ...normalizedPersonal, pickMaxA: v });
                    }}
                  />
                  <span className="muted">개</span>
                </div>
              </div>

              <div className="row-wrap" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                <span>픽2(2차)에서 몇 개가 맞는다고 가정할까요?</span>
                <div className="row-wrap">
                  <NumericInput
                    className="input-field"
                    style={{ width: 46, padding: '3px 4px', textAlign: 'center' }}
                    min={0}
                    max={4}
                    value={normalizedPersonal.pickMinB}
                    defaultValue={0}
                    onChangeValue={(v) => {
                      onChangePersonalInput({
                        ...normalizedPersonal,
                        pickMinB: v,
                        pickMaxB: Math.max(v, normalizedPersonal.pickMaxB),
                      });
                    }}
                  />
                  <span>~</span>
                  <NumericInput
                    className="input-field"
                    style={{ width: 46, padding: '3px 4px', textAlign: 'center' }}
                    min={normalizedPersonal.pickMinB}
                    max={4}
                    value={normalizedPersonal.pickMaxB}
                    defaultValue={Math.max(normalizedPersonal.pickMinB, 2)}
                    onChangeValue={(v) => {
                      onChangePersonalInput({ ...normalizedPersonal, pickMaxB: v });
                    }}
                  />
                  <span className="muted">개</span>
                </div>
              </div>

              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setDraftNumbers([]);
                    setDraftAutoNumbers([]);
                    onChangePersonalInput({
                      ...normalizedPersonal,
                      gamesA: [],
                      gamesB: [],
                      groupA: [],
                      groupB: [],
                      excluded: [],
                    });
                  }}
                >
                  전체 초기화
                </button>
              </div>
            </div>
          </div>

          <div className="wizard-footer">
            <span className="muted" style={{ fontSize: 12 }}>
              입력하지 않고 넘어가도 다음 단계에서 통계 전략만으로 번호를 뽑을 수 있으며, 이후
              단계에서 &apos;불운 역전&apos; 알고리즘 및 관련 프리셋은 비활성화됩니다.
            </span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onChangeStep(2)}
            >
              다음 (2단계) <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 5: Final Recommended Tickets */}
      {step === 5 && (
        <div className="stack-md">
          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="step-hero-title">
                  <Sparkles size={20} color="#22d3ee" /> 5단계: {nextRound}회차 최종 추천 번호
                  <span className="tag tag-emerald">최고점 순위 조합</span>
                </h2>
                <p className="step-hero-desc">
                  4단계에서 지정한 용지별 전략 기준으로 계산된 최종 추천 번호입니다.
                </p>
              </div>
            </div>

            {toastMsg && (
              <div
                style={{
                  marginBottom: 12,
                  padding: '9px 13px',
                  borderRadius: 9,
                  background: 'rgba(16, 185, 129, 0.14)',
                  border: '1px solid rgba(16, 185, 129, 0.35)',
                  color: '#6ee7b7',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                {toastMsg}
              </div>
            )}

            {(() => {
              const slipGroups = Array.from(
                tickets
                  .reduce((map, t) => {
                    const slipNo = t.slipIndex ?? Math.floor((t.index - 1) / 5) + 1;
                    const arr = map.get(slipNo) ?? [];
                    arr.push(t);
                    map.set(slipNo, arr);
                    return map;
                  }, new Map<number, GeneratedTicket[]>())
                  .entries(),
              ).sort(([a], [b]) => a - b);

              return (
                <>
                  <div
                    className="helper-box"
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '8px 12px',
                      marginBottom: 12,
                      fontSize: 12,
                    }}
                  >
                    <span>
                      구매 안내: 총 <strong>{tickets.length}게임</strong> ·{' '}
                      <strong>{(tickets.length * 1000).toLocaleString()}원</strong> (용지{' '}
                      <strong>{slipGroups.length}장</strong>) — 같은 그룹 이름(<strong>A·B…</strong>)끼리는
                      동일한 번호입니다. 위에서부터 순서대로 마킹하세요.
                    </span>
                  </div>

                  <div className="slips-grid">
                    {slipGroups.map(([slipNo, slipTickets]) => {
                      const slipStrategy = slipTickets[0]?.strategyLabel;
                      const slipRows = slipTickets.map(
                        (t, idx) => t.groupKey ?? t.rowLetter ?? ROW_LETTERS[idx],
                      );
                      const slipGroupDesc = formatSlipGroupsSummary(slipRows);
                      return (
                        <div key={slipNo} className="result-slip-card">
                          <div className="result-slip-head">
                            <div className="row-wrap" style={{ gap: 6 }}>
                              <strong style={{ fontSize: 13, color: '#fde68a' }}>
                                {slipNo}번째 용지 ({slipTickets.length}게임 ·{' '}
                                {(slipTickets.length * 1000).toLocaleString()}원)
                              </strong>
                              <span className="muted" style={{ fontSize: 11 }}>
                                {slipGroupDesc}
                              </span>
                            </div>
                            {slipStrategy && (
                              <span className="tag tag-blue" style={{ fontSize: 10 }}>
                                {slipStrategy}
                              </span>
                            )}
                          </div>

                          {slipTickets.map((t, idx) => {
                            const gk = t.groupKey ?? t.rowLetter ?? ROW_LETTERS[idx];
                            const isShared = Boolean(t.setLabel && t.setLabel.includes('그룹'));
                            return (
                              <div
                                key={t.index}
                                className={`result-slip-row group-row-${gk} ${
                                  isShared ? 'condensed' : ''
                                }`}
                                title={`${t.summary} · 합계 ${t.sum} · 홀짝 ${t.oddCount}:${6 - t.oddCount} · 분산도(AC) ${t.ac}`}
                              >
                                <div className="row-wrap" style={{ gap: 6, flexShrink: 0 }}>
                                  <span className={`row-letter-chip group-chip-${gk}`}>{gk}</span>
                                  <span
                                    className={`tag group-tag-${gk}`}
                                    style={{ fontSize: 10, padding: '2px 6px' }}
                                  >
                                    {t.setLabel ?? `${gk} 단독`}
                                  </span>
                                </div>

                                <div className="balls-row" style={{ gap: 5 }}>
                                  {t.numbers.map((num) => (
                                    <LottoBall
                                      key={num}
                                      num={num}
                                      size="sm"
                                      source={
                                        t.mode === 'condensed'
                                          ? t.sources[num]
                                          : t.sources[num] === 'FIXED'
                                            ? 'FIXED'
                                            : undefined
                                      }
                                    />
                                  ))}
                                </div>

                                <span
                                  className="muted"
                                  style={{ fontSize: 11, fontWeight: 700, flexShrink: 0 }}
                                >
                                  {t.compositeScore.toFixed(2)}점
                                </span>
                              </div>
                            );
                          })}

                          {slipTickets.length < 5 && (
                            <div
                              className="muted"
                              style={{
                                fontSize: 11,
                                textAlign: 'right',
                                paddingTop: 2,
                              }}
                            >
                              나머지 {5 - slipTickets.length}줄 미구매
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              );
            })()}

            <div className="wizard-footer">
              <button
                type="button"
                className="btn"
                onClick={() => onChangeStep(4)}
              >
                <ArrowLeft size={16} /> 이전 (4단계)
              </button>
              <div className="row-wrap">
                <button type="button" className="btn" onClick={copyAllTickets}>
                  <Copy size={14} /> 조합 복사
                </button>
                <button
                  type="button"
                  className="btn btn-emerald"
                  onClick={() => {
                    onSaveTickets((savedCount) => {
                      const hasManual =
                        personalInput.groupA.length > 0 || personalInput.groupB.length > 0;
                      const partialText =
                        savedCount < tickets.length ? ` (${savedCount}게임만 저장)` : '';
                      flashToast(
                        hasManual
                          ? `${nextRound}회차 추천 조합이 저장되었고${partialText}, 불운 역전 마킹 번호도 정보 메뉴 통계에 자동 기록되었습니다.`
                          : `${nextRound}회차 추천 조합이 결과 메뉴 저장함에 보관되었습니다.${partialText}`,
                      );
                    });
                  }}
                >
                  <BookmarkPlus size={14} /> 구매 번호로 저장
                </button>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header" style={{ marginBottom: showScoreBoard ? 14 : 0 }}>
              <div>
                <h2 className="card-title">1~45번 알고리즘 종합 점수 자세히 보기</h2>
                <p className="card-subtitle">
                  각 번호가 5개 알고리즘에서 몇 점을 받아 조합되었는지 확인하고 싶을 때 펼쳐보세요.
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
              <>
                <div className="heatmap-grid">
                  {Array.from({ length: 45 }, (_, i) => i + 1).map((num) => {
                    const score = evaluation.compositeScores[num] ?? 50;
                    const ratio =
                      maxComposite > minComposite
                        ? (score - minComposite) / (maxComposite - minComposite)
                        : 0.5;
                    const bgAlpha = (0.06 + ratio * 0.34).toFixed(2);
                    const isSelected = selectedNum === num;
                    const rank = evaluation.topNumbers.indexOf(num) + 1;

                    return (
                      <button
                        key={num}
                        type="button"
                        className={`heatmap-cell ${isSelected ? 'selected' : ''}`}
                        style={{ background: `rgba(59, 130, 246, ${bgAlpha})` }}
                        onClick={() => setSelectedNum(num)}
                      >
                        <div style={{ fontWeight: 800, fontSize: 13 }}>{num}</div>
                        <div style={{ fontSize: 11, color: '#93c5fd', fontWeight: 700 }}>
                          {score.toFixed(0)}점
                        </div>
                        <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>#{rank}</div>
                      </button>
                    );
                  })}
                </div>

                <div
                  style={{
                    marginTop: 14,
                    padding: 13,
                    borderRadius: 10,
                    background: 'var(--bg-surface-2)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div
                    className="row-wrap"
                    style={{ justifyContent: 'space-between', marginBottom: 8 }}
                  >
                    <div className="row-wrap">
                      <LottoBall num={selectedNum} size="md" />
                      <strong>{selectedNum}번 알고리즘별 상세 기여도</strong>
                    </div>
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#38bdf8' }}>
                      종합 {evaluation.compositeScores[selectedNum]?.toFixed(1)}점 (전체{' '}
                      {evaluation.topNumbers.indexOf(selectedNum) + 1}위)
                    </span>
                  </div>

                  <div className="stack-sm">
                    {PREDICTOR_LIST.map((pred) => {
                      const subScore = evaluation.breakdown[selectedNum]?.[pred.id] ?? 0;
                      const reason = evaluation.results[pred.id]?.reasons[selectedNum] ?? '';
                      return (
                        <div key={pred.id} style={{ fontSize: 12 }}>
                          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                            <span>
                              <strong>{pred.shortName}</strong>{' '}
                              <span className="muted">
                                (가중치 {enabledMap[pred.id] ? `${weights[pred.id]}%` : 'OFF'})
                              </span>
                            </span>
                            <strong>{subScore.toFixed(1)}점</strong>
                          </div>
                          <div
                            style={{
                              height: 6,
                              borderRadius: 999,
                              background: 'var(--bg-root)',
                              overflow: 'hidden',
                              margin: '4px 0',
                            }}
                          >
                            <div
                              style={{
                                width: `${Math.min(100, Math.max(0, subScore))}%`,
                                height: '100%',
                                background: enabledMap[pred.id] ? '#3b82f6' : '#475569',
                              }}
                            />
                          </div>
                          <div className="muted">{reason}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Per-Slip Custom Strategy Overlay Modal */}
      {customModalSlipIdx !== null && planSlips[customModalSlipIdx] && modalDraft && (
        <StrategyEditorModal
          title={`${customModalSlipIdx + 1}번째 용지 커스텀 전략 설정`}
          subtitle="이 용지에만 적용할 알고리즘 ON/OFF, 가중치 비율, 고급 설정을 즉석에서 조정하세요."
          draft={modalDraft}
          convergedWindow={convergedWindow}
          customPresets={customPresets}
          onChangeDraft={setModalDraft}
          onSaveAsPreset={(label, w, e) => onAddCustomPreset(label, w, e)}
          onCancel={closeCustomModal}
          onApply={applyCustomModal}
        />
      )}

      {numberModalState && planSlips[numberModalState.slipIdx] && (
        <SlipNumberModal
          isOpen
          slipIndex={numberModalState.slipIdx}
          initialTab={numberModalState.tab}
          fixedNumbers={planSlips[numberModalState.slipIdx].fixedNumbers ?? []}
          excludedNumbers={planSlips[numberModalState.slipIdx].excludedNumbers ?? []}
          onCancel={() => setNumberModalState(null)}
          onApply={(fixedNumbers, excludedNumbers) => {
            updateSlip(numberModalState.slipIdx, {
              fixedNumbers,
              excludedNumbers,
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
                  현재 마킹된 번호를 리스트에 저장 (픽1 {gamesA.length}게임 · 픽2 {gamesB.length}게임)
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
                      (gamesA.length === 0 && gamesB.length === 0) ||
                      favoriteSets.length >= MAX_FAVORITE_PICK_SETS
                    }
                    onClick={() => {
                      if (gamesA.length === 0 && gamesB.length === 0) return;
                      if (favoriteSets.length >= MAX_FAVORITE_PICK_SETS) return;
                      const resolvedName =
                        favoriteDraftName.trim() || `자주 구매 #${favoriteSets.length + 1}`;
                      const cloneGames = (list: PersonalPickGame[]) =>
                        list.map((g) => ({
                          ...g,
                          numbers: [...g.numbers],
                          ...(g.autoNumbers ? { autoNumbers: [...g.autoNumbers] } : {}),
                        }));
                      const newSet: FavoritePersonalPickSet = {
                        id: `fav-${Date.now()}`,
                        name: resolvedName,
                        gamesA: cloneGames(gamesA),
                        gamesB: cloneGames(gamesB),
                        createdAt: new Date().toISOString(),
                      };
                      onChangePersonalInput({
                        ...normalizedPersonal,
                        favoriteSets: [newSet, ...favoriteSets],
                      });
                      setFavoriteDraftName('');
                      flashToast(`'${resolvedName}' 세트를 자주 구매 번호 리스트에 저장했습니다.`);
                    }}
                  >
                    <BookmarkPlus size={13} /> 현재 번호 저장
                  </button>
                </div>
                {favoriteSets.length >= MAX_FAVORITE_PICK_SETS && (
                  <div className="muted" style={{ fontSize: 11.5, color: '#fda4af' }}>
                    최대 {MAX_FAVORITE_PICK_SETS}세트까지 저장할 수 있습니다. 기존 세트를 삭제한 후
                    새로 저장해 주세요.
                  </div>
                )}
              </div>

              {favoriteSets.length === 0 ? (
                <div className="muted" style={{ padding: '18px 8px', textAlign: 'center', fontSize: 12.5 }}>
                  아직 저장된 자주 구매 번호 세트가 없습니다.
                  <br />
                  1차(픽1) 또는 2차(픽2) 용지에 번호를 마킹한 뒤 위에서 저장해 보세요.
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
                                    ...normalizedPersonal,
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
                                픽1 {fav.gamesA.length}게임
                              </span>
                              <span className="tag tag-blue" style={{ fontSize: 10.5 }}>
                                픽2 {fav.gamesB.length}게임
                              </span>
                            </div>
                          )}

                          {!isEditing && (
                            <div className="row-wrap" style={{ gap: 5 }}>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => {
                                  const cloneGames = (list: PersonalPickGame[]) =>
                                    list.map((g) => ({
                                      ...g,
                                      numbers: [...g.numbers],
                                      ...(g.autoNumbers ? { autoNumbers: [...g.autoNumbers] } : {}),
                                    }));
                                  const nextA = cloneGames(fav.gamesA);
                                  const nextB = cloneGames(fav.gamesB);
                                  onChangePersonalInput({
                                    ...normalizedPersonal,
                                    gamesA: nextA,
                                    gamesB: nextB,
                                    groupA: extractUniqueNumbersFromGames(nextA),
                                    groupB: extractUniqueNumbersFromGames(nextB),
                                  });
                                  setDraftNumbers([]);
                                  setDraftAutoNumbers([]);
                                  setFavoriteModalOpen(false);
                                  flashToast(`'${fav.name}' 자주 구매 번호를 불러왔습니다.`);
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
                                    ...normalizedPersonal,
                                    favoriteSets: favoriteSets.filter((item) => item.id !== fav.id),
                                  });
                                  flashToast(`'${fav.name}' 세트를 삭제했습니다.`);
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
                                픽1-{gIdx + 1}
                              </span>
                              <div className="balls-row" style={{ gap: 4 }}>
                                {g.numbers.map((n) => (
                                  <LottoBall key={n} num={n} size="sm" />
                                ))}
                              </div>
                            </div>
                          ))}
                          {fav.gamesB.map((g, gIdx) => (
                            <div key={`b-${g.id}-${gIdx}`} className="row-wrap" style={{ gap: 6 }}>
                              <span className="muted" style={{ minWidth: 34 }}>
                                픽2-{gIdx + 1}
                              </span>
                              <div className="balls-row" style={{ gap: 4 }}>
                                {g.numbers.map((n) => (
                                  <LottoBall key={n} num={n} size="sm" />
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="strategy-modal-footer">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setFavoriteModalOpen(false);
                  setEditingFavId(null);
                }}
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
