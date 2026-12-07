import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Sliders } from 'lucide-react';
import {
  getPresetDisplayLabel,
  isPresetDisabledWithoutPersonal,
  PREDICTOR_PRESETS,
  stripPersonalCondenser,
  usesPersonalCondenser,
} from '../algorithms/registry';
import type {
  CustomPreset,
  PredictorEnabledMap,
  PredictorWeights,
} from '../types/lotto';
import { useBackOverlay } from '../utils/backNavigation';
import { computeStrategyRatios } from '../utils/strategyRatio';

interface StrategyDropdownProps {
  value: string;
  onChange: (nextPresetId: string) => void;
  onOpenCustom?: () => void;
  currentWeights: PredictorWeights;
  currentEnabled: PredictorEnabledMap;
  currentPresetLabel: string;
  customPresets: CustomPreset[];
  slipCustomWeights?: PredictorWeights;
  slipCustomEnabled?: PredictorEnabledMap;
  includeCurrentOption?: boolean;
  currentOptionLabel?: string;
  showCustomEditButton?: boolean;
  ariaLabel?: string;
  variant?: 'paper' | 'dark';
  hasPersonalMarkings?: boolean;
}

interface PreviewTarget {
  id: string;
  title: string;
  description: string;
  weights: PredictorWeights;
  enabled: PredictorEnabledMap;
  isCustomHint?: boolean;
}

export const StrategyDropdown: React.FC<StrategyDropdownProps> = ({
  value,
  onChange,
  onOpenCustom,
  currentWeights,
  currentEnabled,
  currentPresetLabel,
  customPresets,
  slipCustomWeights,
  slipCustomEnabled,
  includeCurrentOption = true,
  currentOptionLabel,
  showCustomEditButton = true,
  ariaLabel,
  variant = 'paper',
  hasPersonalMarkings = true,
}) => {
  const fallbackId = includeCurrentOption ? 'current' : 'balanced';
  const [open, setOpen] = useState(false);
  const [hoveredId, setHoveredId] = useState<string>(
    value && (includeCurrentOption || value !== 'current') ? value : fallbackId,
  );
  const [alignRight, setAlignRight] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const singlePresets = PREDICTOR_PRESETS.filter((p) => p.category === 'single');
  const comboPresets = PREDICTOR_PRESETS.filter((p) => p.category !== 'single');

  const resolveOptionDisplayLabel = (id: string): string => {
    if (id === 'current') {
      if (!includeCurrentOption) {
        const balanced = PREDICTOR_PRESETS.find((p) => p.id === 'balanced') ?? PREDICTOR_PRESETS[0];
        if (balanced) return getPresetDisplayLabel(balanced.id, balanced.label, hasPersonalMarkings);
      }
      return currentOptionLabel ?? `2단계 기본 전략 (${currentPresetLabel})`;
    }
    if (id === 'slip-custom') {
      return '커스텀 (즉석 조정)';
    }
    const builtIn = PREDICTOR_PRESETS.find((p) => p.id === id);
    if (builtIn) return getPresetDisplayLabel(builtIn.id, builtIn.label, hasPersonalMarkings);
    const saved = customPresets.find((cp) => cp.id === id);
    if (saved) return `[내 프리셋] ${saved.label}`;
    return currentOptionLabel ?? `2단계 기본 전략 (${currentPresetLabel})`;
  };

  const resolvePreviewTarget = (id: string): PreviewTarget => {
    if (id === 'current') {
      if (!includeCurrentOption) {
        const balanced = PREDICTOR_PRESETS.find((p) => p.id === 'balanced') ?? PREDICTOR_PRESETS[0];
        if (balanced) {
          const eff =
            !hasPersonalMarkings && balanced.id === 'balanced'
              ? stripPersonalCondenser(balanced.weights, balanced.enabled)
              : { weights: balanced.weights, enabledMap: balanced.enabled };
          return {
            id: balanced.id,
            title: getPresetDisplayLabel(balanced.id, balanced.label, hasPersonalMarkings),
            description: balanced.description,
            weights: eff.weights,
            enabled: eff.enabledMap,
          };
        }
      }
      return {
        id: 'current',
        title: `3단계 기본 전략 (${currentPresetLabel})`,
        description: '3단계에서 조정한 비율과 ON/OFF 설정을 그대로 따라갑니다.',
        weights: currentWeights,
        enabled: currentEnabled,
      };
    }
    if (id === 'slip-custom') {
      const hasCustom = Boolean(slipCustomWeights && slipCustomEnabled);
      return {
        id: 'slip-custom',
        title: '커스텀 (즉석 조정)',
        description: hasCustom
          ? '이 항목에 별도 저장된 커스텀 비율 및 고급 설정입니다. 클릭 시 수정할 수 있습니다.'
          : '클릭하면 팝업 창에서 5개 알고리즘 비율과 고급 설정을 직접 조정할 수 있습니다.',
        weights: slipCustomWeights ?? currentWeights,
        enabled: slipCustomEnabled ?? currentEnabled,
        isCustomHint: true,
      };
    }
    const builtIn = PREDICTOR_PRESETS.find((p) => p.id === id);
    if (builtIn) {
      const eff =
        !hasPersonalMarkings && builtIn.id === 'balanced'
          ? stripPersonalCondenser(builtIn.weights, builtIn.enabled)
          : { weights: builtIn.weights, enabledMap: builtIn.enabled };
      return {
        id: builtIn.id,
        title: getPresetDisplayLabel(builtIn.id, builtIn.label, hasPersonalMarkings),
        description: builtIn.description,
        weights: eff.weights,
        enabled: eff.enabledMap,
      };
    }
    const saved = customPresets.find((cp) => cp.id === id);
    if (saved) {
      return {
        id: saved.id,
        title: saved.label,
        description: '내가 직접 비율을 맞춰 저장해 둔 사용자 프리셋입니다.',
        weights: saved.weights,
        enabled: saved.enabled,
      };
    }
    return {
      id: 'current',
      title: currentPresetLabel,
      description: '현재 조정된 알고리즘 전략입니다.',
      weights: currentWeights,
      enabled: currentEnabled,
    };
  };

  useBackOverlay(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const handleToggleOpen = () => {
    if (!open) {
      setHoveredId(
        value && (includeCurrentOption || value !== 'current') ? value : fallbackId,
      );
      if (rootRef.current && typeof window !== 'undefined') {
        const rect = rootRef.current.getBoundingClientRect();
        // Popover is up to ~480px wide; flip left-aligned -> right-aligned near right viewport edge
        setAlignRight(rect.left + 490 > window.innerWidth - 12);
      }
    }
    setOpen((prev) => !prev);
  };

  const handleSelectOption = (nextId: string) => {
    setOpen(false);
    onChange(nextId);
  };

  const previewTarget = resolvePreviewTarget(hoveredId);
  const ratioInfo = computeStrategyRatios(previewTarget.weights, previewTarget.enabled);

  const renderOption = (
    id: string,
    label: string,
    sub?: string,
    disabled = false,
  ) => {
    const isSelected = value === id;
    const isHovered = hoveredId === id;
    return (
      <button
        key={id}
        type="button"
        disabled={disabled}
        title={disabled ? '1단계 불운 역전 마킹 번호가 없어 비활성화되었습니다' : undefined}
        className={`strategy-dd-option ${isSelected ? 'selected' : ''} ${
          isHovered ? 'hovered' : ''
        }`}
        style={disabled ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}
        onMouseEnter={() => setHoveredId(id)}
        onFocus={() => setHoveredId(id)}
        onClick={() => {
          if (disabled) return;
          handleSelectOption(id);
        }}
      >
        <span className="strategy-dd-option-text">
          <span>
            {label}
            {disabled ? ' (1단계 미마킹)' : ''}
          </span>
          {sub && <span className="strategy-dd-option-sub">{sub}</span>}
        </span>
        {isSelected && <Check size={13} className="strategy-dd-check" />}
      </button>
    );
  };

  return (
    <div
      ref={rootRef}
      className={`strategy-dd-wrap ${variant === 'dark' ? 'dark' : 'paper'}`}
    >
      <div className="strategy-dd-controls">
        <button
          type="button"
          className={`strategy-dd-trigger ${open ? 'open' : ''}`}
          aria-label={ariaLabel}
          aria-expanded={open}
          onClick={handleToggleOpen}
        >
          <span className="strategy-dd-trigger-label">{resolveOptionDisplayLabel(value)}</span>
          <ChevronDown size={13} style={{ flexShrink: 0 }} />
        </button>

        {showCustomEditButton && value === 'slip-custom' && onOpenCustom && (
          <button
            type="button"
            className="plan-slip-custom-btn"
            onClick={() => {
              setOpen(false);
              onOpenCustom();
            }}
            title="커스텀 알고리즘 비율과 고급 설정 조정"
          >
            <Sliders size={11} /> 비율 조정
          </button>
        )}
      </div>

      {open && (
        <>
          <div
            className="strategy-dd-backdrop"
            aria-hidden="true"
            onClick={() => setOpen(false)}
          />
          <div
            className={`strategy-dd-popover ${alignRight ? 'align-right' : ''}`}
            role="listbox"
            aria-label={ariaLabel}
          >
          <div className="strategy-dd-list">
            {includeCurrentOption &&
              renderOption(
                'current',
                currentOptionLabel ?? `2단계 기본 전략 (${currentPresetLabel})`,
              )}

            <div className="strategy-dd-group-title">단일 알고리즘 프리셋</div>
            {singlePresets.map((p) =>
              renderOption(
                p.id,
                p.label,
                undefined,
                !hasPersonalMarkings && usesPersonalCondenser(p.weights, p.enabled),
              ),
            )}

            <div className="strategy-dd-group-title">복합 추천 프리셋</div>
            {comboPresets.map((p) =>
              renderOption(
                p.id,
                getPresetDisplayLabel(p.id, p.label, hasPersonalMarkings),
                undefined,
                isPresetDisabledWithoutPersonal(p.id, p.weights, p.enabled, hasPersonalMarkings),
              ),
            )}

            {customPresets.length > 0 && (
              <>
                <div className="strategy-dd-group-title">내 저장 프리셋</div>
                {customPresets.map((cp) =>
                  renderOption(
                    cp.id,
                    cp.label,
                    undefined,
                    !hasPersonalMarkings && usesPersonalCondenser(cp.weights, cp.enabled),
                  ),
                )}
              </>
            )}

            <div className="strategy-dd-group-title">직접 설정</div>
            {renderOption('slip-custom', '커스텀 (즉석 조정)...')}
          </div>

          <div className="strategy-dd-preview">
            <div className="strategy-dd-preview-head">
              <strong>{previewTarget.title}</strong>
              {ratioInfo.rawSum > 0 && ratioInfo.rawSum !== 100 && (
                <span className="tag tag-amber" style={{ fontSize: 10, padding: '1px 6px' }}>
                  가중치 합 {ratioInfo.rawSum}% → 100% 자동환산
                </span>
              )}
            </div>
            <p className="strategy-dd-preview-desc">{previewTarget.description}</p>

            <div className="strategy-dd-bars">
              {ratioInfo.items.map((item) => {
                const isActive = item.isOn && item.rawWeight > 0;
                return (
                  <div
                    key={item.id}
                    className={`strategy-dd-bar-row ${isActive ? 'active' : 'off'}`}
                  >
                    <div className="strategy-dd-bar-top">
                      <span>{item.shortName}</span>
                      <span>
                        {!item.isOn
                          ? 'OFF'
                          : ratioInfo.rawSum !== 100 && item.rawWeight > 0
                            ? `${item.rawWeight}% (실제 ${item.effectivePct}%)`
                            : `${item.effectivePct}%`}
                      </span>
                    </div>
                    <div className="strategy-dd-bar-track">
                      <div
                        className="strategy-dd-bar-fill"
                        style={{ width: `${isActive ? item.effectivePct : 0}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {previewTarget.isCustomHint && (
              <div className="strategy-dd-preview-hint">
                선택 시 세부 비율 및 고급 설정(수렴 윈도우·조합 필터) 팝업이 열립니다.
              </div>
            )}
          </div>
          </div>
        </>
      )}
    </div>
  );
};
