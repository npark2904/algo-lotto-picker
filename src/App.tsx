import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookmarkCheck,
  FlaskConical,
  History,
  RefreshCw,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';
import { evaluateComposite, PREDICTOR_PRESETS } from './algorithms/registry';
import { generateTickets } from './algorithms/ticketGenerator';
import { analyzeConvergence } from './analytics/convergence';
import {
  computeNumberFrequencies,
  filterDrawsByPeriod,
  getTheoreticalProbability,
} from './analytics/frequency';
import { analyzePersonalLuck } from './analytics/personalLuck';
import { BacktestTab } from './components/BacktestTab';
import { ConvergenceTab } from './components/ConvergenceTab';
import { HistoryTab } from './components/HistoryTab';
import { PersonalLuckTab } from './components/PersonalLuckTab';
import { PredictorTab, type PredictStep } from './components/PredictorTab';
import { SavedTab } from './components/SavedTab';
import {
  fetchDraws,
  fetchPhysicalEntropy,
  fetchUserState,
  saveUserState,
  sendHeartbeat,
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
} from './types/lotto';
import { DEFAULT_COMBINATION_FILTER } from './utils/combinatorics';
import { DEFAULT_PERSONAL_INPUT, normalizePersonalInput } from './utils/personalInput';
import { DEFAULT_PURCHASE_PLAN, normalizePurchasePlan } from './utils/purchasePlan';

type TopMenu = 'info' | 'predict' | 'results';
type InfoSubMenu = 'convergence' | 'history' | 'luck';
type ResultsSubMenu = 'saved' | 'backtest';

const DEFAULT_WEIGHTS: PredictorWeights = {
  meanReversion: 35,
  gapHazard: 25,
  emaMomentum: 15,
  markovSynergy: 15,
  personalCondenser: 10,
};

const DEFAULT_ENABLED: PredictorEnabledMap = {
  meanReversion: true,
  gapHazard: true,
  emaMomentum: true,
  markovSynergy: true,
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

export const App: React.FC = () => {
  const [topMenu, setTopMenu] = useState<TopMenu>('predict');
  const [infoSub, setInfoSub] = useState<InfoSubMenu>('convergence');
  const [predictStep, setPredictStep] = useState<PredictStep>(1);
  const [resultsSub, setResultsSub] = useState<ResultsSubMenu>('saved');

  const [drawsPayload, setDrawsPayload] = useState<DrawsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>({ preset: '1y' });
  const [includeBonus, setIncludeBonus] = useState(false);

  const [userState, setUserState] = useState<UserState>({
    savedTickets: [],
    manualPickHistory: [],
    customPresets: [],
    activePreset: 'balanced',
    weights: DEFAULT_WEIGHTS,
    personalInput: DEFAULT_PERSONAL_INPUT,
    purchasePlan: DEFAULT_PURCHASE_PLAN,
  });

  const [enabledMap, setEnabledMap] = useState<PredictorEnabledMap>(DEFAULT_ENABLED);
  const [params, setParams] = useState<AlgorithmParams>({
    tolerancePct: 2.5,
    convergenceWindowOverride: null,
    emaHalfLife: 10,
    markovBlend: 0.7,
  });
  const [filterConfig, setFilterConfig] = useState<CombinationFilterConfig>(
    DEFAULT_COMBINATION_FILTER,
  );
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [entropyState, setEntropyState] = useState<EntropyPayload>({
    source: 'local-hw',
    nistHex: null,
    pulseTime: null,
  });

  const userStateLoadedRef = useRef(false);

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const [drawsRes, stateRes, entropyRes] = await Promise.all([
          fetchDraws(),
          fetchUserState(),
          fetchPhysicalEntropy(),
        ]);
        if (!active) return;
        setDrawsPayload(drawsRes);
        setUserState({
          ...stateRes,
          personalInput: normalizePersonalInput(stateRes.personalInput),
          purchasePlan: normalizePurchasePlan(stateRes.purchasePlan),
        });
        const restoredPreset =
          PREDICTOR_PRESETS.find((p) => p.id === stateRes.activePreset) ||
          stateRes.customPresets?.find((p) => p.id === stateRes.activePreset);
        if (restoredPreset) {
          setEnabledMap({ ...restoredPreset.enabled });
        }
        setEntropyState(entropyRes);
        userStateLoadedRef.current = true;
        if (drawsRes.draws.length > 0) {
          const latest = drawsRes.draws[drawsRes.draws.length - 1].round;
          setPeriodFilter((prev) => ({
            ...prev,
            startRound: prev.startRound ?? Math.max(1, latest - 51),
            endRound: prev.endRound ?? latest,
          }));
        }
      } catch (err) {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : '초기 데이터 로드 실패');
      } finally {
        if (active) setLoading(false);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    sendHeartbeat();
    const timer = setInterval(() => {
      sendHeartbeat();
    }, 3000);
    const onVis = () => {
      if (document.visibilityState === 'visible') sendHeartbeat();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const persistUserState = (next: UserState) => {
    setUserState(next);
    if (userStateLoadedRef.current) {
      saveUserState(next).catch(() => {
        // Ignore transient save error
      });
    }
  };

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

  const evaluation = useMemo(
    () =>
      evaluateComposite(
        {
          allDraws,
          filteredDraws,
          includeBonus,
          convergence,
          personalInput: userState.personalInput,
          personalLuck,
          params,
        },
        userState.weights,
        enabledMap,
      ),
    [
      allDraws,
      filteredDraws,
      includeBonus,
      convergence,
      userState.personalInput,
      userState.weights,
      personalLuck,
      params,
      enabledMap,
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
      filteredDraws,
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
      enabledMap.personalCondenser && (userState.weights.personalCondenser ?? 0) > 0,
    );

    return normalizedPlan.slips.map((slip) => {
      const presetId = slip.presetId || 'current';
      if (presetId === 'slip-custom' && slip.customWeights && slip.customEnabled) {
        const activeParts = (
          [
            ['meanReversion', '수렴'],
            ['gapHazard', '갭'],
            ['emaMomentum', '모멘텀'],
            ['markovSynergy', '연관'],
            ['personalCondenser', '직감'],
          ] as const
        )
          .filter(([id]) => slip.customEnabled?.[id] && (slip.customWeights?.[id] ?? 0) > 0)
          .map(([id, name]) => `${name}${slip.customWeights?.[id] ?? 0}`);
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
          evaluation: evaluateComposite(slipCtx, slip.customWeights, slip.customEnabled),
          strategyLabel: customLabel,
          usePersonalPicks: Boolean(
            slip.customEnabled.personalCondenser && (slip.customWeights.personalCondenser ?? 0) > 0,
          ),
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
      const res = {
        evaluation: evaluateComposite(ctx, found.weights, found.enabled),
        strategyLabel: found.label,
        usePersonalPicks: Boolean(
          found.enabled.personalCondenser && (found.weights.personalCondenser ?? 0) > 0,
        ),
      };
      cache.set(presetId, res);
      return res;
    });
  }, [
    userState.purchasePlan,
    userState.activePreset,
    userState.customPresets,
    userState.personalInput,
    allDraws,
    filteredDraws,
    includeBonus,
    convergence,
    personalLuck,
    params,
    evaluation,
  ]);

  const generatedTickets = useMemo(() => {
    return generateTickets(evaluation, userState.personalInput, filterConfig, {
      samplingMode: 'top',
      drawsForSynergy: allDraws,
      includeBonus,
      purchasePlan: userState.purchasePlan,
      slipEvaluations,
    });
  }, [
    evaluation,
    userState.personalInput,
    userState.purchasePlan,
    slipEvaluations,
    filterConfig,
    allDraws,
    includeBonus,
  ]);

  const handleSelectPreset = (presetId: string) => {
    const found =
      PREDICTOR_PRESETS.find((p) => p.id === presetId) ||
      userState.customPresets.find((p) => p.id === presetId);
    if (!found) return;
    setEnabledMap({ ...found.enabled });
    persistUserState({
      ...userState,
      activePreset: found.id,
      weights: { ...found.weights },
    });
  };

  const handleAddCustomPreset = (label: string) => {
    const trimmed = label.trim();
    if (!trimmed) return;
    const newPreset = {
      id: `custom-${Date.now()}`,
      label: trimmed,
      weights: { ...userState.weights },
      enabled: { ...enabledMap },
      createdAt: new Date().toISOString(),
    };
    persistUserState({
      ...userState,
      activePreset: newPreset.id,
      customPresets: [...userState.customPresets, newPreset],
    });
  };

  const handleDeleteCustomPreset = (presetId: string) => {
    const normalizedPlan = normalizePurchasePlan(userState.purchasePlan);
    persistUserState({
      ...userState,
      activePreset: userState.activePreset === presetId ? 'custom' : userState.activePreset,
      customPresets: userState.customPresets.filter((p) => p.id !== presetId),
      purchasePlan: {
        slips: normalizedPlan.slips.map((slip) =>
          slip.presetId === presetId ? { ...slip, presetId: 'current' } : slip,
        ),
      },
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
    setEnabledMap((prev) => ({ ...prev, [id]: !prev[id] }));
    persistUserState({
      ...userState,
      activePreset: 'custom',
    });
  };

  const handleSaveTickets = () => {
    const presetObj =
      PREDICTOR_PRESETS.find((p) => p.id === userState.activePreset) ||
      userState.customPresets.find((p) => p.id === userState.activePreset);
    const nextSaved = [
      {
        id: `set-${Date.now()}`,
        createdAt: new Date().toISOString(),
        targetRound: nextRound,
        presetName: presetObj?.label ?? '사용자 맞춤 복합',
        purchasePlan: normalizePurchasePlan(userState.purchasePlan),
        tickets: generatedTickets,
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
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-row">
          <div className="brand-area">
            <div className="brand-logo">645</div>
            <div>
              <h1 className="brand-title">LottoPGC</h1>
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
              <BarChart3 size={16} /> 정보 확인
            </button>
            <button
              type="button"
              className={`top-nav-btn ${topMenu === 'predict' ? 'active' : ''}`}
              onClick={() => setTopMenu('predict')}
            >
              <Sparkles size={16} /> 번호 뽑기
            </button>
            <button
              type="button"
              className={`top-nav-btn ${topMenu === 'results' ? 'active' : ''}`}
              onClick={() => setTopMenu('results')}
            >
              <BookmarkCheck size={16} /> 결과 ({userState.savedTickets.length})
            </button>
          </nav>

          <button
            type="button"
            className="btn btn-primary"
            onClick={handleSyncNow}
            disabled={syncing}
          >
            <RefreshCw size={14} />
            {syncing ? '동기화 중...' : '최신 회차 동기화'}
          </button>
        </div>
      </header>

      <div className="workspace-body">
        <aside className="sidebar">
          <div className="sidebar-card">
            <div className="sidebar-section-title">
              {topMenu === 'info'
                ? '정보 확인 메뉴'
                : topMenu === 'predict'
                  ? '번호 뽑기 단계'
                  : '결과 · 검증 메뉴'}
            </div>

            {topMenu === 'info' && (
              <div className="sidebar-menu">
                <button
                  type="button"
                  className={`sidebar-item ${infoSub === 'convergence' ? 'active' : ''}`}
                  onClick={() => setInfoSub('convergence')}
                >
                  <TrendingUp size={16} />
                  <span>확률 · 수렴 주기 분석</span>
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
                  onClick={() => setPredictStep(1)}
                >
                  <span className="step-badge">1</span>
                  <span>내 직감 마킹 (선택)</span>
                </button>
                <button
                  type="button"
                  className={`sidebar-item ${
                    predictStep === 2 ? 'active' : predictStep > 2 ? 'done' : ''
                  }`}
                  onClick={() => setPredictStep(2)}
                >
                  <span className="step-badge">2</span>
                  <span>전략 · 알고리즘 선택</span>
                </button>
                <button
                  type="button"
                  className={`sidebar-item ${
                    predictStep === 3 ? 'active' : predictStep > 3 ? 'done' : ''
                  }`}
                  onClick={() => setPredictStep(3)}
                >
                  <span className="step-badge">3</span>
                  <span>구매 계획</span>
                </button>
                <button
                  type="button"
                  className={`sidebar-item ${predictStep === 4 ? 'active' : ''}`}
                  onClick={() => setPredictStep(4)}
                >
                  <span className="step-badge">4</span>
                  <span>최종 추천 번호</span>
                </button>
              </div>
            )}

            {topMenu === 'results' && (
              <div className="sidebar-menu">
                <button
                  type="button"
                  className={`sidebar-item ${resultsSub === 'saved' ? 'active' : ''}`}
                  onClick={() => setResultsSub('saved')}
                >
                  <BookmarkCheck size={16} />
                  <span>내 저장 번호 &amp; 채점</span>
                </button>
                <button
                  type="button"
                  className={`sidebar-item ${resultsSub === 'backtest' ? 'active' : ''}`}
                  onClick={() => setResultsSub('backtest')}
                >
                  <FlaskConical size={16} />
                  <span>과거 모의실험 (백테스트)</span>
                </button>
              </div>
            )}
          </div>

          <div className="sidebar-card stack-sm">
            <div className="sidebar-section-title" style={{ marginBottom: 4 }}>
              분석 기준 설정
            </div>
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
                <input
                  type="number"
                  className="input-field"
                  style={{ width: 74, padding: '4px 6px', textAlign: 'center' }}
                  min={1}
                  max={latestRound || 2000}
                  value={periodFilter.startRound ?? 1}
                  onChange={(e) =>
                    setPeriodFilter((prev) => ({
                      ...prev,
                      startRound: Number(e.target.value) || 1,
                    }))
                  }
                />
                <span>~</span>
                <input
                  type="number"
                  className="input-field"
                  style={{ width: 74, padding: '4px 6px', textAlign: 'center' }}
                  min={1}
                  max={latestRound || 2000}
                  value={periodFilter.endRound ?? latestRound}
                  onChange={(e) =>
                    setPeriodFilter((prev) => ({
                      ...prev,
                      endRound: Number(e.target.value) || latestRound,
                    }))
                  }
                />
                <span>회</span>
              </div>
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
                    setParams((prev) => ({ ...prev, tolerancePct: val }))
                  }
                  includeBonus={includeBonus}
                />
              )}
              {topMenu === 'info' && infoSub === 'luck' && (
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

              {topMenu === 'predict' && (
                <PredictorTab
                  step={predictStep}
                  onChangeStep={setPredictStep}
                  weights={userState.weights}
                  enabledMap={enabledMap}
                  activePreset={userState.activePreset}
                  customPresets={userState.customPresets}
                  params={params}
                  personalInput={userState.personalInput}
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
                  onChangeParams={setParams}
                  onChangePersonalInput={(next) =>
                    persistUserState({ ...userState, personalInput: next })
                  }
                  onChangePurchasePlan={(next) =>
                    persistUserState({ ...userState, purchasePlan: next })
                  }
                  onChangeFilterConfig={setFilterConfig}
                  onSaveTickets={handleSaveTickets}
                />
              )}

              {topMenu === 'results' && resultsSub === 'saved' && (
                <SavedTab
                  allDraws={allDraws}
                  savedTickets={userState.savedTickets}
                  onDeleteTicketSet={(id) =>
                    persistUserState({
                      ...userState,
                      savedTickets: userState.savedTickets.filter((s) => s.id !== id),
                    })
                  }
                />
              )}
              {topMenu === 'results' && resultsSub === 'backtest' && (
                <BacktestTab
                  allDraws={allDraws}
                  includeBonus={includeBonus}
                  weights={userState.weights}
                  enabledMap={enabledMap}
                  activePreset={userState.activePreset}
                  customPresets={userState.customPresets}
                  params={params}
                  filterConfig={filterConfig}
                  convergedWindow={convergence.convergedWindow}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
};

export default App;
