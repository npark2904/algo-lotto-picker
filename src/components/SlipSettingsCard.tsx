import { Ban, ChevronDown, ChevronUp, Pin } from 'lucide-react';
import React, { useState } from 'react';
import { ProActionButton } from './ProActionButton';
import type {
  CustomPreset,
  PredictorEnabledMap,
  PredictorWeights,
  SlipPlan,
} from '../types/lotto';
import { formatSlipGroupsSummary, type PurchasePlanSummary } from '../utils/purchasePlan';
import type { SlipNumberTab } from './SlipNumberModal';
import { StrategyDropdown } from './StrategyDropdown';

interface SlipSettingsCardProps {
  isPremium: boolean;
  planSlips: SlipPlan[];
  planSummary: PurchasePlanSummary;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  currentPresetLabel: string;
  customPresets: CustomPreset[];
  resolvedDefaultSlipPresetId: string;
  hasStep1PersonalPicks: boolean;
  onSelectSlipStrategy: (slipIdx: number, presetId: string) => void;
  onOpenSlipCustomModal: (slipIdx: number) => void;
  onOpenSlipNumberModal: (slipIdx: number, tab: SlipNumberTab) => void;
  onToggleSlipAllowDuplicate: (slipIdx: number, allow: boolean) => void;
  /** PRO: opens the per-slip strategy optimizer. */
  onOpenComboOptimizer: () => void;
  comboOptimizerDisabled?: boolean;
}

/** Step 3 "용지별 설정" card (collapsed by default): per-slip strategy, fixed/excluded numbers, duplicates. */
export const SlipSettingsCard: React.FC<SlipSettingsCardProps> = ({
  isPremium,
  planSlips,
  planSummary,
  weights,
  enabledMap,
  currentPresetLabel,
  customPresets,
  resolvedDefaultSlipPresetId,
  hasStep1PersonalPicks,
  onSelectSlipStrategy,
  onOpenSlipCustomModal,
  onOpenSlipNumberModal,
  onToggleSlipAllowDuplicate,
  onOpenComboOptimizer,
  comboOptimizerDisabled = false,
}) => {
  const [open, setOpen] = useState(false);
  const customizedCount = planSlips.filter(
    (s) =>
      (s.presetId && s.presetId !== 'current') ||
      (s.fixedNumbers?.length ?? 0) > 0 ||
      (s.excludedNumbers?.length ?? 0) > 0 ||
      s.allowSameNumbersWithOtherSets,
  ).length;

  return (
    <div className="card">
      <div className="card-header">
        <button
          type="button"
          className="bt-collapse-toggle"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          <span>
            <strong style={{ fontSize: 14 }}>용지별 설정</strong>
            <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
              용지 {planSummary.slipCount}장 · {planSummary.totalGames}게임
              {customizedCount > 0 ? ` · ${customizedCount}장 개별 설정` : ' · 모두 기본 전략'}
            </span>
          </span>
        </button>
        <ProActionButton
          label="자동 용지별 배분"
          isPremium={isPremium}
          disabled={comboOptimizerDisabled || planSummary.slipCount < 2}
          disabledHint={planSummary.slipCount < 2 ? '용지가 2장 이상일 때 쓸 수 있습니다' : undefined}
          onClick={onOpenComboOptimizer}
          manualHint="이 카드의 용지별 전략 선택"
          title="과거 구간에서 성적이 좋았던 용지별 전략 조합을 찾습니다"
        />
      </div>

      {open && (
        <>
          <p className="muted" style={{ fontSize: 12, margin: '0 0 10px' }}>
            용지마다 다른 전략, 고정수·제외수, 다른 용지와 같은 번호 허용 여부를 정할 수 있습니다.
          </p>
        <div className="plan-slips-grid">
          {planSlips.map((slip, sIdx) => {
            const hasExplicitPreset = Boolean(slip.presetId && slip.presetId !== 'current');
            const effectivePresetId = hasExplicitPreset
              ? (slip.presetId as string)
              : resolvedDefaultSlipPresetId;
            const effectiveCustomWeights = hasExplicitPreset
              ? slip.customWeights
              : (slip.customWeights ?? weights);
            const effectiveCustomEnabled = hasExplicitPreset
              ? slip.customEnabled
              : (slip.customEnabled ?? enabledMap);
            const fixedCnt = slip.fixedNumbers?.length ?? 0;
            const excludedCnt = slip.excludedNumbers?.length ?? 0;

            return (
              <div key={slip.id} className="plan-slip bt-plan-slip-compact">
                <div className="plan-slip-header">
                  <div className="row-wrap" style={{ gap: 8 }}>
                    <span className="plan-slip-num">{sIdx + 1}</span>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 800, lineHeight: 1.2 }}>
                        로또 6/45 · {sIdx + 1}번째 용지
                      </div>
                      <div style={{ fontSize: 11, opacity: 0.92 }}>
                        구매 {slip.rows.length}게임 · {(slip.rows.length * 1000).toLocaleString()}
                        원
                      </div>
                    </div>
                  </div>
                  <span className="bt-slip-group-pill">
                    {formatSlipGroupsSummary(slip.rows)}
                  </span>
                </div>

                <div className="plan-slip-strategy">
                  <span className="plan-slip-strategy-label">적용 전략</span>
                  <StrategyDropdown
                    value={effectivePresetId}
                    onChange={(nextId) => onSelectSlipStrategy(sIdx, nextId)}
                    onOpenCustom={() => onOpenSlipCustomModal(sIdx)}
                    currentWeights={weights}
                    currentEnabled={enabledMap}
                    currentPresetLabel={currentPresetLabel}
                    customPresets={customPresets}
                    slipCustomWeights={effectiveCustomWeights}
                    slipCustomEnabled={effectiveCustomEnabled}
                    includeCurrentOption={false}
                    hasPersonalMarkings={hasStep1PersonalPicks}
                    ariaLabel={`${sIdx + 1}번째 용지 적용 전략`}
                    variant="paper"
                  />
                </div>

                <div className="plan-slip-numbers-bar bt-slip-numbers-compact">
                  <button
                    type="button"
                    className={`plan-slip-num-pill ${fixedCnt > 0 ? 'has-fixed' : ''}`}
                    onClick={() => onOpenSlipNumberModal(sIdx, 'fixed')}
                    title="이 용지에 무조건 포함할 고정수 설정"
                  >
                    <Pin size={12} style={{ flexShrink: 0 }} />
                    <span>고정수 {fixedCnt > 0 ? slip.fixedNumbers!.join(',') : '없음'}</span>
                  </button>
                  <button
                    type="button"
                    className={`plan-slip-num-pill ${excludedCnt > 0 ? 'has-excluded' : ''}`}
                    onClick={() => onOpenSlipNumberModal(sIdx, 'excluded')}
                    title="이 용지에서 완전히 제외할 번호 설정"
                  >
                    <Ban size={12} style={{ flexShrink: 0 }} />
                    <span>
                      제외수 {excludedCnt > 0 ? slip.excludedNumbers!.join(',') : '없음'}
                    </span>
                  </button>
                </div>

                <div className="dup-switch-row paper">
                  <span className="dup-switch-label">다른 세트와 같은 번호 허용</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(slip.allowSameNumbersWithOtherSets)}
                    aria-label={`${sIdx + 1}번째 용지 다른 세트와 같은 번호 허용`}
                    className={`dup-switch-btn ${slip.allowSameNumbersWithOtherSets ? 'on' : 'off'}`}
                    onClick={() =>
                      onToggleSlipAllowDuplicate(sIdx, !slip.allowSameNumbersWithOtherSets)
                    }
                  >
                    <span className="dup-switch-track">
                      <span className="dup-switch-thumb" />
                    </span>
                    <span className="dup-switch-state">
                      {slip.allowSameNumbersWithOtherSets ? 'ON' : 'OFF'}
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        </>
      )}
    </div>
  );
};
