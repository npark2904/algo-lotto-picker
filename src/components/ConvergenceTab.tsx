import React, { useMemo, useState } from 'react';
import type { ConvergenceAnalysis, LottoDraw, NumberStat } from '../types/lotto';
import { ConvergenceCurveChart } from './ConvergenceCurveChart';
import { FrequencyBarChart } from './FrequencyBarChart';
import { LottoBall } from './LottoBall';

interface ConvergenceTabProps {
  filteredDraws: LottoDraw[];
  stats: NumberStat[];
  expectedRatePct: number;
  convergence: ConvergenceAnalysis;
  tolerancePct: number;
  onChangeTolerance: (val: number) => void;
  includeBonus: boolean;
}

type SortKey = 'num' | 'rateAsc' | 'rateDesc' | 'gapDesc';

export const ConvergenceTab: React.FC<ConvergenceTabProps> = ({
  filteredDraws,
  stats,
  expectedRatePct,
  convergence,
  tolerancePct,
  onChangeTolerance,
  includeBonus,
}) => {
  const [sortBy, setSortBy] = useState<SortKey>('num');

  const sortedStats = useMemo(() => {
    const copy = [...stats];
    if (sortBy === 'rateAsc') return copy.sort((a, b) => a.ratePct - b.ratePct);
    if (sortBy === 'rateDesc') return copy.sort((a, b) => b.ratePct - a.ratePct);
    if (sortBy === 'gapDesc') return copy.sort((a, b) => b.currentGap - a.currentGap);
    return copy.sort((a, b) => a.num - b.num);
  }, [stats, sortBy]);

  const underRepresentedTop6 = useMemo(
    () => [...stats].sort((a, b) => a.zScore - b.zScore).slice(0, 6),
    [stats],
  );

  const overRepresentedTop6 = useMemo(
    () => [...stats].sort((a, b) => b.zScore - a.zScore).slice(0, 6),
    [stats],
  );

  const returnCandidateTop6 = useMemo(() => {
    return [...stats]
      .sort((a, b) => {
        const ra = convergence.numberReturns[a.num];
        const rb = convergence.numberReturns[b.num];
        const urgA = ra?.currentlyUnderMean ? ra.underMeanStreak / Math.max(5, ra.avgReturnDraws) : -1;
        const urgB = rb?.currentlyUnderMean ? rb.underMeanStreak / Math.max(5, rb.avgReturnDraws) : -1;
        if (urgB !== urgA) return urgB - urgA;
        return a.zScore - b.zScore;
      })
      .slice(0, 6);
  }, [stats, convergence]);

  return (
    <div className="stack-md">
      <div className="grid-4">
        <div className="kpi-card">
          <div className="kpi-label">도출된 평균 수렴 주기 (W*)</div>
          <div className="kpi-value" style={{ color: '#fbbf24' }}>
            {convergence.convergedWindow}회
          </div>
          <div className="kpi-note">
            약 {convergence.convergedMonths}개월 ({convergence.convergedYears}년) 관찰 시 평균 편차{' '}
            {tolerancePct.toFixed(1)}%p 이내 안정화
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">평균 복귀 소요 기간</div>
          <div className="kpi-value" style={{ color: '#38bdf8' }}>
            {convergence.avgOverallReturnDraws}회
          </div>
          <div className="kpi-note">
            단기 과소출현 이탈(Z &lt; -1.0) 후 평균 회복까지 걸리는 평균 회차
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">선택 구간 이론 평균 확률</div>
          <div className="kpi-value">{expectedRatePct.toFixed(2)}%</div>
          <div className="kpi-note">
            {includeBonus ? '7/45 (보너스 포함)' : '6/45 (기본 6개)'} · {filteredDraws.length}회차
            기준
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">현재 평균 회귀 유력 Top 6</div>
          <div className="balls-row" style={{ marginTop: 6 }}>
            {returnCandidateTop6.map((s) => (
              <LottoBall key={s.num} num={s.num} size="sm" />
            ))}
          </div>
          <div className="kpi-note">과소 이탈 후 평균 복귀 주기 도달/초과 번호</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">선택 기간 번호별 당첨 확률 (횟수 기준)</h2>
            <p className="card-subtitle">
              막대 위에 마우스를 올리면 출현 횟수, 이론 기대 횟수, 편차(%p), 미출현 기간을 확인할 수
              있습니다.
            </p>
          </div>
          <div className="period-pills">
            <button
              type="button"
              className={`period-btn ${sortBy === 'num' ? 'active' : ''}`}
              onClick={() => setSortBy('num')}
            >
              번호순
            </button>
            <button
              type="button"
              className={`period-btn ${sortBy === 'rateAsc' ? 'active' : ''}`}
              onClick={() => setSortBy('rateAsc')}
            >
              과소출현순
            </button>
            <button
              type="button"
              className={`period-btn ${sortBy === 'rateDesc' ? 'active' : ''}`}
              onClick={() => setSortBy('rateDesc')}
            >
              과다출현순
            </button>
            <button
              type="button"
              className={`period-btn ${sortBy === 'gapDesc' ? 'active' : ''}`}
              onClick={() => setSortBy('gapDesc')}
            >
              장기미출현순
            </button>
          </div>
        </div>

        <FrequencyBarChart stats={sortedStats} expectedRatePct={expectedRatePct} />

        <div className="grid-2" style={{ marginTop: 14 }}>
          <div
            style={{
              background: 'var(--bg-surface-2)',
              borderRadius: 10,
              padding: 12,
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div style={{ fontSize: 12, color: '#93c5fd', fontWeight: 700, marginBottom: 8 }}>
              선택 구간 최다 과소출현 (회귀 기대 콜드 Top 6)
            </div>
            <div className="row-wrap">
              {underRepresentedTop6.map((s) => (
                <div key={s.num} className="row-wrap" style={{ gap: 5 }}>
                  <LottoBall num={s.num} size="sm" />
                  <span style={{ fontSize: 12 }} className="muted">
                    {s.count}회({s.diffPct.toFixed(1)}%p)
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div
            style={{
              background: 'var(--bg-surface-2)',
              borderRadius: 10,
              padding: 12,
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div style={{ fontSize: 12, color: '#fda4af', fontWeight: 700, marginBottom: 8 }}>
              선택 구간 최다 과다출현 (최근 자주 나온 핫 번호 Top 6)
            </div>
            <div className="row-wrap">
              {overRepresentedTop6.map((s) => (
                <div key={s.num} className="row-wrap" style={{ gap: 5 }}>
                  <LottoBall num={s.num} size="sm" />
                  <span style={{ fontSize: 12 }} className="muted">
                    {s.count}회(+{s.diffPct.toFixed(1)}%p)
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">평균 수렴 주기(W*) 분석 곡선</h2>
            <p className="card-subtitle">
              관찰 기간(회차 수)을 늘릴수록 45개 번호의 출현 확률 오차가 이론 평균에
              수렴하는 속도를 전체 과거 이력에서 계산합니다.
            </p>
          </div>
          <div className="row-wrap" style={{ fontSize: 12 }}>
            <span className="muted">수렴 판단 기준 오차:</span>
            <strong>{tolerancePct.toFixed(1)}%p</strong>
            <input
              type="range"
              min={1.5}
              max={4.0}
              step={0.1}
              value={tolerancePct}
              onChange={(e) => onChangeTolerance(Number(e.target.value))}
              style={{ width: 120, accentColor: '#10b981' }}
            />
          </div>
        </div>

        <ConvergenceCurveChart analysis={convergence} />
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">1~45번 상세 확률 및 평균 복귀 테이블</h2>
            <p className="card-subtitle">
              현재 정렬 기준({sortBy === 'num' ? '번호순' : sortBy === 'rateAsc' ? '과소출현순' : sortBy === 'rateDesc' ? '과다출현순' : '장기미출현순'})으로
              전체 번호의 통계를 확인합니다.
            </p>
          </div>
        </div>

        <div className="data-table-wrap" style={{ maxHeight: 380, overflowY: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>번호</th>
                <th>출현 횟수</th>
                <th>당첨 확률</th>
                <th>평균 대비 편차</th>
                <th>편차 지수(Z)</th>
                <th>미출현 회차</th>
                <th>평균 복귀 소요</th>
                <th>현재 이탈 상태</th>
              </tr>
            </thead>
            <tbody>
              {sortedStats.map((s) => {
                const ret = convergence.numberReturns[s.num];
                return (
                  <tr key={s.num}>
                    <td>
                      <LottoBall num={s.num} size="sm" />
                    </td>
                    <td>
                      <strong>{s.count}회</strong>{' '}
                      <span className="muted">(기대 {s.expectedCount.toFixed(1)})</span>
                    </td>
                    <td>{s.ratePct.toFixed(2)}%</td>
                    <td
                      style={{
                        color: s.diffPct < 0 ? '#60a5fa' : s.diffPct > 0 ? '#f87171' : '#94a3b8',
                        fontWeight: 600,
                      }}
                    >
                      {s.diffPct >= 0 ? '+' : ''}
                      {s.diffPct.toFixed(2)}%p
                    </td>
                    <td>{s.zScore.toFixed(2)}</td>
                    <td>{s.currentGap}회</td>
                    <td>{ret ? `${ret.avgReturnDraws}회` : '-'}</td>
                    <td>
                      {ret?.currentlyUnderMean ? (
                        <span className="tag tag-amber">저평가 {ret.underMeanStreak}회째</span>
                      ) : (
                        <span className="tag tag-emerald">평균권</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
