import React, { useState } from 'react';
import { Plus, Sliders, X } from 'lucide-react';
import { NumericInput } from './NumericInput';
import { PREDICTOR_LIST, PREDICTOR_PRESETS } from '../algorithms/registry';
import type {
  AlgorithmParams,
  CombinationFilterConfig,
  CustomPreset,
  PredictorEnabledMap,
  PredictorWeights,
} from '../types/lotto';
import { computeStrategyRatios } from '../utils/strategyRatio';

export interface StrategyDraftConfig {
  weights: PredictorWeights;
  enabled: PredictorEnabledMap;
  params: AlgorithmParams;
  filterConfig: CombinationFilterConfig;
}

interface StrategyEditorModalProps {
  title: string;
  subtitle: string;
  draft: StrategyDraftConfig;
  convergedWindow: number;
  customPresets: CustomPreset[];
  onChangeDraft: React.Dispatch<React.SetStateAction<StrategyDraftConfig | null>>;
  onSaveAsPreset?: (
    label: string,
    weights: PredictorWeights,
    enabled: PredictorEnabledMap,
  ) => void;
  onCancel: () => void;
  onApply: () => void;
  applyLabel?: string;
}

export const StrategyAdvancedPanel: React.FC<{
  params: AlgorithmParams;
  onChangeParams: (next: AlgorithmParams) => void;
  filterConfig: CombinationFilterConfig;
  onChangeFilterConfig: (next: CombinationFilterConfig) => void;
  convergedWindow: number;
  isOpen: boolean;
  onToggle: () => void;
}> = ({
  params,
  onChangeParams,
  filterConfig,
  onChangeFilterConfig,
  convergedWindow,
  isOpen,
  onToggle,
}) => (
  <div>
    <button type="button" className="btn btn-sm" onClick={onToggle}>
      {isOpen
        ? '고급 설정(수렴 윈도우·조합 필터) 닫기 ▲'
        : '고급 설정(수렴 윈도우·조합 필터) 열기 ▼'}
    </button>

    {isOpen && (
      <div
        style={{
          marginTop: 10,
          padding: 14,
          borderRadius: 10,
          background: 'var(--bg-root)',
          border: '1px solid var(--border-subtle)',
        }}
        className="grid-2"
      >
        <div className="stack-sm" style={{ fontSize: 12 }}>
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <span>평균 수렴 기준 윈도우</span>
            <div className="row-wrap">
              <input
                type="number"
                className="input-field"
                style={{ width: 74, padding: '3px 6px' }}
                placeholder={`${convergedWindow}`}
                value={params.convergenceWindowOverride ?? ''}
                onChange={(e) =>
                  onChangeParams({
                    ...params,
                    convergenceWindowOverride: e.target.value ? Number(e.target.value) : null,
                  })
                }
              />
              <span className="muted">회 (비우면 자동 W*={convergedWindow})</span>
            </div>
          </div>
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <span>최근 추세 반영 기간</span>
            <div className="row-wrap">
              <NumericInput
                className="input-field"
                style={{ width: 64, padding: '3px 6px' }}
                min={3}
                max={40}
                value={params.emaHalfLife}
                defaultValue={10}
                onChangeValue={(val) => onChangeParams({ ...params, emaHalfLife: val })}
              />
              <span className="muted">회차</span>
            </div>
          </div>
        </div>

        <div className="stack-sm" style={{ fontSize: 12 }}>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontWeight: 700,
            }}
          >
            <span>비정상 조합 걸러내기 (합계·홀짝·번호 분산도)</span>
            <input
              type="checkbox"
              checked={filterConfig.enabled}
              onChange={(e) =>
                onChangeFilterConfig({ ...filterConfig, enabled: e.target.checked })
              }
            />
          </label>
          {filterConfig.enabled && (
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <span>합계 / 최소 분산도(AC)</span>
              <div className="row-wrap">
                <NumericInput
                  className="input-field"
                  style={{ width: 58, padding: '2px 5px' }}
                  min={21}
                  max={255}
                  value={filterConfig.minSum}
                  defaultValue={90}
                  onChangeValue={(val) =>
                    onChangeFilterConfig({
                      ...filterConfig,
                      minSum: val,
                    })
                  }
                />
                <span>~</span>
                <NumericInput
                  className="input-field"
                  style={{ width: 58, padding: '2px 5px' }}
                  min={21}
                  max={255}
                  value={filterConfig.maxSum}
                  defaultValue={180}
                  onChangeValue={(val) =>
                    onChangeFilterConfig({
                      ...filterConfig,
                      maxSum: val,
                    })
                  }
                />
                <span>/ AC≥</span>
                <NumericInput
                  className="input-field"
                  style={{ width: 48, padding: '2px 5px' }}
                  min={1}
                  max={10}
                  value={filterConfig.minAC}
                  defaultValue={7}
                  onChangeValue={(val) =>
                    onChangeFilterConfig({
                      ...filterConfig,
                      minAC: val,
                    })
                  }
                />
              </div>
            </div>
          )}
        </div>
      </div>
    )}
  </div>
);

export const StrategyEditorModal: React.FC<StrategyEditorModalProps> = ({
  title,
  subtitle,
  draft,
  convergedWindow,
  customPresets,
  onChangeDraft,
  onSaveAsPreset,
  onCancel,
  onApply,
  applyLabel = '적용하기',
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [presetToast, setPresetToast] = useState<string | null>(null);
  const ratioInfo = computeStrategyRatios(draft.weights, draft.enabled);

  const handleSavePreset = () => {
    const trimmed = newPresetName.trim();
    if (!trimmed || !onSaveAsPreset) return;
    onSaveAsPreset(trimmed, { ...draft.weights }, { ...draft.enabled });
    setNewPresetName('');
    setPresetToast(`'${trimmed}' 프리셋이 저장되었습니다.`);
    window.setTimeout(() => setPresetToast(null), 2600);
  };

  return (
    <div
      className="strategy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onCancel}
    >
      <div className="strategy-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="strategy-modal-header">
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>
              <Sliders size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
              {title}
            </h3>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              {subtitle}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onCancel}
            aria-label="커스텀 전략 모달 닫기"
          >
            <X size={14} />
          </button>
        </div>

        <div className="strategy-modal-body">
          <div className="row-wrap" style={{ gap: 6 }}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 700 }}>
              프리셋 채우기:
            </span>
            {PREDICTOR_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="btn btn-sm"
                title={p.description}
                onClick={() =>
                  onChangeDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          weights: { ...p.weights },
                          enabled: { ...p.enabled },
                        }
                      : prev,
                  )
                }
              >
                {p.label}
              </button>
            ))}
            {customPresets.map((cp) => (
              <button
                key={cp.id}
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  onChangeDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          weights: { ...cp.weights },
                          enabled: { ...cp.enabled },
                        }
                      : prev,
                  )
                }
              >
                {cp.label}
              </button>
            ))}
          </div>

          <div className="grid-2">
            {PREDICTOR_LIST.map((pred) => {
              const isOn = draft.enabled[pred.id];
              const weight = draft.weights[pred.id] ?? 0;
              const eff = ratioInfo.items.find((i) => i.id === pred.id)?.effectivePct ?? 0;
              return (
                <div key={pred.id} className="algo-row" style={{ marginBottom: 0 }}>
                  <div className="algo-row-top">
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 7,
                        cursor: 'pointer',
                        fontWeight: 700,
                        fontSize: 13,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={isOn}
                        onChange={() =>
                          onChangeDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  enabled: {
                                    ...prev.enabled,
                                    [pred.id]: !isOn,
                                  },
                                }
                              : prev,
                          )
                        }
                      />
                      {pred.shortName}
                    </label>
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#93c5fd' }}>
                      {!isOn
                        ? 'OFF'
                        : ratioInfo.rawSum !== 100 && weight > 0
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
                      disabled={!isOn}
                      value={weight}
                      onChange={(e) =>
                        onChangeDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                weights: {
                                  ...prev.weights,
                                  [pred.id]: Number(e.target.value),
                                },
                              }
                            : prev,
                        )
                      }
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {onSaveAsPreset && (
            <div
              className="row-wrap"
              style={{
                padding: '9px 11px',
                borderRadius: 10,
                background: 'var(--bg-root)',
                border: '1px solid var(--border-subtle)',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 600 }}>
                조정한 비율을 내 프리셋으로 저장:
              </span>
              <div className="row-wrap" style={{ gap: 6 }}>
                <input
                  type="text"
                  className="input-field"
                  style={{ width: 175, padding: '5px 9px', fontSize: 12 }}
                  placeholder="프리셋 이름 입력"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSavePreset();
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-emerald"
                  disabled={!newPresetName.trim()}
                  onClick={handleSavePreset}
                >
                  <Plus size={13} /> 프리셋 저장
                </button>
              </div>
            </div>
          )}

          {presetToast && (
            <div
              style={{
                padding: '7px 11px',
                borderRadius: 8,
                background: 'rgba(16, 185, 129, 0.14)',
                border: '1px solid rgba(16, 185, 129, 0.35)',
                color: '#6ee7b7',
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {presetToast}
            </div>
          )}

          <StrategyAdvancedPanel
            params={draft.params}
            onChangeParams={(nextParams) =>
              onChangeDraft((prev) => (prev ? { ...prev, params: nextParams } : prev))
            }
            filterConfig={draft.filterConfig}
            onChangeFilterConfig={(nextFilter) =>
              onChangeDraft((prev) => (prev ? { ...prev, filterConfig: nextFilter } : prev))
            }
            convergedWindow={convergedWindow}
            isOpen={showAdvanced}
            onToggle={() => setShowAdvanced((v) => !v)}
          />
        </div>

        <div className="strategy-modal-footer">
          <button type="button" className="btn btn-sm" onClick={onCancel}>
            취소
          </button>
          <button type="button" className="btn btn-primary" onClick={onApply}>
            {applyLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
