import { Loader2 } from 'lucide-react';
import React from 'react';
import { AUTO_ARRANGEMENT_RETENTION_OPTIONS } from '../analytics/autoArrangement';
import type { AutoArrangementControls } from '../hooks/useAutoArrangement';
import type { ArrangementConfig } from '../types/lotto';

interface AutoArrangementPanelProps {
  controls: AutoArrangementControls;
  arrangement: ArrangementConfig;
  onChangeAuto: (auto: boolean) => void;
}

/** PRO options of "자동 배치 맞춤" and the table of the last fit (inside the arrangement card). */
export const AutoArrangementPanel: React.FC<AutoArrangementPanelProps> = ({
  controls,
  arrangement,
  onChangeAuto,
}) => {
  const { retention, setRetention, lastResult, running } = controls;
  const isSpread = arrangement.mode === 'spread';
  return (
    <div className="auto-arrangement-panel">
      <div className="row-wrap" style={{ gap: 6 }}>
        <span className="muted" style={{ fontSize: 12, fontWeight: 700 }}>
          자동 배치 기준
        </span>
        {AUTO_ARRANGEMENT_RETENTION_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            className={`btn btn-sm ${retention === opt.value ? 'btn-primary' : ''}`}
            onClick={() => setRetention(opt.value)}
            aria-pressed={retention === opt.value}
          >
            {opt.label}
          </button>
        ))}
        {running && <Loader2 size={14} className="spin-icon" color="#38bdf8" />}
      </div>
      <label className="row-wrap" style={{ gap: 6, fontSize: 12.5, marginTop: 8 }}>
        <input
          type="checkbox"
          checked={Boolean(arrangement.auto)}
          disabled={!isSpread}
          onChange={(e) => onChangeAuto(e.target.checked)}
        />
        구매 계획이 바뀌면 자동으로 다시 맞춤
      </label>
      {lastResult && (
        <div className="auto-arrangement-table" role="table" aria-label="풀 크기별 회차 당첨 확률">
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>
            풀 크기별로, 추첨이 무작위일 때 한 회차에 5등 이상이 1게임이라도 나올 확률입니다. 가장 높은
            값의 {Math.round(retention * 100)}% 이상인 것 중 가장 작은 풀을 골랐습니다.
          </div>
          {lastResult.table.map((row) => {
            const chosen = row.poolSize === lastResult.poolSize;
            const width = lastResult.maxHitProb > 0 ? (row.hitProb / lastResult.maxHitProb) * 100 : 0;
            return (
              <div key={row.poolSize} className={`auto-arrangement-row ${chosen ? 'chosen' : ''}`} role="row">
                <span role="cell">풀 {row.poolSize}</span>
                <span className="auto-arrangement-bar" role="cell">
                  <span style={{ width: `${width}%` }} />
                </span>
                <span role="cell">{(row.hitProb * 100).toFixed(1)}%</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
