import { ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { PREDICTOR_MAP } from '../algorithms/registry';
import {
  computeAlgorithmScoreboardAsync,
  type AlgorithmScoreboard,
  type AlgorithmScoreRow,
} from '../analytics/algorithmScoreboard';
import { ADAPTIVE_LOOKBACK } from '../analytics/adaptiveWeights';
import type { AdaptiveStrategyControls } from '../hooks/useAdaptiveStrategy';
import type { AlgorithmParams, LottoDraw, PeriodPreset } from '../types/lotto';
import { ProActionButton } from './ProActionButton';

const ROUND_OPTIONS = [30, 50, 100] as const;

const BAND_LABEL: Record<AlgorithmScoreRow['band'], string> = {
  above: '무작위보다 높음',
  within: '무작위 범위 안',
  below: '무작위보다 낮음',
};

interface AlgorithmScoreboardPanelProps {
  isPremium: boolean;
  allDraws: LottoDraw[];
  includeBonus: boolean;
  periodPreset: Exclude<PeriodPreset, 'custom'>;
  params: AlgorithmParams;
  adaptive: AdaptiveStrategyControls;
}

/**
 * "알고리즘 성적표" (free): each algorithm alone, graded on the latest R rounds, with the range a
 * random ranking would land in. Also hosts the two PRO buttons that act on it.
 */
export const AlgorithmScoreboardPanel: React.FC<AlgorithmScoreboardPanelProps> = ({
  isPremium,
  allDraws,
  includeBonus,
  periodPreset,
  params,
  adaptive,
}) => {
  const [open, setOpen] = useState(false);
  const [rounds, setRounds] = useState<number>(30);
  const [board, setBoard] = useState<AlgorithmScoreboard | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || allDraws.length < 2) return;
    let aborted = false;
    setLoading(true);
    void computeAlgorithmScoreboardAsync(
      { allDraws, rounds, periodPreset, params, includeBonus },
      () => aborted,
    ).then((res) => {
      if (aborted || !res) return;
      setBoard(res);
      setLoading(false);
    });
    return () => {
      aborted = true;
    };
  }, [open, allDraws, rounds, periodPreset, params, includeBonus]);

  const rows = board ? [...board.rows].sort((a, b) => b.avgTop15Hits - a.avgTop15Hits) : [];

  return (
    <div className="scoreboard-panel">
      <div className="scoreboard-head">
        <button type="button" className="btn btn-sm" onClick={() => setOpen((v) => !v)}>
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />} 알고리즘 성적표
        </button>
        <div className="scoreboard-actions">
          <ProActionButton
            label="성적표대로 맞추기"
            isPremium={isPremium}
            disabled={adaptive.active || adaptive.computing}
            disabledHint={adaptive.active ? '자동 적응 중에는 비율이 자동으로 맞춰집니다' : undefined}
            onClick={adaptive.applyOnce}
            manualHint="성적표를 보고 이 카드의 알고리즘 슬라이더"
            title={`최근 ${ADAPTIVE_LOOKBACK}회 성적이 무작위보다 나았던 알고리즘에 비율을 나눠 한 번 넣습니다`}
          />
          {adaptive.active ? (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => adaptive.setActive(false)}
              title="지금 비율을 수동 값으로 남기고 자동 적응을 끕니다"
            >
              자동 적응 끄기
            </button>
          ) : (
            <ProActionButton
              label="매주 자동 적응"
              isPremium={isPremium}
              disabled={adaptive.computing}
              onClick={() => adaptive.setActive(true)}
              manualHint="매주 성적표를 보고 이 카드의 알고리즘 슬라이더"
              title={`새 회차가 반영될 때마다 최근 ${ADAPTIVE_LOOKBACK}회 성적으로 비율을 다시 맞춥니다`}
            />
          )}
        </div>
      </div>

      {open && (
        <div className="scoreboard-body">
          <div className="row-wrap" style={{ gap: 6 }}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 700 }}>
              평가 회차:
            </span>
            {ROUND_OPTIONS.map((r) => (
              <button
                key={r}
                type="button"
                className={`btn btn-sm ${rounds === r ? 'btn-primary' : ''}`}
                onClick={() => setRounds(r)}
              >
                최근 {r}회
              </button>
            ))}
          </div>
          <p className="scoreboard-note">
            최근 {board?.rounds ?? rounds}회의 성적입니다. 무작위 범위 안이면 우연과 구별되지 않습니다.
            {board && (
              <>
                {' '}
                무작위 범위: 상위 15개 적중 평균 {board.randomBand[0].toFixed(2)}~
                {board.randomBand[1].toFixed(2)}개.
              </>
            )}
            {' '}각 회차는 그 회차 이전 데이터로만 평가합니다. 불운 역전은 마킹에 따라 달라져 제외합니다.
          </p>
          {loading && (
            <div className="muted" style={{ fontSize: 12 }}>
              <Loader2 size={13} className="spin-icon" /> 회차별로 계산하는 중…
            </div>
          )}
          {board && (
            <table className="data-table scoreboard-table">
              <thead>
                <tr>
                  <th>알고리즘</th>
                  <th>상위 15개 적중 평균</th>
                  <th>무작위 범위와 비교</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} title={`회차별 AUC 평균 ${row.avgAuc.toFixed(3)} (0.5가 무작위)`}>
                    <td>{PREDICTOR_MAP[row.id].shortName}</td>
                    <td>{row.avgTop15Hits.toFixed(2)}개</td>
                    <td className={`scoreboard-band ${row.band}`}>{BAND_LABEL[row.band]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
};
