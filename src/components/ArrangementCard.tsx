import { LayoutGrid } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { ArrangementConfig, ArrangementMode } from '../types/lotto';
import { MAX_POOL_SIZE, MIN_POOL_SIZE, recommendedPoolSize } from '../utils/purchasePlan';

export interface ArrangementMetric {
  /** Round-hit probability of the current final games under random draws (0~1). */
  hitProb: number;
  /** Same plan with spread arrangement over all 45 numbers (0~1). */
  maxHitProb: number;
}

interface ArrangementCardProps {
  arrangement: ArrangementConfig;
  distinctGames: number;
  metric: ArrangementMetric | null;
  onChange: (next: ArrangementConfig) => void;
  /** Rendered next to the title (Phase 4: PRO auto arrangement). */
  headerAction?: React.ReactNode;
  /** Rendered under the slider (Phase 4: auto arrangement table). */
  children?: React.ReactNode;
}

/** Step 3 "번호 배치" card: spread/concentrated mode, pool size, round-hit probability. */
export const ArrangementCard: React.FC<ArrangementCardProps> = ({
  arrangement,
  distinctGames,
  metric,
  onChange,
  headerAction,
  children,
}) => {
  const recommended = recommendedPoolSize(distinctGames);
  // local draft while dragging; committed on release so the state is not saved on every step
  const [draftPool, setDraftPool] = useState(arrangement.poolSize);
  useEffect(() => setDraftPool(arrangement.poolSize), [arrangement.poolSize]);

  const setMode = (mode: ArrangementMode) => {
    if (mode !== arrangement.mode) onChange({ ...arrangement, mode });
  };
  const commitPool = () => {
    if (draftPool !== arrangement.poolSize) onChange({ ...arrangement, poolSize: draftPool });
  };

  const isSpread = arrangement.mode === 'spread';
  const ratioPct =
    metric && metric.maxHitProb > 0 ? Math.round((metric.hitProb / metric.maxHitProb) * 100) : null;

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="step-hero-title">
            <LayoutGrid size={20} color="#38bdf8" /> ② 번호 배치
          </h2>
          <p className="step-hero-desc">
            점수가 높은 번호 몇 개를 후보로 골라, 여러 게임에 겹치지 않게 나눠 담습니다. 한 회차에 5등
            이상이 나올 확률을 가장 크게 바꾸는 설정입니다. 후보 번호가 적을수록 점수 전략을 더 따르고,
            많을수록 확률이 높아집니다.
          </p>
        </div>
        {headerAction}
      </div>

      <div className="row-wrap" style={{ gap: 6, marginBottom: 12 }} role="radiogroup" aria-label="번호 배치 방식">
        <button
          type="button"
          role="radio"
          aria-checked={isSpread}
          className={`btn btn-sm ${isSpread ? 'btn-primary' : ''}`}
          onClick={() => setMode('spread')}
        >
          분산 배치(권장)
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={!isSpread}
          className={`btn btn-sm ${!isSpread ? 'btn-primary' : ''}`}
          onClick={() => setMode('concentrated')}
        >
          집중 배치
        </button>
        {!isSpread && (
          <span className="muted" style={{ fontSize: 12 }}>
            점수 합이 높은 조합부터 고릅니다. 게임끼리 번호가 많이 겹칩니다.
          </span>
        )}
      </div>

      {isSpread && (
        <div className="arrangement-pool-row">
          <label htmlFor="arrangement-pool" style={{ fontSize: 12, fontWeight: 700, minWidth: 92 }}>
            후보 번호 {draftPool}개
          </label>
          <input
            id="arrangement-pool"
            type="range"
            min={MIN_POOL_SIZE}
            max={MAX_POOL_SIZE}
            step={1}
            value={draftPool}
            onChange={(e) => setDraftPool(Number(e.target.value))}
            onPointerUp={commitPool}
            onTouchEnd={commitPool}
            onKeyUp={commitPool}
            onBlur={commitPool}
            style={{ flex: 1 }}
          />
          <button
            type="button"
            className="btn btn-sm"
            title={`서로 다른 ${distinctGames}게임 기준으로 권장하는 후보 번호 개수`}
            onClick={() => {
              setDraftPool(recommended);
              if (recommended !== arrangement.poolSize) {
                onChange({ ...arrangement, poolSize: recommended });
              }
            }}
          >
            권장 {recommended}
          </button>
        </div>
      )}

      <div className="arrangement-metric">
        {metric ? (
          <>
            <div>
              추첨이 무작위일 때, 한 회차에 5등 이상이 1게임이라도 나올 확률:{' '}
              <strong>약 {Math.round(metric.hitProb * 100)}%</strong>
            </div>
            {ratioPct !== null && (
              <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                같은 게임 수로 낼 수 있는 최대치의 약 {ratioPct}%
              </div>
            )}
          </>
        ) : (
          <div className="muted">회차 당첨 확률 계산 중...</div>
        )}
      </div>

      {children}
    </div>
  );
};
