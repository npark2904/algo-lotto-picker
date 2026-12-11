import { Plus, Sliders, X } from 'lucide-react';
import { ProActionButton } from './ProActionButton';
import React, { useState } from 'react';
import { describePeriodUsage } from '../algorithms/learningWindow';
import {
  getPresetDisplayLabel,
  isPresetDisabledWithoutPersonal,
  PREDICTOR_LIST,
  PREDICTOR_PRESETS,
  stripPersonalCondenser,
  usesPersonalCondenser,
} from '../algorithms/registry';
import type {
  AlgorithmParams,
  CombinationFilterConfig,
  CustomPreset,
  LottoDraw,
  PeriodPreset,
  PredictorEnabledMap,
  PredictorId,
  PredictorWeights,
} from '../types/lotto';
import { computeStrategyRatios } from '../utils/strategyRatio';
import { StrategyAdvancedPanel } from './StrategyEditorModal';
import { AlgorithmScoreboardPanel } from './AlgorithmScoreboardPanel';
import { ADAPTIVE_LOOKBACK } from '../analytics/adaptiveWeights';
import type { AdaptiveStrategyControls } from '../hooks/useAdaptiveStrategy';

const PREDICT_PERIOD_OPTIONS: { id: Exclude<PeriodPreset, 'custom'>; label: string }[] = [
  { id: '3m', label: '최근 3개월' },
  { id: '6m', label: '최근 6개월' },
  { id: '1y', label: '최근 1년' },
  { id: '3y', label: '최근 3년' },
  { id: 'all', label: '전체' },
];

interface StrategyScoreCardProps {
  isPremium: boolean;
  predictPeriodPreset: Exclude<PeriodPreset, 'custom'>;
  onChangePredictPeriodPreset: (next: Exclude<PeriodPreset, 'custom'>) => void;
  hasPersonalMarkings: boolean;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  activePreset: string;
  customPresets: CustomPreset[];
  params: AlgorithmParams;
  filterConfig: CombinationFilterConfig;
  convergedWindow: number;
  onSelectPreset: (presetId: string) => void;
  onAddCustomPreset: (label: string) => void;
  onDeleteCustomPreset: (presetId: string) => void;
  onChangeWeight: (id: PredictorId, val: number) => void;
  onTogglePredictor: (id: PredictorId) => void;
  onChangeParams: (next: AlgorithmParams) => void;
  onChangeFilterConfig: (next: CombinationFilterConfig) => void;
  /** PRO: opens the ratio optimizer (rendered by BacktestTab). */
  onOpenRatioOptimizer: () => void;
  ratioOptimizerDisabled?: boolean;
  /** For the algorithm scoreboard. */
  allDraws: LottoDraw[];
  includeBonus: boolean;
  adaptive: AdaptiveStrategyControls;
}

/** Step 3 "점수 전략" card: reference period, presets, algorithm sliders, advanced settings. */
export const StrategyScoreCard: React.FC<StrategyScoreCardProps> = ({
  isPremium,
  predictPeriodPreset,
  onChangePredictPeriodPreset,
  hasPersonalMarkings,
  weights,
  enabledMap,
  activePreset,
  customPresets,
  params,
  filterConfig,
  convergedWindow,
  onSelectPreset,
  onAddCustomPreset,
  onDeleteCustomPreset,
  onChangeWeight,
  onTogglePredictor,
  onChangeParams,
  onChangeFilterConfig,
  onOpenRatioOptimizer,
  ratioOptimizerDisabled = false,
  allDraws,
  includeBonus,
  adaptive,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [step1Toast, setStep1Toast] = useState<string | null>(null);

  const effectiveTuningStrategy = !hasPersonalMarkings
    ? stripPersonalCondenser(weights, enabledMap)
    : { weights, enabledMap };
  const singlePresets = PREDICTOR_PRESETS.filter((p) => p.category === 'single');
  const comboPresets = PREDICTOR_PRESETS.filter((p) => p.category !== 'single');
  const step2RatioInfo = computeStrategyRatios(
    effectiveTuningStrategy.weights,
    effectiveTuningStrategy.enabledMap,
  );

  const handleSaveNewPreset = () => {
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    onAddCustomPreset(trimmed);
    setNewPresetName('');
    setStep1Toast(`'${trimmed}' 사용자 정의 프리셋이 저장되었습니다.`);
    setTimeout(() => setStep1Toast(null), 2800);
  };

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="step-hero-title">
            <Sliders size={20} color="#38bdf8" /> 점수 전략
          </h2>
          <p className="step-hero-desc">
            알고리즘이 참고할 데이터 기간과 비율을 정합니다. 점수가 높은 번호가 번호 배치의 후보가 됩니다.
          </p>
        </div>
        <ProActionButton
          label="자동 전략 찾기"
          isPremium={isPremium}
          disabled={ratioOptimizerDisabled}
          onClick={onOpenRatioOptimizer}
          manualHint="이 카드의 알고리즘 비율과 아래 검증 카드의 비교 목록"
          title="과거 구간에서 성적이 좋았던 알고리즘 비율을 5% 단위로 찾습니다"
        />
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

      <AlgorithmScoreboardPanel
        isPremium={isPremium}
        allDraws={allDraws}
        includeBonus={includeBonus}
        periodPreset={predictPeriodPreset}
        params={params}
        adaptive={adaptive}
      />

      {adaptive.active && (
        <div className="adaptive-banner">
          <strong>자동 적응 중</strong>
          <span>
            새 회차가 반영될 때마다 최근 {ADAPTIVE_LOOKBACK}회 성적으로 비율을 다시 계산합니다. 아래 슬라이더는
            지금 계산된 비율을 보여 주며 직접 바꿀 수 없습니다. 끄면 이 비율이 수동 값으로 남습니다.
            {adaptive.computing && ' (다시 계산하는 중…)'}
            {adaptive.lastResult?.usedFallback &&
              ' 최근 성적이 무작위보다 나은 알고리즘이 없어 균형 복합 비율을 씁니다.'}
          </span>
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
                    disabled={lockedByStep1 || adaptive.active}
                    checked={isOn}
                    onChange={() => {
                      if (!lockedByStep1) onTogglePredictor(pred.id);
                    }}
                  />
                  {pred.shortName}
                  <span
                    className="algo-period-badge"
                    title={
                      pred.periodUsage?.kind === 'window'
                        ? '위에서 고른 참고 기간의 데이터로 학습합니다.'
                        : '참고 기간과 관계없이 전체 이력을 사용합니다.'
                    }
                  >
                    {describePeriodUsage(pred.periodUsage)}
                  </span>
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
                  disabled={!isOn || lockedByStep1 || adaptive.active}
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
  );
};
