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
import {
  completeEnabledMap,
  completePredictorWeights,
  evaluateComposite,
  PREDICTOR_PRESETS,
  stripPersonalCondenser,
  usesPersonalCondenser,
} from './algorithms/registry';
import { generateTickets } from './algorithms/ticketGenerator';
import { analyzeConvergence } from './analytics/convergence';
import {
  computeNumberFrequencies,
  filterDrawsByPeriod,
  getTheoreticalProbability,
} from './analytics/frequency';
import { analyzePersonalLuck } from './analytics/personalLuck';
import { AppSwitcher } from './components/AppSwitcher';
import { AuthGatePanel } from './components/AuthGatePanel';
import { ConvergenceTab } from './components/ConvergenceTab';
import { HistoryTab } from './components/HistoryTab';
import { PersonalLuckTab } from './components/PersonalLuckTab';
import { LOTTO_PREDICT_STEPS, MobileStepNavigator } from './components/MobileStepNavigator';
import { StepSwipeArea } from './components/StepSwipeArea';
import { NumericInput } from './components/NumericInput';
import { NoticeModal } from './components/NoticeModal';
import { PredictorTab, type PredictStep } from './components/PredictorTab';
import { PwaInstallGuideModal } from './components/PwaInstallGuideModal';
import { RightMenuDrawer } from './components/RightMenuDrawer';
import { SavedTab } from './components/SavedTab';
import {
  fetchAuthMe,
  logoutAccount,
  openAuthPortalModal,
  preloadAuthPortalAssets,
  syncCsrfToken,
  type AuthMePayload,
  type AuthPortalTab,
  type AuthUser,
} from './services/authClient';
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
  AlgorithmParams,
  CombinationFilterConfig,
  DrawsPayload,
  PeriodFilter,
  PeriodPreset,
  PredictorEnabledMap,
  PredictorId,
  PredictorWeights,
  UserState,
  TunedApplyOptions,
} from './types/lotto';
import {
  installAppBackGuard,
  registerBackOverlay,
  useBackOverlay,
} from './utils/backNavigation';
import { DEFAULT_COMBINATION_FILTER, evaluateMatchRank } from './utils/combinatorics';
import { removeTicketsFromSets } from './utils/savedTicketEdit';
import {
  DEFAULT_PERSONAL_INPUT,
  getPersonalNumberFrequencies,
  normalizePersonalInput,
} from './utils/personalInput';
import {
  DEFAULT_PURCHASE_PLAN,
  groupTicketsBySlip,
  ensureArrangement,
  withAutoPoolSize,
  normalizePurchasePlan,
  resetSlipStrategies,
} from './utils/purchasePlan';
import { DEFAULT_PARAMS } from './utils/defaults';
import { applySnapshotToPlan, type StrategySnapshot } from './utils/strategySnapshot';
import { useArrangementMetric } from './hooks/useArrangementMetric';
import { useAutoDrawSync } from './hooks/useAutoDrawSync';
import { LOTTO_DRAW_SCHEDULE } from './utils/drawFreshness';
import { migrateLoadedUserState } from './utils/userStateMigration';
import {
  consumeInstallQueryFlag,
  detectMobileInstallEnv,
  openInExternalBrowser,
  type BeforeInstallPromptEvent,
  type MobileInstallEnv,
} from './utils/pwaInstall';

const PREDICT_STEP_ORDER = [1, 2, 3, 4] as const;

type TopMenu = 'info' | 'predict' | 'results';
type InfoSubMenu = 'convergence' | 'history' | 'luck';

const DEFAULT_WEIGHTS: PredictorWeights = {
  meanReversion: 35,
  gapHazard: 25,
  emaMomentum: 15,
  markovSynergy: 15,
  hurstSpectral: 0,
  windowRule: 0,
  analogSegment: 0,
  separatedChain: 0,
  personalCondenser: 10,
};

const DEFAULT_ENABLED: PredictorEnabledMap = {
  meanReversion: true,
  gapHazard: true,
  emaMomentum: true,
  markovSynergy: true,
  hurstSpectral: false,
  windowRule: false,
  analogSegment: false,
  separatedChain: false,
  personalCondenser: true,
};


const PERIOD_OPTIONS: { id: PeriodPreset; label: string }[] = [
  { id: '3m', label: '최근 3개월' },
  { id: '6m', label: '최근 6개월' },
  { id: '1y', label: '최근 1년' },
  { id: '3y', label: '최근 3년' },
  { id: 'all', label: '전체' },
  { id: 'custom', label: '직접 지정' },
];

function createDefaultUserState(): UserState {
  return {
    savedTickets: [],
    manualPickHistory: [],
    customPresets: [],
    activePreset: 'balanced',
    weights: { ...DEFAULT_WEIGHTS },
    enabledMap: { ...DEFAULT_ENABLED },
    params: { ...DEFAULT_PARAMS },
    filterConfig: { ...DEFAULT_COMBINATION_FILTER },
    personalInput: DEFAULT_PERSONAL_INPUT,
    purchasePlan: withAutoPoolSize(ensureArrangement(DEFAULT_PURCHASE_PLAN)),
  };
}

function isRouteProtected(menu: TopMenu, info: InfoSubMenu): boolean {
  if (menu === 'predict') return true;
  if (menu === 'results') return true;
  if (menu === 'info' && info === 'luck') return true;
  return false;
}

export const App: React.FC = () => {
  const [topMenu, setTopMenu] = useState<TopMenu>('info');
  const [infoSub, setInfoSub] = useState<InfoSubMenu>('convergence');
  const [predictStep, setPredictStep] = useState<PredictStep>(1);
  // "다시 섞기" presses in step 4 (screen state only, not saved)
  const [reshuffleCount, setReshuffleCount] = useState(0);

  const [authLoading, setAuthLoading] = useState(true);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);

  const [installEnv, setInstallEnv] = useState<MobileInstallEnv>(() => detectMobileInstallEnv());
  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const [noticeModalOpen, setNoticeModalOpen] = useState(false);
  const [installBannerDismissed, setInstallBannerDismissed] = useState(() => {
    try {
      return (
        window.localStorage.getItem('lpgc_pwa_dismissed') === '1' ||
        window.localStorage.getItem('lpgc_pwa_installed') === '1'
      );
    } catch {
      return false;
    }
  });

  const [drawsPayload, setDrawsPayload] = useState<DrawsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>({ preset: '1y' });
  const [predictPeriodPreset, setPredictPeriodPreset] = useState<Exclude<PeriodPreset, 'custom'>>(
    () => {
      try {
        const saved = window.localStorage.getItem('lottopgc_predict_period_preset');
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
      window.localStorage.setItem('lottopgc_predict_period_preset', predictPeriodPreset);
    } catch {
      // ignore
    }
  }, [predictPeriodPreset]);
  const [includeBonus, setIncludeBonus] = useState(false);

  const [userState, setUserState] = useState<UserState>(() => createDefaultUserState());
  const [enabledMap, setEnabledMap] = useState<PredictorEnabledMap>(DEFAULT_ENABLED);
  const [params, setParams] = useState<AlgorithmParams>(DEFAULT_PARAMS);
  const [filterConfig, setFilterConfig] = useState<CombinationFilterConfig>(
    DEFAULT_COMBINATION_FILTER,
  );
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [exitToastVisible, setExitToastVisible] = useState(false);
  const [saveLimitModal, setSaveLimitModal] = useState<{
    mode: 'full' | 'partial';
    round: number;
    existingGames: number;
    requestedGames: number;
    remainingGames: number;
    onConfirm?: () => void;
  } | null>(null);
  const exitToastTimerRef = useRef<number | null>(null);

  useBackOverlay(Boolean(saveLimitModal), () => setSaveLimitModal(null));
  const authOverlayUnregRef = useRef<(() => void) | null>(null);
  const [entropyState, setEntropyState] = useState<EntropyPayload>({
    source: 'local-hw',
    nistHex: null,
    pulseTime: null,
  });

  const userStateLoadedRef = useRef(false);

  const applyLoadedUserState = useCallback((loadedState: UserState) => {
    const stateRes = migrateLoadedUserState(loadedState);
    const normalized: UserState = {
      ...createDefaultUserState(),
      ...stateRes,
      // state saved before an algorithm existed has no key for it: missing → 0 / off
      weights: stateRes.weights ? completePredictorWeights(stateRes.weights) : { ...DEFAULT_WEIGHTS },
      customPresets: (stateRes.customPresets ?? []).map((cp) => ({
        ...cp,
        weights: completePredictorWeights(cp.weights),
        enabled: completeEnabledMap(cp.enabled),
      })),
      personalInput: normalizePersonalInput(stateRes.personalInput),
      purchasePlan: withAutoPoolSize(ensureArrangement(normalizePurchasePlan(stateRes.purchasePlan))),
    };
    setUserState(normalized);

    if (stateRes.enabledMap) {
      setEnabledMap(completeEnabledMap({ ...DEFAULT_ENABLED, ...stateRes.enabledMap }));
    } else {
      const restoredPreset =
        PREDICTOR_PRESETS.find((p) => p.id === stateRes.activePreset) ||
        stateRes.customPresets?.find((p) => p.id === stateRes.activePreset);
      if (restoredPreset) {
        setEnabledMap(completeEnabledMap(restoredPreset.enabled));
      } else {
        setEnabledMap({ ...DEFAULT_ENABLED });
      }
    }

    if (stateRes.params) {
      setParams({ ...DEFAULT_PARAMS, ...stateRes.params });
    } else {
      setParams({ ...DEFAULT_PARAMS });
    }

    if (stateRes.filterConfig) {
      setFilterConfig({ ...DEFAULT_COMBINATION_FILTER, ...stateRes.filterConfig });
    } else {
      setFilterConfig({ ...DEFAULT_COMBINATION_FILTER });
    }

    userStateLoadedRef.current = true;
  }, []);

  const clearProtectedState = useCallback(() => {
    userStateLoadedRef.current = false;
    setUserState(createDefaultUserState());
    setEnabledMap({ ...DEFAULT_ENABLED });
    setParams({ ...DEFAULT_PARAMS });
    setFilterConfig({ ...DEFAULT_COMBINATION_FILTER });
    setEntropyState({
      source: 'local-hw',
      nistHex: null,
      pulseTime: null,
    });
  }, []);

  const loadProtectedData = useCallback(async () => {
    const [stateRes, entropyRes] = await Promise.all([fetchUserState(), fetchPhysicalEntropy()]);
    applyLoadedUserState(stateRes);
    setEntropyState(entropyRes);
  }, [applyLoadedUserState]);

  useEffect(() => {
    let active = true;
    preloadAuthPortalAssets();
    async function init() {
      try {
        const [drawsRes, meRes] = await Promise.all([fetchDraws(), fetchAuthMe()]);
        if (!active) return;

        setDrawsPayload(drawsRes);
        if (drawsRes.draws.length > 0) {
          const latest = drawsRes.draws[drawsRes.draws.length - 1].round;
          setPeriodFilter((prev) => ({
            ...prev,
            startRound: prev.startRound ?? Math.max(1, latest - 51),
            endRound: prev.endRound ?? latest,
          }));
        }

        if (meRes.authenticated && meRes.user) {
          syncCsrfToken(meRes.csrfToken);
          setAuthUser(meRes.user);
          setIsAdmin(Boolean(meRes.isAdmin));
          setTopMenu('predict');
          await loadProtectedData();
        } else {
          setAuthUser(null);
          setIsAdmin(false);
          clearProtectedState();
          setTopMenu('info');
          setInfoSub('convergence');
        }
      } catch (err) {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : '초기 데이터 로드 실패');
      } finally {
        if (active) {
          setAuthLoading(false);
          setLoading(false);
        }
      }
    }
    init();
    return () => {
      active = false;
    };
  }, [loadProtectedData, clearProtectedState]);

  useEffect(() => {
    const env = detectMobileInstallEnv();
    setInstallEnv(env);

    const cameFromInstallJump = consumeInstallQueryFlag();
    if (cameFromInstallJump && env.isMobile && !env.isStandalone) {
      setInstallGuideOpen(true);
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setDeferredInstallPrompt(null);
      setInstallGuideOpen(false);
      setInstallBannerDismissed(true);
      try {
        window.localStorage.setItem('lpgc_pwa_installed', '1');
      } catch {
        // Ignore storage restriction
      }
      setInstallEnv((prev) => ({ ...prev, isStandalone: true }));
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const triggerNativeInstallPrompt = useCallback(async () => {
    if (!deferredInstallPrompt) return;
    try {
      await deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredInstallPrompt(null);
        setInstallGuideOpen(false);
        setInstallBannerDismissed(true);
        try {
          window.localStorage.setItem('lpgc_pwa_installed', '1');
        } catch {
          // Ignore storage restriction
        }
      }
    } catch {
      // Ignore user-cancelled or transient prompt errors
    }
  }, [deferredInstallPrompt]);

  const handleInstallShortcutClick = useCallback(() => {
    if (deferredInstallPrompt) {
      void triggerNativeInstallPrompt();
      return;
    }
    if (installEnv.inAppKind === 'kakaotalk' || (installEnv.isAndroid && installEnv.inAppKind !== 'none')) {
      const jumped = openInExternalBrowser(installEnv);
      if (jumped) {
        window.setTimeout(() => {
          if (!document.hidden) {
            setInstallGuideOpen(true);
          }
        }, 1200);
        return;
      }
    }
    setInstallGuideOpen(true);
  }, [deferredInstallPrompt, installEnv, triggerNativeInstallPrompt]);

  const dismissInstallBanner = () => {
    setInstallBannerDismissed(true);
    try {
      window.localStorage.setItem('lpgc_pwa_dismissed', '1');
    } catch {
      // Ignore storage restriction
    }
  };

  const showMobileInstallUi = installEnv.isMobile && !installEnv.isStandalone;

  const handleAuthSuccess = useCallback(
    async (me: AuthMePayload) => {
      syncCsrfToken(me.csrfToken);
      setAuthUser(me.user);
      setIsAdmin(Boolean(me.isAdmin));
      setSyncNotice(null);
      try {
        await loadProtectedData();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '사용자 데이터 로드 실패');
      }
    },
    [loadProtectedData],
  );

  const handleAuthStateChanged = useCallback(
    async (me: AuthMePayload) => {
      syncCsrfToken(me.csrfToken);
      if (me.authenticated && me.user) {
        setAuthUser(me.user);
        setIsAdmin(Boolean(me.isAdmin));
        if (me.message) {
          setSyncNotice(me.message);
        } else {
          setSyncNotice(null);
        }
        if (!userStateLoadedRef.current) {
          try {
            await loadProtectedData();
          } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : '사용자 데이터 로드 실패');
          }
        }
      } else {
        setAuthUser(null);
        setIsAdmin(false);
        setRightDrawerOpen(false);
        clearProtectedState();
        setTopMenu('info');
        setInfoSub('convergence');
        setSyncNotice(
          me.message ||
            (me.deleted
              ? '계정과 저장된 모든 개인 데이터가 영구 삭제되었습니다.'
              : '로그아웃되었습니다.'),
        );
      }
    },
    [clearProtectedState, loadProtectedData],
  );

  useBackOverlay(rightDrawerOpen, () => setRightDrawerOpen(false));
  useBackOverlay(installGuideOpen, () => setInstallGuideOpen(false));
  useBackOverlay(noticeModalOpen, () => setNoticeModalOpen(false));

  useEffect(() => {
    const cleanup = installAppBackGuard(() => {
      setExitToastVisible(true);
      if (exitToastTimerRef.current !== null) {
        window.clearTimeout(exitToastTimerRef.current);
      }
      exitToastTimerRef.current = window.setTimeout(() => {
        setExitToastVisible(false);
        exitToastTimerRef.current = null;
      }, 2000);
    });
    return () => {
      cleanup();
      if (exitToastTimerRef.current !== null) {
        window.clearTimeout(exitToastTimerRef.current);
        exitToastTimerRef.current = null;
      }
    };
  }, []);

  const openPortalWithBackGuard = (mode: 'auth' | 'account', tab: AuthPortalTab) => {
    authOverlayUnregRef.current?.();
    authOverlayUnregRef.current = registerBackOverlay(() => {
      window.DothomeAuthUI?.closeModal?.();
    });
    void openAuthPortalModal({
      mode,
      tab,
      onAuthChange: handleAuthStateChanged,
      onClose: () => {
        authOverlayUnregRef.current?.();
        authOverlayUnregRef.current = null;
      },
    });
  };

  const openAuthModal = (tab: AuthPortalTab = 'login') => {
    openPortalWithBackGuard('auth', tab);
  };

  const openAccountModal = (tab: AuthPortalTab = 'info') => {
    openPortalWithBackGuard('account', tab);
  };

  const handleLogout = async () => {
    try {
      await logoutAccount();
    } catch {
      // Clear local session view even if logout request had transient issue
    }
    setAuthUser(null);
    setIsAdmin(false);
    setRightDrawerOpen(false);
    clearProtectedState();
    setTopMenu('info');
    setInfoSub('convergence');
    setSyncNotice('로그아웃되었습니다.');
  };

  const handleSelectTopMenu = (menu: TopMenu) => {
    setTopMenu(menu);
  };

  const handleSelectInfoSub = (sub: InfoSubMenu) => {
    setInfoSub(sub);
  };

  const handleSelectPredictStep = (step: PredictStep) => {
    setPredictStep(step);
  };

  const persistUserState = (rawNext: UserState) => {
    // the pool size always follows the plan's game count (Phase 7 G5)
    const syncedPlan = withAutoPoolSize(rawNext.purchasePlan);
    const next = syncedPlan === rawNext.purchasePlan ? rawNext : { ...rawNext, purchasePlan: syncedPlan };
    setUserState(next);
    if (authUser && userStateLoadedRef.current) {
      saveUserState(next).catch((err) => {
        if (err instanceof AuthRequiredError) {
          setAuthUser(null);
          clearProtectedState();
          setSyncNotice('로그인 세션이 만료되었습니다. 다시 로그인해 주세요.');
        }
      });
    }
  };

  useAutoDrawSync({
    ready: drawsPayload !== null,
    latestRound: drawsPayload?.latestRound ?? 0,
    schedule: LOTTO_DRAW_SCHEDULE,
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
    const prevLatest = drawsPayload?.latestRound ?? 0;
    setSyncing(true);
    setErrorMsg(null);
    setSyncNotice(null);
    try {
      const res = await syncDrawsNow();
      setDrawsPayload(res);
      const lastDraw = res.draws[res.draws.length - 1];
      const lastDate = lastDraw?.date ?? '';
      if (res.latestRound > prevLatest && prevLatest > 0) {
        setSyncNotice(
          `최신 회차 동기화 완료: ${prevLatest + 1}~${res.latestRound}회차(${lastDate})가 새로 반영되었습니다.`,
        );
      } else if (!res.warning) {
        setSyncNotice(
          `현재 동행복권 서버 최신 등록 회차는 ${res.latestRound}회(${lastDate})입니다. 신규 회차는 추첨일(토) 20:45~21:00경 반영됩니다.`,
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '동기화 실패');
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

  const numberStats = useMemo(
    () => computeNumberFrequencies(filteredDraws, includeBonus, allDraws),
    [filteredDraws, includeBonus, allDraws],
  );

  const expectedRatePct = getTheoreticalProbability(includeBonus) * 100;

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
    const { uniqueA, uniqueB } = getPersonalNumberFrequencies(norm);
    return uniqueA.length > 0 || uniqueB.length > 0;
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
    [
      allDraws,
      predictFilteredDraws,
      includeBonus,
      convergence,
      userState.personalInput,
      effectiveRootStrategy,
      personalLuck,
      params,
    ],
  );

  const slipEvaluations = useMemo(() => {
    const normalizedPlan = normalizePurchasePlan(userState.purchasePlan);
    const currentPresetObj =
      PREDICTOR_PRESETS.find((p) => p.id === userState.activePreset) ||
      userState.customPresets.find((p) => p.id === userState.activePreset);
    const currentLabel = currentPresetObj?.label ?? '현재 조정 비율';

    const ctx = {
      allDraws,
      filteredDraws: predictFilteredDraws,
      includeBonus,
      convergence,
      personalInput: userState.personalInput,
      personalLuck,
      params,
    };

    const cache = new Map<
      string,
      {
        evaluation: typeof evaluation;
        strategyLabel: string;
        usePersonalPicks: boolean;
        filterConfig?: typeof filterConfig;
      }
    >();
    const currentUsePersonal = Boolean(
      hasPersonalMarkings &&
        effectiveRootStrategy.enabledMap.personalCondenser &&
        (effectiveRootStrategy.weights.personalCondenser ?? 0) > 0,
    );

    return normalizedPlan.slips.map((slip) => {
      const presetId = slip.presetId || 'current';
      if (presetId === 'slip-custom' && slip.customWeights && slip.customEnabled) {
        const cleanedCustom = hasPersonalMarkings
          ? { weights: slip.customWeights, enabledMap: slip.customEnabled }
          : stripPersonalCondenser(slip.customWeights, slip.customEnabled);
        const activeParts = (
          [
            ['meanReversion', '수렴'],
            ['gapHazard', '갭'],
            ['emaMomentum', '모멘텀'],
            ['markovSynergy', '연관'],
            ['hurstSpectral', '변곡공명'],
            ['windowRule', '구간규칙'],
            ['analogSegment', '유사구간'],
            ['separatedChain', '교정분리'],
            ['personalCondenser', '불운역전'],
          ] as const
        )
          .filter(
            ([id]) =>
              cleanedCustom.enabledMap[id] && (cleanedCustom.weights[id] ?? 0) > 0,
          )
          .map(([id, name]) => `${name}${cleanedCustom.weights[id] ?? 0}`);
        const customLabel =
          activeParts.length > 0 ? `커스텀 (${activeParts.join('·')})` : '커스텀 조정';
        const slipParams = slip.customParams ?? params;
        const slipConv =
          slipParams.convergenceWindowOverride !== params.convergenceWindowOverride ||
          slipParams.tolerancePct !== params.tolerancePct
            ? analyzeConvergence(
                allDraws,
                includeBonus,
                slipParams.tolerancePct,
                slipParams.convergenceWindowOverride,
              )
            : convergence;
        const slipCtx = {
          ...ctx,
          convergence: slipConv,
          params: slipParams,
        };
        return {
          evaluation: evaluateComposite(
            slipCtx,
            cleanedCustom.weights,
            cleanedCustom.enabledMap,
          ),
          strategyLabel: customLabel,
          usePersonalPicks:
            hasPersonalMarkings &&
            usesPersonalCondenser(cleanedCustom.weights, cleanedCustom.enabledMap),
          filterConfig: slip.customFilterConfig,
        };
      }
      if (presetId === 'current') {
        return {
          evaluation,
          strategyLabel: currentLabel,
          usePersonalPicks: currentUsePersonal,
        };
      }
      const cached = cache.get(presetId);
      if (cached) return cached;

      const found =
        PREDICTOR_PRESETS.find((p) => p.id === presetId) ||
        userState.customPresets.find((p) => p.id === presetId);
      if (!found) {
        return {
          evaluation,
          strategyLabel: currentLabel,
          usePersonalPicks: currentUsePersonal,
        };
      }
      const cleanedFound = hasPersonalMarkings
        ? { weights: found.weights, enabledMap: found.enabled }
        : stripPersonalCondenser(found.weights, found.enabled);
      const res = {
        evaluation: evaluateComposite(ctx, cleanedFound.weights, cleanedFound.enabledMap),
        strategyLabel: found.label,
        usePersonalPicks:
          hasPersonalMarkings &&
          usesPersonalCondenser(cleanedFound.weights, cleanedFound.enabledMap),
      };
      cache.set(presetId, res);
      return res;
    });
  }, [
    hasPersonalMarkings,
    effectiveRootStrategy,
    userState.purchasePlan,
    userState.activePreset,
    userState.customPresets,
    userState.personalInput,
    allDraws,
    predictFilteredDraws,
    includeBonus,
    convergence,
    personalLuck,
    params,
    evaluation,
    enabledMap,
    userState.weights,
  ]);

  const arrangementSeed = nextRound * 1000 + reshuffleCount;
  const generatedTickets = useMemo(() => {
    return generateTickets(evaluation, userState.personalInput, filterConfig, {
      samplingMode: 'top',
      drawsForSynergy: allDraws,
      includeBonus,
      purchasePlan: userState.purchasePlan,
      slipEvaluations,
      arrangementSeed,
    });
  }, [
    evaluation,
    userState.personalInput,
    userState.purchasePlan,
    slipEvaluations,
    filterConfig,
    allDraws,
    includeBonus,
    arrangementSeed,
  ]);

  const arrangementMetric = useArrangementMetric({
    tickets: generatedTickets,
    evaluation,
    personalInput: userState.personalInput,
    filterConfig,
    purchasePlan: userState.purchasePlan,
    slipEvaluations,
    arrangementSeed,
  });

  const handleRestoreSettings = (snapshot: StrategySnapshot) => {
    setEnabledMap({ ...snapshot.enabledMap });
    persistUserState({
      ...userState,
      activePreset: snapshot.activePreset,
      weights: { ...snapshot.weights },
      enabledMap: { ...snapshot.enabledMap },
      purchasePlan: applySnapshotToPlan(userState.purchasePlan, snapshot),
    });
  };

  const handleSelectPreset = (presetId: string) => {
    const found =
      PREDICTOR_PRESETS.find((p) => p.id === presetId) ||
      userState.customPresets.find((p) => p.id === presetId);
    if (!found) return;
    const nextEnabled = { ...found.enabled };
    setEnabledMap(nextEnabled);
    persistUserState({
      ...userState,
      activePreset: found.id,
      weights: { ...found.weights },
      enabledMap: nextEnabled,
    });
  };

  const handleAddCustomPreset = (
    label: string,
    overrideWeights?: PredictorWeights,
    overrideEnabled?: PredictorEnabledMap,
  ) => {
    const trimmed = label.trim();
    if (!trimmed) return;
    const isModalOverride = Boolean(overrideWeights && overrideEnabled);
    const newPreset = {
      id: `custom-${Date.now()}`,
      label: trimmed,
      weights: { ...(overrideWeights ?? userState.weights) },
      enabled: { ...(overrideEnabled ?? enabledMap) },
      createdAt: new Date().toISOString(),
    };
    persistUserState({
      ...userState,
      activePreset: isModalOverride ? userState.activePreset : newPreset.id,
      customPresets: [newPreset, ...userState.customPresets].slice(0, 30),
    });
  };

  const handleDeleteCustomPreset = (presetId: string) => {
    persistUserState({
      ...userState,
      activePreset: userState.activePreset === presetId ? 'custom' : userState.activePreset,
      customPresets: userState.customPresets.filter((p) => p.id !== presetId),
    });
  };

  const handleChangeWeight = (id: PredictorId, val: number) => {
    persistUserState({
      ...userState,
      activePreset: 'custom',
      weights: { ...userState.weights, [id]: val },
    });
  };

  const handleTogglePredictor = (id: PredictorId) => {
    const nextEnabled = { ...enabledMap, [id]: !enabledMap[id] };
    setEnabledMap(nextEnabled);
    persistUserState({
      ...userState,
      activePreset: 'custom',
      enabledMap: nextEnabled,
    });
  };

  const handleApplyTunedWeights = (
    nextWeights: PredictorWeights,
    nextEnabled: PredictorEnabledMap,
    presetLabel?: string,
    options?: TunedApplyOptions,
  ): string => {
    const cleanWeights = { ...nextWeights };
    const cleanEnabled = { ...nextEnabled };
    setEnabledMap(cleanEnabled);
    // one save for weights and slips: two saves from the same render would overwrite each other
    let nextPlan = userState.purchasePlan;
    if (options?.resetSlipStrategies) nextPlan = resetSlipStrategies(nextPlan);
    if (options?.arrangement) {
      const keepCrowd = nextPlan.arrangement?.crowdAvoid;
      nextPlan = {
        ...nextPlan,
        arrangement: { ...options.arrangement, ...(keepCrowd ? { crowdAvoid: keepCrowd } : {}) },
      };
    }
    const planPatch = nextPlan !== userState.purchasePlan ? { purchasePlan: nextPlan } : {};
    const trimmed = presetLabel?.trim();
    if (trimmed) {
      const newPreset = {
        id: `custom-${Date.now()}`,
        label: trimmed,
        weights: cleanWeights,
        enabled: cleanEnabled,
        createdAt: new Date().toISOString(),
      };
      persistUserState({
        ...userState,
        ...planPatch,
        activePreset: newPreset.id,
        weights: cleanWeights,
        enabledMap: cleanEnabled,
        customPresets: [newPreset, ...userState.customPresets].slice(0, 30),
      });
      return newPreset.id;
    }
    const activePreset = options?.activePreset ?? 'custom';
    persistUserState({
      ...userState,
      ...planPatch,
      activePreset,
      weights: cleanWeights,
      enabledMap: cleanEnabled,
    });
    return activePreset;
  };

  const handleChangeParams = (nextParams: AlgorithmParams) => {
    setParams(nextParams);
    if (authUser && userStateLoadedRef.current) {
      persistUserState({
        ...userState,
        params: nextParams,
      });
    }
  };

  const handleChangeFilterConfig = (nextFilter: CombinationFilterConfig) => {
    setFilterConfig(nextFilter);
    if (authUser && userStateLoadedRef.current) {
      persistUserState({
        ...userState,
        filterConfig: nextFilter,
      });
    }
  };

  const MAX_LOTTO_GAMES_PER_ROUND = 100;

  const executeSaveTickets = (limitCount?: number, onSaved?: (savedCount: number) => void) => {
    const ticketsToSave =
      limitCount !== undefined ? generatedTickets.slice(0, limitCount) : generatedTickets;
    if (ticketsToSave.length === 0) return;

    const presetObj =
      PREDICTOR_PRESETS.find((p) => p.id === userState.activePreset) ||
      userState.customPresets.find((p) => p.id === userState.activePreset);
    const normalizedPlan = normalizePurchasePlan(userState.purchasePlan);
    const slipGroups = groupTicketsBySlip(ticketsToSave, normalizedPlan);
    const slipLabels = slipGroups.map(
      (g) =>
        g.strategyLabel?.trim() || presetObj?.label || '사용자 맞춤 복합',
    );
    const uniqueSlipLabels = Array.from(new Set(slipLabels));
    const resolvedPresetName =
      uniqueSlipLabels.length <= 1
        ? (uniqueSlipLabels[0] ?? presetObj?.label ?? '사용자 맞춤 복합')
        : slipGroups
            .map((g, i) => `${g.slipNo}번:${slipLabels[i]}`)
            .join(' · ');

    const nextSaved = [
      {
        id: `set-${Date.now()}`,
        createdAt: new Date().toISOString(),
        targetRound: nextRound,
        presetName: resolvedPresetName,
        purchasePlan: normalizedPlan,
        tickets: ticketsToSave,
      },
      ...userState.savedTickets,
    ];

    // Automatically record personal intuition picks when saving if Group A or B was entered
    let nextManualHistory = userState.manualPickHistory;
    const normalizedPersonal = normalizePersonalInput(userState.personalInput);
    const { groupA, groupB, gamesA = [], gamesB = [] } = normalizedPersonal;
    if (groupA.length > 0 || groupB.length > 0 || gamesA.length > 0 || gamesB.length > 0) {
      const aKey =
        gamesA.length > 0
          ? gamesA.map((g) => g.numbers.join('-')).join('|')
          : [...groupA].sort((x, y) => x - y).join(',');
      const bKey =
        gamesB.length > 0
          ? gamesB.map((g) => g.numbers.join('-')).join('|')
          : [...groupB].sort((x, y) => x - y).join(',');
      const alreadyRecorded = nextManualHistory.some((rec) => {
        if (rec.targetRound !== nextRound) return false;
        const recAKey =
          rec.gamesA && rec.gamesA.length > 0
            ? rec.gamesA.map((g) => g.numbers.join('-')).join('|')
            : [...rec.groupA].sort((x, y) => x - y).join(',');
        const recBKey =
          rec.gamesB && rec.gamesB.length > 0
            ? rec.gamesB.map((g) => g.numbers.join('-')).join('|')
            : [...rec.groupB].sort((x, y) => x - y).join(',');
        return recAKey === aKey && recBKey === bKey;
      });
      if (!alreadyRecorded) {
        nextManualHistory = [
          {
            id: `pick-${Date.now()}`,
            createdAt: new Date().toISOString(),
            targetRound: nextRound,
            groupA: [...groupA],
            groupB: [...groupB],
            gamesA: gamesA.map((g) => ({
              ...g,
              numbers: [...g.numbers],
              ...(g.autoNumbers ? { autoNumbers: [...g.autoNumbers] } : {}),
            })),
            gamesB: gamesB.map((g) => ({
              ...g,
              numbers: [...g.numbers],
              ...(g.autoNumbers ? { autoNumbers: [...g.autoNumbers] } : {}),
            })),
          },
          ...nextManualHistory,
        ];
      }
    }

    persistUserState({
      ...userState,
      savedTickets: nextSaved,
      manualPickHistory: nextManualHistory,
    });
    onSaved?.(ticketsToSave.length);
  };

  const handleSaveTickets = (onSaved?: (savedCount: number) => void) => {
    if (!authUser) {
      openAuthModal('login');
      return;
    }

    const existingGames = userState.savedTickets
      .filter((s) => s.targetRound === nextRound)
      .reduce((sum, s) => sum + s.tickets.length, 0);
    const remainingGames = Math.max(0, MAX_LOTTO_GAMES_PER_ROUND - existingGames);

    if (remainingGames === 0) {
      setSaveLimitModal({
        mode: 'full',
        round: nextRound,
        existingGames,
        requestedGames: generatedTickets.length,
        remainingGames: 0,
      });
      return;
    }

    if (generatedTickets.length > remainingGames) {
      setSaveLimitModal({
        mode: 'partial',
        round: nextRound,
        existingGames,
        requestedGames: generatedTickets.length,
        remainingGames,
        onConfirm: () => {
          executeSaveTickets(remainingGames, onSaved);
        },
      });
      return;
    }

    executeSaveTickets(undefined, onSaved);
  };

  const blockedNow = !authUser && isRouteProtected(topMenu, infoSub);

  const getBlockedCopy = (): { title: string; desc: string } => {
    if (topMenu === 'info' && infoSub === 'luck') {
      return {
        title: '불운 역전 적중 통계 (로그인 필요)',
        desc: '내가 마킹한 1·2차 불운 역전 번호 이력과 회차별 실제 적중률 통계는 개인 계정별로 안전하게 분리 보관됩니다.',
      };
    }
    if (topMenu === 'predict') {
      return {
        title: '번호 뽑기 1~4단계 (로그인 필요)',
        desc: '불운 역전 마킹, 구매 계획, 전략·알고리즘 커스텀, 물리 난수 기반 추천 번호 생성 및 저장 기능은 로그인 후 이용할 수 있습니다.',
      };
    }
    return {
      title: '저장된 번호 확인 & 자동 채점 (로그인 필요)',
      desc: '회원별 저장 번호 세트와 추첨 결과 자동 채점 내역을 조회하려면 로그인해 주세요.',
    };
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-row">
          <div className="brand-area">
            <div className="brand-logo" aria-label="PGC 645">
              <span className="brand-logo-top">PGC</span>
              <span className="brand-logo-bottom">645</span>
            </div>
            <div>
              <AppSwitcher currentApp="lotto" />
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
              onClick={() => handleSelectTopMenu('info')}
            >
              <BarChart3 size={16} /> 정보 분석
            </button>
            <button
              type="button"
              className={`top-nav-btn ${topMenu === 'predict' ? 'active' : ''}`}
              onClick={() => handleSelectTopMenu('predict')}
            >
              <Sparkles size={16} /> 번호 뽑기
              {!authUser && <Lock size={13} aria-label="로그인 필요" />}
            </button>
            <button
              type="button"
              className={`top-nav-btn ${topMenu === 'results' ? 'active' : ''}`}
              onClick={() => handleSelectTopMenu('results')}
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
            onChangeStep={(next) => handleSelectPredictStep(Math.min(4, next) as PredictStep)}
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
                  onClick={() => handleSelectInfoSub('convergence')}
                >
                  <TrendingUp size={16} />
                  <span>수렴 주기 분석</span>
                </button>
                <button
                  type="button"
                  className={`sidebar-item ${infoSub === 'history' ? 'active' : ''}`}
                  onClick={() => handleSelectInfoSub('history')}
                >
                  <History size={16} />
                  <span>당첨 번호 이력</span>
                </button>
                <button
                  type="button"
                  className={`sidebar-item ${infoSub === 'luck' ? 'active' : ''}`}
                  onClick={() => handleSelectInfoSub('luck')}
                >
                  <Target size={16} />
                  <span>불운 역전 적중 통계</span>
                  {!authUser && <Lock size={13} style={{ marginLeft: 'auto', opacity: 0.75 }} />}
                </button>
              </div>
            )}

            {topMenu === 'predict' && (
              <div className="sidebar-menu">
                <button
                  type="button"
                  className={`sidebar-item ${
                    predictStep === 1 ? 'active' : predictStep > 1 ? 'done' : ''
                  }`}
                  onClick={() => handleSelectPredictStep(1)}
                >
                  <span className="step-badge">1</span>
                  <span>불운 역전 마킹 (선택)</span>
                  {!authUser && <Lock size={13} style={{ marginLeft: 'auto', opacity: 0.75 }} />}
                </button>
                <button
                  type="button"
                  className={`sidebar-item ${
                    predictStep === 2 ? 'active' : predictStep > 2 ? 'done' : ''
                  }`}
                  onClick={() => handleSelectPredictStep(2)}
                >
                  <span className="step-badge">2</span>
                  <span>구매 계획</span>
                  {!authUser && <Lock size={13} style={{ marginLeft: 'auto', opacity: 0.75 }} />}
                </button>
                <button
                  type="button"
                  className={`sidebar-item ${
                    predictStep === 3 ? 'active' : predictStep > 3 ? 'done' : ''
                  }`}
                  onClick={() => handleSelectPredictStep(3)}
                >
                  <span className="step-badge">3</span>
                  <span>전략 · 검증</span>
                  {!authUser && <Lock size={13} style={{ marginLeft: 'auto', opacity: 0.75 }} />}
                </button>
                <button
                  type="button"
                  className={`sidebar-item ${predictStep === 4 ? 'active' : ''}`}
                  onClick={() => handleSelectPredictStep(4)}
                >
                  <span className="step-badge">4</span>
                  <span>최종 추천 번호</span>
                  {!authUser && <Lock size={13} style={{ marginLeft: 'auto', opacity: 0.75 }} />}
                </button>
              </div>
            )}

            {topMenu === 'results' && (
              <div className="sidebar-menu">
                <button
                  type="button"
                  className="sidebar-item active"
                  onClick={() => handleSelectTopMenu('results')}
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
                      style={{ width: 74, padding: '4px 6px', textAlign: 'center' }}
                      min={1}
                      max={latestRound || 2000}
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
                      style={{ width: 74, padding: '4px 6px', textAlign: 'center' }}
                      min={1}
                      max={latestRound || 2000}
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
              <span>보너스 번호 포함</span>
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
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSyncNotice(null)}
              >
                확인
              </button>
            </div>
          )}

          {loading ? (
            <div className="card" style={{ textAlign: 'center', padding: 48 }}>
              <Activity size={24} style={{ marginBottom: 8, color: '#38bdf8' }} />
              <div>동행복권 추첨 이력을 불러오고 수렴 주기를 계산하는 중입니다...</div>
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
                  stats={numberStats}
                  expectedRatePct={expectedRatePct}
                  convergence={convergence}
                  tolerancePct={params.tolerancePct}
                  onChangeTolerance={(val) =>
                    handleChangeParams({ ...params, tolerancePct: val })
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
                  onChangeStep={handleSelectPredictStep}
                >
                  <PredictorTab
                    step={predictStep}
                    onChangeStep={handleSelectPredictStep}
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
                    tickets={generatedTickets}
                    nextRound={nextRound}
                    convergedWindow={convergence.convergedWindow}
                    entropyState={entropyState}
                    onSelectPreset={handleSelectPreset}
                    onAddCustomPreset={handleAddCustomPreset}
                    onDeleteCustomPreset={handleDeleteCustomPreset}
                    onChangeWeight={handleChangeWeight}
                    onTogglePredictor={handleTogglePredictor}
                    onApplyTunedWeights={handleApplyTunedWeights}
                    onChangeParams={handleChangeParams}
                    onChangePersonalInput={(next) =>
                      persistUserState({ ...userState, personalInput: next })
                    }
                    onChangePurchasePlan={(next) =>
                      persistUserState({ ...userState, purchasePlan: next })
                    }
                    onChangeFilterConfig={handleChangeFilterConfig}
                    onSaveTickets={handleSaveTickets}
                    arrangementMetric={arrangementMetric}
                    onReshuffle={() => setReshuffleCount((c) => c + 1)}
                    onRestoreSettings={handleRestoreSettings}
                  />
                </StepSwipeArea>
              )}

              {topMenu === 'results' && authUser && (
                <SavedTab
                  allDraws={allDraws}
                  savedTickets={userState.savedTickets}
                  onDeleteTickets={(selection) => {
                    const { sets, removedGames } = removeTicketsFromSets(
                      userState.savedTickets,
                      selection,
                      allDraws,
                    );
                    if (removedGames === 0) return;
                    persistUserState({ ...userState, savedTickets: sets });
                  }}
                  onDeleteTicketSet={(id) => {
                    const target = userState.savedTickets.find((s) => s.id === id);
                    if (target) {
                      const actual = allDraws.find((d) => d.round === target.targetRound);
                      const hasWinning = Boolean(
                        actual &&
                          target.tickets.some(
                            (t) =>
                              evaluateMatchRank(t.numbers, actual.numbers, actual.bonus).rank > 0,
                          ),
                      );
                      if (hasWinning) return;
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
        onInstallShortcut={handleInstallShortcutClick}
        onOpenNotices={() => setNoticeModalOpen(true)}
      />

      <NoticeModal
        isOpen={noticeModalOpen}
        onClose={() => setNoticeModalOpen(false)}
      />

      {showMobileInstallUi && !installBannerDismissed && (
        <div className="pwa-install-banner" role="region" aria-label="홈 화면 바로가기 설치">
          <div className="pwa-install-banner-info">
            <img src="/lotto/icon-192.png" alt="" className="pwa-install-banner-icon" />
            <div style={{ minWidth: 0 }}>
              <div className="pwa-install-banner-title">LottoPGC 바로가기</div>
              <div className="pwa-install-banner-sub">홈 화면에 아이콘을 추가해 앱처럼 실행</div>
            </div>
          </div>
          <div className="row-wrap" style={{ gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              id="btn-mobile-install-banner"
              className="btn btn-sm btn-primary"
              onClick={handleInstallShortcutClick}
            >
              <Download size={13} /> 설치하기
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={dismissInstallBanner}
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
        onNativeInstall={() => void triggerNativeInstallPrompt()}
        onOpenExternal={() => {
          openInExternalBrowser(installEnv);
        }}
        onDismissForever={() => {
          dismissInstallBanner();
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
              {saveLimitModal.mode === 'full' ? (
                <>
                  <div>
                    로또는 한 회차에 최대 <strong>100게임(100,000원)</strong>까지만 구매할 수
                    있습니다.
                  </div>
                  <div className="muted" style={{ fontSize: 12.5 }}>
                    현재 <strong>{saveLimitModal.round}회차</strong> 추첨 대기 중인 구매 번호가
                    이미 <strong>{saveLimitModal.existingGames}게임</strong>(
                    {(saveLimitModal.existingGames * 1000).toLocaleString()}원) 저장되어 있어 더
                    이상 추가 저장할 수 없습니다.
                  </div>
                </>
              ) : (
                <>
                  <div>
                    로또는 한 회차에 최대 <strong>100게임(100,000원)</strong>까지만 구매할 수
                    있습니다.
                  </div>
                  <div className="muted" style={{ fontSize: 12.5 }}>
                    현재 <strong>{saveLimitModal.round}회차</strong> 추첨 대기 중인 게임이{' '}
                    <strong>{saveLimitModal.existingGames}게임</strong>(
                    {(saveLimitModal.existingGames * 1000).toLocaleString()}원) 있어, 요청하신{' '}
                    <strong>{saveLimitModal.requestedGames}게임</strong> 중 가능한{' '}
                    <strong style={{ color: '#6ee7b7' }}>
                      {saveLimitModal.remainingGames}게임(
                      {(saveLimitModal.remainingGames * 1000).toLocaleString()}원)
                    </strong>
                    만 구매 번호로 저장합니다. 진행하시겠습니까?
                  </div>
                </>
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
                    {saveLimitModal.remainingGames}게임만 저장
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
