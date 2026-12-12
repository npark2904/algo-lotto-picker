import React from 'react';
import { NumericInput } from './NumericInput';
import type { AlgorithmParams, CombinationFilterConfig } from '../types/lotto';

/** Recency half-life choices in rounds (0 = off). Phase 9B: refined after the decay experiment. */
const DECAY_OPTIONS = [0, 26, 52, 104, 208];

/** "고급 설정" of the score strategy card: algorithm parameters and combination filters. */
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
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <span>최근 가중 반감기</span>
            <div className="row-wrap">
              <select
                className="input-field"
                style={{ width: 96, padding: '3px 6px' }}
                value={DECAY_OPTIONS.includes(params.decayHalfLife ?? 0) ? params.decayHalfLife ?? 0 : 0}
                onChange={(e) => onChangeParams({ ...params, decayHalfLife: Number(e.target.value) })}
              >
                {DECAY_OPTIONS.map((h) => (
                  <option key={h} value={h}>
                    {h === 0 ? '끔' : `${h}회`}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 11 }}>
            직전 회차 연관·오래 안 나온 번호·평균 수렴 분석에서 최근 회차에 더 무게를 둡니다. 끄면 참고
            기간 안의 회차를 똑같이 셉니다.
          </p>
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
