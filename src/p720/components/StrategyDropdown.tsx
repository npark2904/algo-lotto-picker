import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Sliders } from 'lucide-react';
import { PREDICTOR_PRESETS, usesPersonalCondenser } from '../algorithms/registry';
import type { CustomPreset, PredictorEnabledMap, PredictorWeights } from '../types/p720';
import { useBackOverlay } from '../../utils/backNavigation';
import { computeStrategyRatios } from '../utils/strategyRatio';

interface StrategyDropdownProps {
  value: string;
  onChange: (nextPresetId: string) => void;
  onOpenCustom?: () => void;
  currentWeights: PredictorWeights;
  currentEnabled: PredictorEnabledMap;
  currentPresetLabel: string;
  customPresets: CustomPreset[];
  slotCustomWeights?: PredictorWeights;
  slotCustomEnabled?: PredictorEnabledMap;
  includeCurrentOption?: boolean;
  currentOptionLabel?: string;
  showCustomEditButton?: boolean;
  ariaLabel?: string;
  variant?: 'paper' | 'dark';
  hasPersonalMarkings?: boolean;
}

export const StrategyDropdown: React.FC<StrategyDropdownProps> = ({
  value,
  onChange,
  onOpenCustom,
  currentWeights,
  currentEnabled,
  currentPresetLabel,
  customPresets,
  slotCustomWeights,
  slotCustomEnabled,
  includeCurrentOption = true,
  currentOptionLabel,
  showCustomEditButton = true,
  ariaLabel,
  variant = 'dark',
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
      return currentOptionLabel ?? `3단계 기본 전략 (${currentPresetLabel})`;
    }
    if (id === 'slot-custom') {
      return '커스텀 (즉석 조정)';
    }
    const builtIn = PREDICTOR_PRESETS.find((p) => p.id === id);
    if (builtIn) return builtIn.label;
    const saved = customPresets.find((cp) => cp.id === id);
    if (saved) return `[내 프리셋] ${saved.label}`;
    return currentOptionLabel ?? `3단계 기본 전략 (${currentPresetLabel})`;
  };

  const resolvePreviewTarget = (id: string) => {
    if (id === 'current') {
      return {
        id: 'current',
        title: `3단계 기본 전략 (${currentPresetLabel})`,
        description: '3단계에서 조정한 비율과 ON/OFF 설정을 그대로 따라갑니다.',
        weights: currentWeights,
        enabled: currentEnabled,
        isCustomHint: false,
      };
    }
    if (id === 'slot-custom') {
      return {
        id: 'slot-custom',
        title: '커스텀 (즉석 조정)',
        description: '클릭하면 팝업 창에서 이 구매 항목 전용 비율과 고급 설정을 조정할 수 있습니다.',
        weights: slotCustomWeights ?? currentWeights,
        enabled: slotCustomEnabled ?? currentEnabled,
        isCustomHint: true,
      };
    }
    const builtIn = PREDICTOR_PRESETS.find((p) => p.id === id);
    if (builtIn) {
      return {
        id: builtIn.id,
        title: builtIn.label,
        description: builtIn.description,
        weights: builtIn.weights,
        enabled: builtIn.enabled,
        isCustomHint: false,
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
        isCustomHint: false,
      };
    }
    return {
      id: 'current',
      title: currentPresetLabel,
      description: '현재 조정된 알고리즘 전략입니다.',
      weights: currentWeights,
      enabled: currentEnabled,
      isCustomHint: false,
    };
  };

  useBackOverlay(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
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
      setHoveredId(value && (includeCurrentOption || value !== 'current') ? value : fallbackId);
      if (rootRef.current && typeof window !== 'undefined') {
        const rect = rootRef.current.getBoundingClientRect();
        setAlignRight(rect.left + 490 > window.innerWidth - 12);
      }
    }
    setOpen((p) => !p);
  };

  const previewTarget = resolvePreviewTarget(hoveredId);
  const ratioInfo = computeStrategyRatios(previewTarget.weights, previewTarget.enabled);

  const renderOption = (id: string, label: string, disabled = false) => {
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
          setOpen(false);
          onChange(id);
        }}
      >
        <span className="strategy-dd-option-text">
          <span>
            {label}
            {disabled ? ' (1단계 미마킹)' : ''}
          </span>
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

        {showCustomEditButton && value === 'slot-custom' && onOpenCustom && (
          <button
            type="button"
            className="plan-slip-custom-btn"
            onClick={() => {
              setOpen(false);
              onOpenCustom();
            }}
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
                renderOption('current', currentOptionLabel ?? `3단계 기본 전략 (${currentPresetLabel})`)}

              <div className="strategy-dd-group-title">단일 알고리즘 프리셋</div>
              {singlePresets.map((p) =>
                renderOption(
                  p.id,
                  p.label,
                  !hasPersonalMarkings && usesPersonalCondenser(p.weights, p.enabled),
                ),
              )}

              <div className="strategy-dd-group-title">복합 추천 프리셋</div>
              {comboPresets.map((p) =>
                renderOption(
                  p.id,
                  p.label,
                  !hasPersonalMarkings && usesPersonalCondenser(p.weights, p.enabled),
                ),
              )}

              {customPresets.length > 0 && (
                <>
                  <div className="strategy-dd-group-title">내 저장 프리셋</div>
                  {customPresets.map((cp) =>
                    renderOption(
                      cp.id,
                      cp.label,
                      !hasPersonalMarkings && usesPersonalCondenser(cp.weights, cp.enabled),
                    ),
                  )}
                </>
              )}

              <div className="strategy-dd-group-title">직접 설정</div>
              {renderOption('slot-custom', '커스텀 (즉석 조정)...')}
            </div>

            <div className="strategy-dd-preview">
              <div className="strategy-dd-preview-head">
                <strong>{previewTarget.title}</strong>
                {ratioInfo.rawSum > 0 && ratioInfo.rawSum !== 100 && (
                  <span className="tag tag-amber" style={{ fontSize: 10, padding: '1px 6px' }}>
                    가중치 합 {ratioInfo.rawSum}% → 100% 환산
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
                        <span>{!item.isOn ? 'OFF' : `${item.effectivePct}%`}</span>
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
            </div>
          </div>
        </>
      )}
    </div>
  );
};
