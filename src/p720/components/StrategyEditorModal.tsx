import React from 'react';
import { NumericInput } from '../../components/NumericInput';
import type {
  PensionAlgorithmParams,
  PensionFilterConfig,
  PredictorEnabledMap,
  PredictorWeights,
} from '../types/p720';

export interface StrategyDraftConfig {
  weights: PredictorWeights;
  enabled: PredictorEnabledMap;
  params: PensionAlgorithmParams;
  filterConfig: PensionFilterConfig;
}

export const StrategyAdvancedPanel: React.FC<{
  params: PensionAlgorithmParams;
  onChangeParams: (next: PensionAlgorithmParams) => void;
  filterConfig: PensionFilterConfig;
  onChangeFilterConfig: (next: PensionFilterConfig) => void;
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
            <span>최근 추세 반감기(EMA)</span>
            <div className="row-wrap">
              <NumericInput
                className="input-field"
                style={{ width: 64, padding: '3px 6px' }}
                min={3}
                max={40}
                value={params.emaHalfLife}
                defaultValue={12}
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
            <span>비정상 조합 필터 (합계·중복·연번 제한)</span>
            <input
              type="checkbox"
              checked={filterConfig.enabled}
              onChange={(e) =>
                onChangeFilterConfig({ ...filterConfig, enabled: e.target.checked })
              }
            />
          </label>
          {filterConfig.enabled && (
            <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 6 }}>
              <span>6자리 합계 / 최대 중복</span>
              <div className="row-wrap" style={{ gap: 4 }}>
                <NumericInput
                  className="input-field"
                  style={{ width: 52, padding: '2px 5px' }}
                  min={0}
                  max={45}
                  value={filterConfig.minSum}
                  defaultValue={0}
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
                  style={{ width: 52, padding: '2px 5px' }}
                  min={10}
                  max={54}
                  value={filterConfig.maxSum}
                  defaultValue={54}
                  onChangeValue={(val) =>
                    onChangeFilterConfig({
                      ...filterConfig,
                      maxSum: val,
                    })
                  }
                />
                <span>/ 중복≤</span>
                <NumericInput
                  className="input-field"
                  style={{ width: 46, padding: '2px 5px' }}
                  min={1}
                  max={6}
                  value={filterConfig.maxRepeatDigit}
                  defaultValue={3}
                  onChangeValue={(val) =>
                    onChangeFilterConfig({
                      ...filterConfig,
                      maxRepeatDigit: val,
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
