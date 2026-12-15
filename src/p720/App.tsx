import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookmarkCheck,
  Download,
  History,
  Lock,
  LogIn,
  Menu,
  Sparkles,
  Target,
  TrendingUp,
  UserCircle2,
  X,
} from 'lucide-react';
import { AppSwitcher } from '../components/AppSwitcher';
import { AuthGatePanel } from '../components/AuthGatePanel';
import { LOTTO_PREDICT_STEPS, MobileStepNavigator } from '../components/MobileStepNavigator';
import { StepSwipeArea } from '../components/StepSwipeArea';
import { NumericInput } from '../components/NumericInput';
import { NoticeModal } from '../components/NoticeModal';
import { PwaInstallGuideModal } from '../components/PwaInstallGuideModal';
import { RightMenuDrawer } from '../components/RightMenuDrawer';
import {
  fetchAuthMe,
  logoutAccount,
  openAuthPortalModal,
  preloadAuthPortalAssets,
  syncCsrfToken,
  type AuthMePayload,
  type AuthPortalTab,
  type AuthUser,
} from '../services/authClient';
import { installAppBackGuard, useBackOverlay } from '../utils/backNavigation';
import {
  consumeInstallQueryFlag,
  detectMobileInstallEnv,
  openInExternalBrowser,
  type BeforeInstallPromptEvent,
  type MobileInstallEnv,
} from '../utils/pwaInstall';
import {
  evaluateComposite,
  PREDICTOR_PRESETS,
  stripPersonalCondenser,
} from './algorithms/registry';
import {
  generatePensionTickets,
  type SlotEvaluationInput,
} from './algorithms/ticketGenerator';
import { analyzeConvergence } from './analytics/convergence';
import { computeAllSlotFrequencies, filterDrawsByPeriod } from './analytics/frequency';
import { analyzePersonalLuck } from './analytics/personalLuck';
import { ConvergenceTab } from './components/ConvergenceTab';
import { HistoryTab } from './components/HistoryTab';
import { PersonalLuckTab } from './components/PersonalLuckTab';
import { PredictorTab, type PredictStep } from './components/PredictorTab';
import { SavedTab } from './components/SavedTab';
import { useAutoDrawSync } from '../hooks/useAutoDrawSync';
import { P720_DRAW_SCHEDULE } from '../utils/drawFreshness';
import {
  AuthRequiredError,
  fetchDraws,
  fetchPhysicalEntropy,
  fetchUserState,
  saveUserState,
  syncDrawsNow,
  type EntropyPayload,
} from './services/dataClient';
import type {
  CustomPreset,
  DrawsPayload,
  GeneratedPensionTicket,
  PensionAlgorithmParams,
  PensionUserState,
  PeriodFilter,
  PeriodPreset,
  PredictorEnabledMap,
  PredictorWeights,
} from './types/p720';
import { DEFAULT_PENSION_FILTER } from './utils/pensionRules';
import { DEFAULT_PERSONAL_INPUT, normalizePersonalInput } from './utils/personalInput';
import { DEFAULT_PURCHASE_PLAN, normalizePurchasePlan } from './utils/purchasePlan';
import {
  MAX_SHEETS_PER_ROUND,
  SHEET_PRICE_WON,
  countSavedSheets,
  countSheets,
  fitTicketsToSheetLimit,
  removeTicketsFromSets,
  setHasWinningTicket,
  type SaveTicketsResult,
} from './utils/savedTickets';
import { applyReplacement, markTicketSoldOut, suggestSoldOutReplacements } from './utils/soldOutReplace';

const PREDICT_STEP_ORDER = [1, 2, 3, 4] as const;

type TopMenu = 'info' | 'predict' | 'results';
type InfoSubMenu = 'convergence' | 'history' | 'luck';

const DEFAULT_WEIGHTS: PredictorWeights = {
  meanReversion: 35,
  gapHazard: 25,
  emaMomentum: 15,
  markovSynergy: 15,
  metaAdaptive: 0,
  personalCondenser: 10,
};

const DEFAULT_ENABLED: PredictorEnabledMap = {
  meanReversion: true,
  gapHazard: true,
  emaMomentum: true,
  markovSynergy: true,
  metaAdaptive: false,
  personalCondenser: true,
};

/** 최종 번호 생성의 상위권 버퍼(자리별 점수 폭 대비 비율). 0이면 항상 최고점 숫자만 쓴다. */
const FINAL_TICKET_TOP_BUFFER = 0.25;
const NO_OVERRIDES: Record<number, GeneratedPensionTicket> = {};

const DEFAULT_PARAMS: PensionAlgorithmParams = {
  tolerancePct: 2.5,
  convergenceWindowOverride: null,
  emaHalfLife: 12,
  markovBlend: 0.7,
};

const PERIOD_OPTIONS: { id: PeriodPreset; label: string }[] = [
  { id: '3m', label: '최근 3개월' },
  { id: '6m', label: '최근 6개월' },
  { id: '1y', label: '최근 1년' },
  { id: '3y', label: '최근 3년' },
  { id: 'all', label: '전체' },
  { id: 'custom', label: '직접 지정' },
];

function createDefaultUserState(): PensionUserState {
  return {
    savedTickets: [],
    manualPickHistory: [],
    customPresets: [],
    activePreset: 'balanced',
    weights: { ...DEFAULT_WEIGHTS },
    enabledMap: { ...DEFAULT_ENABLED },
    params: { ...DEFAULT_PARAMS },
    filterConfig: { ...DEFAULT_PENSION_FILTER },
    personalInput: {
      ...DEFAULT_PERSONAL_INPUT,
      excludedByPos: [[], [], [], [], [], []],
      excludedGroups: [],
      gamesA: [],
      gamesB: [],
    },
    purchasePlan: { slots: [{ ...DEFAULT_PURCHASE_PLAN.slots[0] }] },
  };
}

function isRouteProtected(menu: TopMenu, infoSub: InfoSubMenu): boolean {
  if (menu === 'predict' || menu === 'results') return true;
  if (menu === 'info' && infoSub === 'luck') return true;
  return false;
}

const App: React.FC = () => {
  const [drawsPayload, setDrawsPayload] = useState<DrawsPayload | null>(null);
  const [userState, setUserState] = useState<PensionUserState>(createDefaultUserState);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);

  const [installEnv] = useState<MobileInstallEnv>(() => detectMobileInstallEnv());
  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installBannerDismissed, setInstallBannerDismissed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('p720_pwa_banner_dismissed') === '1';
    } catch {
      return false;
    }
  });
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const [noticeModalOpen, setNoticeModalOpen] = useState(false);
  const [exitToastVisible, setExitToastVisible] = useState(false);
  const [saveLimitModal, setSaveLimitModal] = useState<{
    mode: 'full' | 'partial';
    round: number;
    existingSheets: number;
    requestedSheets: number;
    remainingSheets: number;
    savableCombos: number;
    savableSheets: number;
    onConfirm?: () => void;
  } | null>(null);

  useBackOverlay(Boolean(saveLimitModal), () => setSaveLimitModal(null));

  const [topMenu, setTopMenu] = useState<TopMenu>('info');
  const [infoSub, setInfoSub] = useState<InfoSubMenu>('convergence');
  const [predictStep, setPredictStep] = useState<PredictStep>(1);

  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>({ preset: '1y' });
  const [predictPeriodPreset, setPredictPeriodPreset] = useState<Exclude<PeriodPreset, 'custom'>>(
    () => {
      try {
        const saved = window.localStorage.getItem('lottopgc_p720_predict_period_preset');
        if (saved === '3m' || saved === '6m' || saved === '1y' || saved === '3y' || saved === 'all') {
          return saved;
        }
      } catch {
        // ignore
      }
      return '1y';
    },
  );
  useEffect(() => {
    try {
      window.localStorage.setItem('lottopgc_p720_predict_period_preset', predictPeriodPreset);
    } catch {
      // ignore
    }
  }, [predictPeriodPreset]);
  const [includeBonus, setIncludeBonus] = useState(false);
  const [regenCounter, setRegenCounter] = useState(0);
  const [entropyState, setEntropyState] = useState<EntropyPayload>({
    source: 'local-hw',
    nistHex: null,
    pulseTime: null,
  });

  const saveSeqRef = useRef(0);

  const applyAuthenticatedUserState = useCallback(async () => {
    const state = await fetchUserState();
    setUserState({
      ...createDefaultUserState(),
      ...state,
      weights: { ...DEFAULT_WEIGHTS, ...(state.weights || {}) },
      enabledMap: { ...DEFAULT_ENABLED, ...(state.enabledMap || {}) },
      params: { ...DEFAULT_PARAMS, ...(state.params || {}) },
      filterConfig: { ...DEFAULT_PENSION_FILTER, ...(state.filterConfig || {}) },
      personalInput: normalizePersonalInput(state.personalInput),
      purchasePlan: normalizePurchasePlan(state.purchasePlan),
      customPresets: Array.isArray(state.customPresets) ? state.customPresets : [],
      savedTickets: Array.isArray(state.savedTickets) ? state.savedTickets : [],
      manualPickHistory: Array.isArray(state.manualPickHistory) ? state.manualPickHistory : [],
    });
  }, []);

  const clearAuthenticatedState = useCallback(() => {
    setAuthUser(null);
    setIsAdmin(false);
    setUserState(createDefaultUserState());
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [drawsRes, meRes] = await Promise.allSettled([fetchDraws(), fetchAuthMe()]);
        if (!active) return;

        if (drawsRes.status === 'fulfilled') {
          setDrawsPayload(drawsRes.value);
        } else {
          setErrorMsg(
            drawsRes.reason instanceof Error
              ? drawsRes.reason.message
              : '초기 추첨 데이터 로드 실패',
          );
        }

        if (meRes.status === 'fulfilled') {
          const me = meRes.value;
          syncCsrfToken(me.csrfToken);
          if (me.authenticated && me.user) {
            setAuthUser(me.user);
            setIsAdmin(Boolean(me.isAdmin));
            try {
              await applyAuthenticatedUserState();
            } catch {
              // ignore initial user state load error
            }
          } else {
            clearAuthenticatedState();
          }
        }
      } finally {
        if (active) {
          setLoading(false);
          setAuthLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [applyAuthenticatedUserState, clearAuthenticatedState]);

  useEffect(() => {
    const t = window.setTimeout(() => preloadAuthPortalAssets(), 600);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (consumeInstallQueryFlag() && !installEnv.isStandalone) {
      setInstallGuideOpen(true);
    }
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setDeferredInstallPrompt(null);
      setInstallGuideOpen(false);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [installEnv.isStandalone]);

  useEffect(() => {
    let toastTimer: number | null = null;
    const uninstall = installAppBackGuard(() => {
      setExitToastVisible(true);
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        setExitToastVisible(false);
        toastTimer = null;
      }, 2000);
    });
    return () => {
      uninstall();
      if (toastTimer !== null) window.clearTimeout(toastTimer);
    };
  }, []);

  const refreshPhysicalEntropy = useCallback(() => {
    if (!authUser) return;
    fetchPhysicalEntropy().then((ent) => setEntropyState(ent));
  }, [authUser]);

  useEffect(() => {
    if (authUser && topMenu === 'predict' && predictStep === 4) {
      refreshPhysicalEntropy();
    }
  }, [authUser, topMenu, predictStep, regenCounter, refreshPhysicalEntropy]);

  const persistUserState = useCallback(
    (next: PensionUserState) => {
      setUserState(next);
      if (!authUser) return;
      const mySeq = ++saveSeqRef.current;
      saveUserState(next).catch((err) => {
        if (err instanceof AuthRequiredError) {
          clearAuthenticatedState();
          return;
        }
        if (mySeq === saveSeqRef.current) {
          setErrorMsg(err instanceof Error ? err.message : '상태 저장 실패');
        }
      });
    },
    [authUser, clearAuthenticatedState],
  );

  const handleAuthSuccess = useCallback(
    async (me: AuthMePayload) => {
      syncCsrfToken(me.csrfToken);
      if (me.authenticated && me.user) {
        setAuthUser(me.user);
        setIsAdmin(Boolean(me.isAdmin));
        setErrorMsg(null);
        try {
          await applyAuthenticatedUserState();
        } catch {
          // keep default state
        }
      } else {
        clearAuthenticatedState();
      }
    },
    [applyAuthenticatedUserState, clearAuthenticatedState],
  );

  const handleLogout = useCallback(async () => {
    try {
      const me = await logoutAccount();
      syncCsrfToken(me.csrfToken);
    } catch {
      // clear local state anyway
    }
    clearAuthenticatedState();
    setTopMenu('info');
    setInfoSub('convergence');
  }, [clearAuthenticatedState]);

  const openAuthModal = useCallback(
    (tab: AuthPortalTab = 'login') => {
      void openAuthPortalModal({
        mode: 'auth',
        tab,
        onAuthChange: (me) => void handleAuthSuccess(me),
      });
    },
    [handleAuthSuccess],
  );

  const openAccountModal = useCallback(
    (tab: AuthPortalTab = 'info') => {
      void openAuthPortalModal({
        mode: 'account',
        tab,
        onAuthChange: (me) => void handleAuthSuccess(me),
      });
    },
    [handleAuthSuccess],
  );

  useAutoDrawSync({
    ready: drawsPayload !== null,
    latestRound: drawsPayload?.latestRound ?? 0,
    schedule: P720_DRAW_SCHEDULE,
    sync: syncDrawsNow,
    refetch: fetchDraws,
    onPayload: setDrawsPayload,
    onBusy: setSyncing,
    onResult: (notice, error) => {
      if (error) setErrorMsg(error);
      else if (notice) {
        setErrorMsg(null);
        setSyncNotice(notice);
      }
    },
  });

  const handleSyncNow = async () => {
    if (syncing) return;
    setSyncing(true);
    setErrorMsg(null);
    setSyncNotice(null);
    try {
      const prevLatest = drawsPayload?.latestRound ?? 0;
      const payload = await syncDrawsNow();
      setDrawsPayload(payload);
      if (payload.latestRound > prevLatest) {
        setSyncNotice(`최신 ${payload.latestRound}회차까지 동기화되었습니다.`);
      } else {
        setSyncNotice(`이미 최신 회차(${payload.latestRound}회)입니다.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '동기화 중 오류 발생');
    } finally {
      setSyncing(false);
    }
  };

  const allDraws = drawsPayload?.draws ?? [];
  const latestRound = drawsPayload?.latestRound ?? 0;
  const nextRound = latestRound + 1;

  const filteredDraws = useMemo(
    () => filterDrawsByPeriod(allDraws, periodFilter),
    [allDraws, periodFilter],
  );

  const predictFilteredDraws = useMemo(
    () => filterDrawsByPeriod(allDraws, { preset: predictPeriodPreset }),
    [allDraws, predictPeriodPreset],
  );

  const slotFrequencies = useMemo(
    () => computeAllSlotFrequencies(filteredDraws, includeBonus, allDraws),
    [filteredDraws, includeBonus, allDraws],
  );

  const params = useMemo(
    () => ({ ...DEFAULT_PARAMS, ...(userState.params || {}) }),
    [userState.params],
  );
  const enabledMap = useMemo(
    () => ({ ...DEFAULT_ENABLED, ...(userState.enabledMap || {}) }),
    [userState.enabledMap],
  );
  const filterConfig = useMemo(
    () => ({ ...DEFAULT_PENSION_FILTER, ...(userState.filterConfig || {}) }),
    [userState.filterConfig],
  );

  const convergence = useMemo(
    () =>
      analyzeConvergence(
        allDraws,
        includeBonus,
        params.tolerancePct,
        params.convergenceWindowOverride,
      ),
    [allDraws, includeBonus, params.tolerancePct, params.convergenceWindowOverride],
  );

  const personalLuck = useMemo(
    () => analyzePersonalLuck(userState.manualPickHistory, allDraws),
    [userState.manualPickHistory, allDraws],
  );

  const hasPersonalMarkings = useMemo(() => {
    const norm = normalizePersonalInput(userState.personalInput);
    return norm.gamesA.length > 0 || norm.gamesB.length > 0;
  }, [userState.personalInput]);

  const effectiveRootStrategy = useMemo(
    () =>
      hasPersonalMarkings
        ? { weights: userState.weights, enabledMap }
        : stripPersonalCondenser(userState.weights, enabledMap),
    [hasPersonalMarkings, userState.weights, enabledMap],
  );

  const evaluation = useMemo(
    () =>
      evaluateComposite(
        {
          allDraws,
          filteredDraws: predictFilteredDraws,
          includeBonus,
          convergence,
          personalInput: userState.personalInput,
          personalLuck,
          params,
        },
        effectiveRootStrategy.weights,
        effectiveRootStrategy.enabledMap,
      ),
    [allDraws, predictFilteredDraws, includeBonus, convergence, userState.personalInput, personalLuck, params, effectiveRootStrategy],
  );

  const generatedTickets = useMemo(() => {
    if (allDraws.length === 0) return [];
    const plan = normalizePurchasePlan(userState.purchasePlan);
    const currentPresetLabel =
      PREDICTOR_PRESETS.find((p) => p.id === userState.activePreset)?.label ||
      userState.customPresets.find((cp) => cp.id === userState.activePreset)?.label ||
      '사용자 맞춤 복합';

    const strategy: SlotEvaluationInput = {
      evaluation,
      strategyLabel: currentPresetLabel,
      usePersonalPicks: Boolean(
        effectiveRootStrategy.enabledMap.personalCondenser &&
          (effectiveRootStrategy.weights.personalCondenser ?? 0) > 0,
      ),
      filterConfig,
      weights: effectiveRootStrategy.weights,
      enabledMap: effectiveRootStrategy.enabledMap,
    };

    return generatePensionTickets(
      evaluation,
      { ...userState.personalInput, enabled: true },
      filterConfig,
      {
      samplingMode: 'top',
      // 최종 번호만: 점수 상위권(자리별 점수 폭의 25% 안)에서 무작위로 골라 새로 뽑을 때마다 번호가 달라진다.
      // 백테스트·자동 전략 찾기는 버퍼 없이 계산한다.
      topBuffer: FINAL_TICKET_TOP_BUFFER,
      nistHex: entropyState.nistHex,
      drawsForSynergy: allDraws,
      includeBonus,
      purchasePlan: plan,
      strategy,
      personalLuck,
    });
    // regenCounter triggers fresh CSPRNG + NIST XOR draw when user clicks regenerate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    allDraws,
    predictFilteredDraws,
    includeBonus,
    convergence,
    userState.personalInput,
    userState.purchasePlan,
    userState.weights,
    userState.activePreset,
    userState.customPresets,
    enabledMap,
    params,
    filterConfig,
    evaluation,
    personalLuck,
    entropyState.nistHex,
    regenCounter,
  ]);

  // 4단계 매진 교체: 새로 뽑거나 계획·전략이 바뀌어 번호가 다시 만들어지면 교체는 사라진다.
  const [overrideState, setOverrideState] = useState<{
    base: typeof generatedTickets;
    map: Record<number, GeneratedPensionTicket>;
  }>({ base: generatedTickets, map: {} });
  const activeOverrides = overrideState.base === generatedTickets ? overrideState.map : NO_OVERRIDES;
  const displayTickets = useMemo(
    () => generatedTickets.map((t) => activeOverrides[t.index] ?? t),
    [generatedTickets, activeOverrides],
  );

  const setOverride = (ticket: GeneratedPensionTicket) =>
    setOverrideState((prev) => ({
      base: generatedTickets,
      map: { ...(prev.base === generatedTickets ? prev.map : {}), [ticket.index]: ticket },
    }));

  const soldOutUsePersonal = Boolean(
    effectiveRootStrategy.enabledMap.personalCondenser &&
      (effectiveRootStrategy.weights.personalCondenser ?? 0) > 0,
  );

  const suggestReplacementsFor = (
    target: GeneratedPensionTicket,
    tickets: GeneratedPensionTicket[],
    plan: ReturnType<typeof normalizePurchasePlan>,
    otherTickets: GeneratedPensionTicket[],
    count: number,
    extraExcludeKeys: string[],
  ) =>
    suggestSoldOutReplacements({
      target,
      tickets,
      otherTickets,
      plan,
      evaluation,
      weights: effectiveRootStrategy.weights,
      enabledMap: effectiveRootStrategy.enabledMap,
      personalInput: userState.personalInput,
      usePersonalPicks: soldOutUsePersonal,
      filterConfig,
      drawsForSynergy: allDraws,
      includeBonus,
      extraExcludeDigits: extraExcludeKeys,
      count,
    });

  const roundOtherTickets = (round: number, exceptSetId?: string) =>
    userState.savedTickets
      .filter((s) => s.targetRound === round && s.id !== exceptSetId)
      .flatMap((s) => s.tickets);

  const handleSelectPreset = (presetId: string) => {
    const builtIn = PREDICTOR_PRESETS.find((p) => p.id === presetId);
    if (builtIn) {
      persistUserState({
        ...userState,
        activePreset: presetId,
        weights: { ...builtIn.weights },
        enabledMap: { ...builtIn.enabled },
      });
      return;
    }
    const custom = userState.customPresets.find((cp) => cp.id === presetId);
    if (custom) {
      persistUserState({
        ...userState,
        activePreset: presetId,
        weights: { ...custom.weights },
        enabledMap: { ...custom.enabled },
      });
    }
  };

  const handleAddCustomPreset = (
    label: string,
    w?: PredictorWeights,
    e?: PredictorEnabledMap,
  ) => {
    const newPreset: CustomPreset = {
      id: `custom-${Date.now()}`,
      label,
      weights: { ...(w ?? userState.weights) },
      enabled: { ...(e ?? enabledMap) },
      createdAt: new Date().toISOString(),
    };
    persistUserState({
      ...userState,
      activePreset: newPreset.id,
      customPresets: [newPreset, ...userState.customPresets].slice(0, 30),
    });
  };

  const handleDeleteCustomPreset = (presetId: string) => {
    const nextList = userState.customPresets.filter((cp) => cp.id !== presetId);
    persistUserState({
      ...userState,
      activePreset: userState.activePreset === presetId ? 'balanced' : userState.activePreset,
      customPresets: nextList,
    });
  };

  const handleApplyTunedWeights = (
    nextWeights: PredictorWeights,
    nextEnabled: PredictorEnabledMap,
    presetLabel?: string,
  ) => {
    const cleanWeights = { ...nextWeights };
    const cleanEnabled = { ...nextEnabled };
    const trimmed = presetLabel?.trim();
    if (trimmed) {
      const newPreset: CustomPreset = {
        id: `custom-${Date.now()}`,
        label: trimmed,
        weights: cleanWeights,
        enabled: cleanEnabled,
        createdAt: new Date().toISOString(),
      };
      persistUserState({
        ...userState,
        activePreset: newPreset.id,
        weights: cleanWeights,
        enabledMap: cleanEnabled,
        customPresets: [newPreset, ...userState.customPresets].slice(0, 30),
      });
    } else {
      persistUserState({
        ...userState,
        activePreset: 'custom',
        weights: cleanWeights,
        enabledMap: cleanEnabled,
      });
    }
  };

  const executeSaveTickets = (
    ticketsToSave: typeof generatedTickets,
    onSaved?: (result: SaveTicketsResult) => void,
  ) => {
    if (ticketsToSave.length === 0) return;
    const presetLabel =
      PREDICTOR_PRESETS.find((p) => p.id === userState.activePreset)?.label ||
      userState.customPresets.find((cp) => cp.id === userState.activePreset)?.label ||
      '사용자 맞춤 복합';

    const newSet = {
      id: `p720-set-${Date.now()}`,
      createdAt: new Date().toISOString(),
      targetRound: nextRound,
      presetName: presetLabel,
      purchasePlan: normalizePurchasePlan(userState.purchasePlan),
      tickets: ticketsToSave,
    };

    const normPersonal = normalizePersonalInput(userState.personalInput);
    let nextHistory = userState.manualPickHistory;
    if (normPersonal.gamesA.length > 0 || normPersonal.gamesB.length > 0) {
      const aKey = normPersonal.gamesA.map((g) => `${g.group ?? 'x'}:${g.digits.join('')}`).join('|');
      const bKey = normPersonal.gamesB.map((g) => `${g.group ?? 'x'}:${g.digits.join('')}`).join('|');
      const dup = nextHistory.some((rec) => {
        if (rec.targetRound !== nextRound) return false;
        const rA = rec.gamesA.map((g) => `${g.group ?? 'x'}:${g.digits.join('')}`).join('|');
        const rB = rec.gamesB.map((g) => `${g.group ?? 'x'}:${g.digits.join('')}`).join('|');
        return rA === aKey && rB === bKey;
      });
      if (!dup) {
        nextHistory = [
          {
            id: `p720-pick-${Date.now()}`,
            createdAt: new Date().toISOString(),
            targetRound: nextRound,
            gamesA: normPersonal.gamesA,
            gamesB: normPersonal.gamesB,
          },
          ...nextHistory,
        ];
      }
    }

    persistUserState({
      ...userState,
      savedTickets: [newSet, ...userState.savedTickets],
      manualPickHistory: nextHistory,
    });
    onSaved?.({ savedCombos: ticketsToSave.length, savedSheets: countSheets(ticketsToSave) });
  };

  const handleSaveTickets = (onSaved?: (result: SaveTicketsResult) => void) => {
    const existingSheets = countSavedSheets(userState.savedTickets, nextRound);
    const remainingSheets = Math.max(0, MAX_SHEETS_PER_ROUND - existingSheets);
    const requestedSheets = countSheets(displayTickets);
    const fit = fitTicketsToSheetLimit(displayTickets, remainingSheets);

    if (fit.tickets.length === 0) {
      setSaveLimitModal({
        mode: 'full',
        round: nextRound,
        existingSheets,
        requestedSheets,
        remainingSheets,
        savableCombos: 0,
        savableSheets: 0,
      });
      return;
    }

    if (fit.tickets.length < displayTickets.length) {
      setSaveLimitModal({
        mode: 'partial',
        round: nextRound,
        existingSheets,
        requestedSheets,
        remainingSheets,
        savableCombos: fit.tickets.length,
        savableSheets: fit.sheets,
        onConfirm: () => executeSaveTickets(fit.tickets, onSaved),
      });
      return;
    }

    executeSaveTickets(displayTickets, onSaved);
  };

  const showMobileInstallUi = installEnv.isMobile && !installEnv.isStandalone;
  const blockedNow = !authUser && isRouteProtected(topMenu, infoSub);

  const getBlockedCopy = (): { title: string; desc: string } => {
    if (topMenu === 'info' && infoSub === 'luck') {
      return {
        title: '내 직감 적중 통계 (로그인 필요)',
        desc: '내가 마킹한 1·2차 직감 픽과 자리별 적중 통계는 계정별로 분리 저장됩니다.',
      };
    }
    if (topMenu === 'predict') {
      return {
        title: '번호 뽑기 1~4단계 (로그인 필요)',
        desc: '불운 역전 마킹, 세트 구매 계획, 알고리즘 조합 및 추천 번호 저장은 로그인 후 이용 가능합니다.',
      };
    }
    return {
      title: '저장된 번호 확인 & 자동 채점 (로그인 필요)',
      desc: '저장한 번호 세트와 당첨 결과 자동 채점을 확인하려면 로그인해 주세요.',
    };
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-row">
          <div className="brand-area">
            <div className="brand-logo p720" aria-label="720 PGC">
              <span className="brand-logo-top">720</span>
              <span className="brand-logo-bottom">PGC</span>
            </div>
            <div>
              <AppSwitcher currentApp="720pgc" />
              <div className="brand-sub">
                {drawsPayload ? (
                  <span
                    className={`status-pill ${
                      drawsPayload.source === 'dhlottery' ? 'real' : 'seed'
                    }`}
                  >
                    {drawsPayload.source === 'dhlottery'
                      ? `동행복권 실데이터 (1~${drawsPayload.latestRound}회)`
                      : `오프라인 시드 (${drawsPayload.draws.length}회)`}
                  </span>
                ) : (
                  <span>데이터 불러오는 중...</span>
                )}
              </div>
            </div>
          </div>

          <nav className="top-nav" aria-label="상단 대메뉴">
            <button
              type="button"
              className={`top-nav-btn ${topMenu === 'info' ? 'active' : ''}`}
              onClick={() => setTopMenu('info')}
            >
              <BarChart3 size={16} /> 정보 분석
            </button>
            <button
              type="button"
              className={`top-nav-btn ${topMenu === 'predict' ? 'active' : ''}`}
              onClick={() => setTopMenu('predict')}
            >
              <Sparkles size={16} /> 번호 뽑기
              {!authUser && <Lock size={13} aria-label="로그인 필요" />}
            </button>
            <button
              type="button"
              className={`top-nav-btn ${topMenu === 'results' ? 'active' : ''}`}
              onClick={() => setTopMenu('results')}
            >
              <BookmarkCheck size={16} /> 결과 확인{authUser ? ` (${userState.savedTickets.length})` : ''}
              {!authUser && <Lock size={13} aria-label="로그인 필요" />}
            </button>
          </nav>

          <div className="header-controls">
            {!authLoading && (
              <>
                {authUser ? (
                  <button
                    type="button"
                    id="btn-open-account"
                    className="btn header-icon-btn"
                    onClick={() => openAccountModal('info')}
                    title={`내 정보 (${authUser.email})`}
                    aria-label="내 정보"
                  >
                    <UserCircle2 size={19} />
                  </button>
                ) : (
                  <button
                    type="button"
                    id="btn-open-login"
                    className="btn btn-emerald btn-sm"
                    onClick={() => openAuthModal('login')}
                  >
                    <LogIn size={15} /> 로그인
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              id="btn-right-menu"
              className="btn header-icon-btn"
              onClick={() => setRightDrawerOpen(true)}
              aria-label="메뉴 열기"
              aria-expanded={rightDrawerOpen}
              title="메뉴"
            >
              <Menu size={19} />
            </button>
          </div>
        </div>
      </header>

      <div className="workspace-body">
        {topMenu === 'predict' && (
          <MobileStepNavigator
            step={predictStep}
            steps={LOTTO_PREDICT_STEPS}
            onChangeStep={(next) => setPredictStep(Math.min(4, next) as PredictStep)}
          />
        )}
        <aside className="sidebar">
          <div className={`sidebar-card ${topMenu === 'predict' ? 'sidebar-card-predict-steps' : ''}`}>
            <div className="sidebar-section-title">
              {topMenu === 'info'
                ? '정보 분석 메뉴'
                : topMenu === 'predict'
                  ? '번호 뽑기 단계'
                  : '결과 확인 메뉴'}
            </div>

            {topMenu === 'info' && (
              <div className="sidebar-menu">
                <button
                  type="button"
                  className={`sidebar-item ${infoSub === 'convergence' ? 'active' : ''}`}
                  onClick={() => setInfoSub('convergence')}
                >
                  <TrendingUp size={16} />
                  <span>수렴 주기 · 슬롯 분석</span>
                </button>
                <button
                  type="button"
                  className={`sidebar-item ${infoSub === 'history' ? 'active' : ''}`}
                  onClick={() => setInfoSub('history')}
                >
                  <History size={16} />
                  <span>당첨 번호 이력</span>
                </button>
                <button
                  type="button"
                  className={`sidebar-item ${infoSub === 'luck' ? 'active' : ''}`}
                  onClick={() => setInfoSub('luck')}
                >
                  <Target size={16} />
                  <span>내 직감 적중 통계</span>
                  {!authUser && <Lock size={13} style={{ marginLeft: 'auto', opacity: 0.75 }} />}
                </button>
              </div>
            )}

            {topMenu === 'predict' && (
              <div className="sidebar-menu">
                {([1, 2, 3, 4] as PredictStep[]).map((st) => {
                  const labels: Record<PredictStep, string> = {
                    1: '불운 역전 마킹 (선택)',
                    2: '구매 계획',
                    3: '전략 · 검증',
                    4: '최종 추천 번호',
                  };
                  return (
                    <button
                      key={st}
                      type="button"
                      className={`sidebar-item ${
                        predictStep === st ? 'active' : predictStep > st ? 'done' : ''
                      }`}
                      onClick={() => setPredictStep(st)}
                    >
                      <span className="step-badge">{st}</span>
                      <span>{labels[st]}</span>
                      {!authUser && <Lock size={13} style={{ marginLeft: 'auto', opacity: 0.75 }} />}
                    </button>
                  );
                })}
              </div>
            )}

            {topMenu === 'results' && (
              <div className="sidebar-menu">
                <button
                  type="button"
                  className="sidebar-item active"
                  onClick={() => setTopMenu('results')}
                >
                  <BookmarkCheck size={16} />
                  <span>저장된 번호 확인</span>
                  {!authUser && <Lock size={13} style={{ marginLeft: 'auto', opacity: 0.75 }} />}
                </button>
              </div>
            )}
          </div>

          <div className="sidebar-card stack-sm">
            <div className="sidebar-section-title" style={{ marginBottom: 4 }}>
              분석 기준 설정
            </div>
            {topMenu === 'info' && (
              <>
                <div style={{ fontSize: 12 }} className="muted">
                  조회 구간: <strong>{filteredDraws.length}회차</strong>
                  {filteredDraws.length > 0
                    ? ` (${filteredDraws[0].round}~${filteredDraws[filteredDraws.length - 1].round}회)`
                    : ''}
                </div>

                <div className="sidebar-period-grid">
                  {PERIOD_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`period-btn ${periodFilter.preset === opt.id ? 'active' : ''}`}
                      style={{
                        border: '1px solid var(--border-subtle)',
                        background:
                          periodFilter.preset === opt.id ? 'var(--accent-blue)' : 'var(--bg-root)',
                        color: periodFilter.preset === opt.id ? '#fff' : 'var(--text-secondary)',
                      }}
                      onClick={() => setPeriodFilter((prev) => ({ ...prev, preset: opt.id }))}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {periodFilter.preset === 'custom' && (
                  <div className="row-wrap" style={{ fontSize: 12, marginTop: 4 }}>
                    <NumericInput
                      className="input-field"
                      style={{ width: 68, padding: '4px 6px', textAlign: 'center' }}
                      min={1}
                      max={latestRound || 1000}
                      value={periodFilter.startRound ?? 1}
                      defaultValue={1}
                      onChangeValue={(val) =>
                        setPeriodFilter((prev) => ({
                          ...prev,
                          startRound: val,
                        }))
                      }
                    />
                    <span>~</span>
                    <NumericInput
                      className="input-field"
                      style={{ width: 68, padding: '4px 6px', textAlign: 'center' }}
                      min={1}
                      max={latestRound || 1000}
                      value={periodFilter.endRound ?? latestRound}
                      defaultValue={latestRound}
                      onChangeValue={(val) =>
                        setPeriodFilter((prev) => ({
                          ...prev,
                          endRound: val,
                        }))
                      }
                    />
                    <span>회</span>
                  </div>
                )}
              </>
            )}

            <label
              className={`toggle-chip ${includeBonus ? 'active' : ''}`}
              style={{ justifyContent: 'space-between', marginTop: 4 }}
            >
              <span>보너스 6자리 포함</span>
              <input
                type="checkbox"
                checked={includeBonus}
                onChange={(e) => setIncludeBonus(e.target.checked)}
              />
            </label>
          </div>
        </aside>

        <main className="main-container">
          {(errorMsg || drawsPayload?.warning) && (
            <div className="banner-warn">
              <span>{errorMsg || drawsPayload?.warning}</span>
              <button type="button" className="btn btn-sm" onClick={handleSyncNow}>
                다시 동기화
              </button>
            </div>
          )}
          {syncNotice && (
            <div className="banner-info">
              <span>{syncNotice}</span>
              <button type="button" className="btn btn-sm" onClick={() => setSyncNotice(null)}>
                확인
              </button>
            </div>
          )}

          {loading ? (
            <div className="card" style={{ textAlign: 'center', padding: 48 }}>
              <Activity size={24} style={{ marginBottom: 8, color: '#38bdf8' }} />
              <div>연금복권 720+ 추첨 이력을 불러오고 슬롯 수렴 주기를 계산 중입니다...</div>
            </div>
          ) : blockedNow ? (
            <AuthGatePanel
              featureTitle={getBlockedCopy().title}
              featureDescription={getBlockedCopy().desc}
              onAuthSuccess={handleAuthSuccess}
              onOpenRegister={() => openAuthModal('register')}
              onOpenReset={() => openAuthModal('reset')}
            />
          ) : (
            <>
              {topMenu === 'info' && infoSub === 'history' && (
                <HistoryTab filteredDraws={filteredDraws} includeBonus={includeBonus} />
              )}
              {topMenu === 'info' && infoSub === 'convergence' && (
                <ConvergenceTab
                  filteredDraws={filteredDraws}
                  slotFrequencies={slotFrequencies}
                  convergence={convergence}
                  tolerancePct={params.tolerancePct}
                  onChangeTolerance={(val) =>
                    persistUserState({ ...userState, params: { ...params, tolerancePct: val } })
                  }
                  includeBonus={includeBonus}
                />
              )}
              {topMenu === 'info' && infoSub === 'luck' && authUser && (
                <PersonalLuckTab
                  allDraws={allDraws}
                  manualPickHistory={userState.manualPickHistory}
                  onDeleteManualPick={(id) =>
                    persistUserState({
                      ...userState,
                      manualPickHistory: userState.manualPickHistory.filter((r) => r.id !== id),
                    })
                  }
                />
              )}

              {topMenu === 'predict' && authUser && (
                <StepSwipeArea
                  step={predictStep}
                  steps={PREDICT_STEP_ORDER}
                  onChangeStep={setPredictStep}
                >
                  <PredictorTab
                    step={predictStep}
                    onChangeStep={setPredictStep}
                    isPremium={Boolean(authUser.isPremium)}
                    allDraws={allDraws}
                    includeBonus={includeBonus}
                    predictPeriodPreset={predictPeriodPreset}
                    onChangePredictPeriodPreset={setPredictPeriodPreset}
                    weights={userState.weights}
                    enabledMap={enabledMap}
                    activePreset={userState.activePreset}
                    customPresets={userState.customPresets}
                    params={params}
                    personalInput={userState.personalInput}
                    manualPickHistory={userState.manualPickHistory}
                    purchasePlan={userState.purchasePlan}
                    filterConfig={filterConfig}
                    evaluation={evaluation}
                    tickets={displayTickets}
                    nextRound={nextRound}
                    convergedWindow={convergence.convergedWindow}
                    entropyState={entropyState}
                    onSelectPreset={handleSelectPreset}
                    onAddCustomPreset={handleAddCustomPreset}
                    onDeleteCustomPreset={handleDeleteCustomPreset}
                    onChangeWeight={(id, val) =>
                      persistUserState({
                        ...userState,
                        activePreset: 'custom',
                        weights: { ...userState.weights, [id]: val },
                      })
                    }
                    onTogglePredictor={(id) =>
                      persistUserState({
                        ...userState,
                        activePreset: 'custom',
                        enabledMap: { ...enabledMap, [id]: !enabledMap[id] },
                      })
                    }
                    onApplyTunedWeights={handleApplyTunedWeights}
                    onChangeParams={(next) => persistUserState({ ...userState, params: next })}
                    onChangePersonalInput={(next) =>
                      persistUserState({ ...userState, personalInput: next })
                    }
                    onChangePurchasePlan={(next) =>
                      persistUserState({ ...userState, purchasePlan: next })
                    }
                    onChangeFilterConfig={(next) =>
                      persistUserState({ ...userState, filterConfig: next })
                    }
                    onRegenerateTickets={() => setRegenCounter((c) => c + 1)}
                    onSaveTickets={handleSaveTickets}
                    onSuggestReplacements={(ticket, count, extra) =>
                      suggestReplacementsFor(
                        ticket,
                        displayTickets,
                        normalizePurchasePlan(userState.purchasePlan),
                        roundOtherTickets(nextRound),
                        count,
                        extra,
                      )
                    }
                    onReplaceTicket={(ticketIndex, candidate) => {
                      const t = displayTickets.find((x) => x.index === ticketIndex);
                      if (t) setOverride(applyReplacement(t, candidate));
                    }}
                    onMarkTicketSoldOut={(ticketIndex, key) => {
                      const t = displayTickets.find((x) => x.index === ticketIndex);
                      if (t) setOverride(markTicketSoldOut(t, key));
                    }}
                  />
                </StepSwipeArea>
              )}

              {topMenu === 'results' && authUser && (
                <SavedTab
                  allDraws={allDraws}
                  savedTickets={userState.savedTickets}
                  onSuggestReplacements={(set, ticket, count, extra) =>
                    suggestReplacementsFor(
                      ticket,
                      set.tickets,
                      normalizePurchasePlan(set.purchasePlan ?? userState.purchasePlan),
                      roundOtherTickets(set.targetRound, set.id),
                      count,
                      extra,
                    )
                  }
                  onUpdateTicketSet={(updatedSet) =>
                    persistUserState({
                      ...userState,
                      savedTickets: userState.savedTickets.map((s) =>
                        s.id === updatedSet.id ? updatedSet : s,
                      ),
                    })
                  }
                  onDeleteTickets={(selection) => {
                    const { sets, removedCombos } = removeTicketsFromSets(
                      userState.savedTickets,
                      selection,
                      allDraws,
                    );
                    if (removedCombos === 0) return;
                    persistUserState({ ...userState, savedTickets: sets });
                  }}
                  onDeleteTicketSet={(id) => {
                    const target = userState.savedTickets.find((s) => s.id === id);
                    if (target) {
                      const actual = allDraws.find((d) => d.round === target.targetRound);
                      if (setHasWinningTicket(target, actual)) return;
                    }
                    persistUserState({
                      ...userState,
                      savedTickets: userState.savedTickets.filter((s) => s.id !== id),
                    });
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>

      <RightMenuDrawer
        isOpen={rightDrawerOpen}
        user={authUser}
        isAdmin={isAdmin}
        syncing={syncing}
        showInstallShortcut={showMobileInstallUi}
        onClose={() => setRightDrawerOpen(false)}
        onOpenMyInfo={() => openAccountModal('info')}
        onOpenAuth={(tab) => openAuthModal(tab)}
        onLogout={() => void handleLogout()}
        onSyncNow={() => void handleSyncNow()}
        onInstallShortcut={() => setInstallGuideOpen(true)}
        onOpenNotices={() => setNoticeModalOpen(true)}
      />

      <NoticeModal
        isOpen={noticeModalOpen}
        onClose={() => setNoticeModalOpen(false)}
      />

      {showMobileInstallUi && !installBannerDismissed && (
        <div className="pwa-install-banner" role="region" aria-label="홈 화면 바로가기 설치">
          <div className="pwa-install-banner-info">
            <img src="/720pgc/icon-192.png" alt="" className="pwa-install-banner-icon" />
            <div style={{ minWidth: 0 }}>
              <div className="pwa-install-banner-title">720PGC 바로가기</div>
              <div className="pwa-install-banner-sub">홈 화면에 아이콘을 추가해 앱처럼 실행</div>
            </div>
          </div>
          <div className="row-wrap" style={{ gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              id="btn-mobile-install-banner"
              className="btn btn-sm btn-primary"
              onClick={() => setInstallGuideOpen(true)}
            >
              <Download size={13} /> 설치하기
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setInstallBannerDismissed(true);
                try {
                  window.localStorage.setItem('p720_pwa_banner_dismissed', '1');
                } catch {
                  // ignore
                }
              }}
              aria-label="설치 배너 닫기"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      <PwaInstallGuideModal
        isOpen={installGuideOpen}
        env={installEnv}
        canNativePrompt={Boolean(deferredInstallPrompt)}
        appName="720PGC"
        iconSrc="/720pgc/icon-192.png"
        onNativeInstall={() => {
          if (deferredInstallPrompt) {
            void deferredInstallPrompt.prompt().then(() => setDeferredInstallPrompt(null));
          }
        }}
        onOpenExternal={() => {
          openInExternalBrowser(installEnv);
        }}
        onDismissForever={() => {
          setInstallBannerDismissed(true);
          try {
            window.localStorage.setItem('p720_pwa_banner_dismissed', '1');
          } catch {
            // ignore
          }
          setInstallGuideOpen(false);
        }}
        onClose={() => setInstallGuideOpen(false)}
      />

      {saveLimitModal && (
        <div
          className="strategy-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="회차당 구매 한도 안내"
          onClick={() => setSaveLimitModal(null)}
        >
          <div
            className="strategy-modal-card"
            style={{ width: 'min(460px, 100%)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="strategy-modal-header">
              <div className="row-wrap" style={{ gap: 8 }}>
                <AlertTriangle size={17} color="#f59e0b" />
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>
                  {saveLimitModal.mode === 'full'
                    ? '회차당 최대 구매 한도 초과'
                    : '구매 한도 초과 · 가능 수량만 저장'}
                </h3>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSaveLimitModal(null)}
                aria-label="구매 한도 안내 창 닫기"
              >
                <X size={14} />
              </button>
            </div>
            <div className="strategy-modal-body" style={{ fontSize: 13 }}>
              <div>
                연금복권은 한 회차에 최대{' '}
                <strong>
                  {MAX_SHEETS_PER_ROUND}장({(MAX_SHEETS_PER_ROUND * SHEET_PRICE_WON).toLocaleString()}원)
                </strong>
                까지만 구매 번호로 저장할 수 있습니다.
              </div>
              {saveLimitModal.mode === 'full' ? (
                <div className="muted" style={{ fontSize: 12.5 }}>
                  현재 <strong>{saveLimitModal.round}회차</strong> 추첨 대기 중인 구매 번호가 이미{' '}
                  <strong>{saveLimitModal.existingSheets}장</strong>(
                  {(saveLimitModal.existingSheets * SHEET_PRICE_WON).toLocaleString()}원) 저장되어
                  있어
                  {saveLimitModal.remainingSheets > 0
                    ? ` 남은 ${saveLimitModal.remainingSheets}장 안에는 다음 조합(세트는 5장 단위)을 담을 수 없습니다.`
                    : ' 더 이상 추가 저장할 수 없습니다.'}
                </div>
              ) : (
                <div className="muted" style={{ fontSize: 12.5 }}>
                  현재 <strong>{saveLimitModal.round}회차</strong> 추첨 대기 중인 번호가{' '}
                  <strong>{saveLimitModal.existingSheets}장</strong>(
                  {(saveLimitModal.existingSheets * SHEET_PRICE_WON).toLocaleString()}원) 있어, 요청하신{' '}
                  <strong>{saveLimitModal.requestedSheets}장</strong> 중 앞쪽{' '}
                  <strong style={{ color: '#6ee7b7' }}>
                    {saveLimitModal.savableCombos}조합 · {saveLimitModal.savableSheets}장(
                    {(saveLimitModal.savableSheets * SHEET_PRICE_WON).toLocaleString()}원)
                  </strong>
                  만 구매 번호로 저장합니다. 5조 세트는 나누지 않고 한 조합 단위로 저장합니다. 진행하시겠습니까?
                </div>
              )}
            </div>
            <div className="strategy-modal-footer">
              {saveLimitModal.mode === 'full' ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setSaveLimitModal(null)}
                >
                  확인
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setSaveLimitModal(null)}
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    className="btn btn-emerald btn-sm"
                    onClick={() => {
                      const confirmFn = saveLimitModal.onConfirm;
                      setSaveLimitModal(null);
                      confirmFn?.();
                    }}
                  >
                    {saveLimitModal.savableSheets}장만 저장
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {exitToastVisible && (
        <div className="app-exit-toast" role="status" aria-live="polite">
          뒤로가기 버튼을 한 번 더 누르면 종료됩니다.
        </div>
      )}
    </div>
  );
};

export default App;
