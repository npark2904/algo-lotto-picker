import { LayoutGrid } from 'lucide-react';
import React from 'react';
import type { ArrangementConfig, ArrangementMode } from '../types/lotto';

export interface ArrangementMetric {
  /** Round-hit probability of the current final games under random draws (0~1). */
  hitProb: number;
  /** Same plan with spread arrangement over all 45 numbers (0~1). */
  maxHitProb: number;
  /** Estimated chance that other buyers pick these games, relative to an average combination (1 = average). */
  crowdMultiplier?: number;
}

interface ArrangementCardProps {
  arrangement: ArrangementConfig;
  metric: ArrangementMetric | null;
  onChange: (next: ArrangementConfig) => void;
}

/**
 * Step 3 "번호 배치" card: spread/concentrated mode and the round-hit probability. In spread mode
 * the pool size follows the plan's game count (`recommendedPoolSize`, Phase 7 G5); it is shown,
 * not chosen.
 */
export const ArrangementCard: React.FC<ArrangementCardProps> = ({ arrangement, metric, onChange }) => {
  const setMode = (mode: ArrangementMode) => {
    if (mode !== arrangement.mode) onChange({ ...arrangement, mode });
  };
  const isSpread = arrangement.mode === 'spread';
  const crowdLevel = arrangement.crowdAvoid ?? 0;
  const setCrowd = (level: 0 | 1 | 2) => {
    if (level === crowdLevel) return;
    const { crowdAvoid: _drop, ...rest } = arrangement;
    onChange(level === 0 ? rest : { ...rest, crowdAvoid: level });
  };

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="step-hero-title">
            <LayoutGrid size={20} color="#38bdf8" /> ② 번호 배치
          </h2>
          <p className="step-hero-desc">
            점수가 높은 번호를 후보로 골라, 여러 게임에 겹치지 않게 나눠 담습니다. 한 회차에 5등 이상이
            나올 확률을 가장 크게 바꾸는 설정입니다. 확률이 같은 배치 중에서는 점수가 높은 번호끼리 먼저
            묶습니다.
          </p>
        </div>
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
        <p className="muted" style={{ fontSize: 12.5, margin: '0 0 12px' }}>
          후보 번호 <strong>{arrangement.poolSize >= 45 ? '45개(전체)' : `${arrangement.poolSize}개`}</strong>
          {' · '}게임 수에 맞춰, 회차 당첨 확률이 최고 수준이 되는 개수로 자동으로 정합니다.
        </p>
      )}

      {isSpread && (
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>다른 사람과 덜 겹치는 번호 고르기</div>
          <div className="row-wrap" style={{ gap: 6 }} role="radiogroup" aria-label="다른 사람과 덜 겹치는 번호 고르기">
            {([0, 1, 2] as const).map((level) => (
              <button
                key={level}
                type="button"
                role="radio"
                aria-checked={crowdLevel === level}
                className={`btn btn-sm ${crowdLevel === level ? 'btn-primary' : ''}`}
                onClick={() => setCrowd(level)}
              >
                {level === 0 ? '끔' : level === 1 ? '보통' : '강하게'}
              </button>
            ))}
          </div>
          <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>
            당첨됐을 때 다른 사람과 나눠 가질 가능성을 줄이는 쪽으로 고릅니다. 당첨 확률은 같습니다.
          </p>
          {crowdLevel > 0 && metric?.crowdMultiplier !== undefined && (
            <p className="muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
              이 번호들을 다른 구매자가 고를 가능성(추정): 평균 조합의 약{' '}
              <strong>{metric.crowdMultiplier.toFixed(2)}배</strong>
            </p>
          )}
        </div>
      )}

      <div className="arrangement-metric">
        {metric ? (
          <div>
            추첨이 무작위일 때, 한 회차에 5등 이상이 1게임이라도 나올 확률:{' '}
            <strong>약 {Math.round(metric.hitProb * 100)}%</strong>
          </div>
        ) : (
          <div className="muted">회차 당첨 확률 계산 중...</div>
        )}
      </div>
    </div>
  );
};
