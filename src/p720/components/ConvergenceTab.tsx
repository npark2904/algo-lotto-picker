import React, { useMemo, useState } from 'react';
import {
  DIGIT_POS_LABELS,
  DIGIT_POSITIONS,
  type AllSlotFrequencies,
  type ConvergenceAnalysis,
  type DigitPos,
  type PensionDraw,
} from '../types/p720';
import { ConvergenceCurveChart } from './ConvergenceCurveChart';
import { DigitHeatmapTable, SlotFrequencyChart } from './SlotFrequencyChart';

interface ConvergenceTabProps {
  filteredDraws: PensionDraw[];
  slotFrequencies: AllSlotFrequencies;
  convergence: ConvergenceAnalysis;
  tolerancePct: number;
  onChangeTolerance: (val: number) => void;
  includeBonus: boolean;
}

type ActiveSlotTab = 'heatmap' | 'group' | DigitPos;

export const ConvergenceTab: React.FC<ConvergenceTabProps> = ({
  filteredDraws,
  slotFrequencies,
  convergence,
  tolerancePct,
  onChangeTolerance,
  includeBonus,
}) => {
  const [slotTab, setSlotTab] = useState<ActiveSlotTab>(5); // default to '일' (7th rank key slot)
  const [curveMode, setCurveMode] = useState<'digits' | 'group'>('digits');

  const activeStats = useMemo(() => {
    if (slotTab === 'group') return slotFrequencies.group;
    if (typeof slotTab === 'number') return slotFrequencies.digits[slotTab];
    return [];
  }, [slotTab, slotFrequencies]);

  const activeSlotLabel =
    slotTab === 'group'
      ? '조 (1~5조)'
      : typeof slotTab === 'number'
        ? `${DIGIT_POS_LABELS[slotTab]}자리 (0~9)`
        : '6자리 전체 히트맵';

  const expectedPct = slotTab === 'group' ? 20 : 10;

  // Most under-represented digit per position (1..6) for quick summary
  const topUnderDigits = useMemo(
    () =>
      DIGIT_POSITIONS.map((pos) => {
        const sorted = [...slotFrequencies.digits[pos]].sort((a, b) => a.zScore - b.zScore);
        return sorted[0];
      }),
    [slotFrequencies],
  );

  return (
    <div className="stack-md">
      <div className="grid-4">
        <div className="kpi-card">
          <div className="kpi-label">6자리 평균 수렴 주기 (W*)</div>
          <div className="kpi-value" style={{ color: '#fbbf24' }}>
            {convergence.convergedWindow}회
          </div>
          <div className="kpi-note">
            약 {convergence.convergedMonths}개월 ({convergence.convergedYears}년) 관찰 시 평균 편차{' '}
            {tolerancePct.toFixed(1)}%p 이내 안정화
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">조(1~5) 수렴 주기 · 복귀 기간</div>
          <div className="kpi-value" style={{ color: '#38bdf8' }}>
            {convergence.groupConvergedWindow}회
          </div>
          <div className="kpi-note">
            평균 이탈 복귀 소요 {convergence.avgOverallReturnDraws}회 · {filteredDraws.length}회차
            조회
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">이론 평균 확률</div>
          <div className="kpi-value">10.0% / 20.0%</div>
          <div className="kpi-note">
            자릿수 1/10 ({includeBonus ? '보너스 포함 2배 관측' : '1등 기준'}) · 조 1/5
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">자리별 최다 결손(회귀 기대)</div>
          <div className="row-wrap" style={{ gap: 5, marginTop: 6 }}>
            {topUnderDigits.map((s, pos) => (
              <span key={pos} className="tag tag-blue" style={{ fontSize: 11 }}>
                {DIGIT_POS_LABELS[pos]}:{s?.val ?? 0}
              </span>
            ))}
          </div>
          <div className="kpi-note">선택 구간 내 Z-score 최저 숫자 조합</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">7개 슬롯별 출현 확률 · 편차 분석</h2>
            <p className="card-subtitle">
              조(1~5)와 십만~일 6개 자리는 독립 확률 공간을 가집니다. 슬롯 탭을 눌러 자리별
              과소/과다 출현을 확인하세요.
            </p>
          </div>
          <div className="period-pills" style={{ flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`period-btn ${slotTab === 'group' ? 'active' : ''}`}
              onClick={() => setSlotTab('group')}
            >
              조(1~5)
            </button>
            {DIGIT_POSITIONS.map((pos) => (
              <button
                key={pos}
                type="button"
                className={`period-btn ${slotTab === pos ? 'active' : ''}`}
                onClick={() => setSlotTab(pos)}
              >
                {DIGIT_POS_LABELS[pos]}
              </button>
            ))}
            <button
              type="button"
              className={`period-btn ${slotTab === 'heatmap' ? 'active' : ''}`}
              onClick={() => setSlotTab('heatmap')}
            >
              6자리 히트맵
            </button>
          </div>
        </div>

        {slotTab === 'heatmap' ? (
          <DigitHeatmapTable digitsStats={slotFrequencies.digits} />
        ) : (
          <SlotFrequencyChart
            stats={activeStats}
            expectedRatePct={expectedPct}
            slotLabel={activeSlotLabel}
          />
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">평균 수렴 주기(W*) 분석 곡선</h2>
            <p className="card-subtitle">
              관찰 윈도우(회차 수)가 넓어질수록 실제 편차(MAD)가 이론 이항분포 오차에 수렴하는
              과정을 보여줍니다.
            </p>
          </div>
          <div className="row-wrap" style={{ gap: 10 }}>
            <div className="period-pills">
              <button
                type="button"
                className={`period-btn ${curveMode === 'digits' ? 'active' : ''}`}
                onClick={() => setCurveMode('digits')}
              >
                6자리 통합
              </button>
              <button
                type="button"
                className={`period-btn ${curveMode === 'group' ? 'active' : ''}`}
                onClick={() => setCurveMode('group')}
              >
                조 슬롯
              </button>
            </div>
            <div className="row-wrap" style={{ fontSize: 12 }}>
              <span className="muted">목표 오차:</span>
              <strong>{tolerancePct.toFixed(1)}%p</strong>
              <input
                type="range"
                min={1.5}
                max={4.0}
                step={0.1}
                value={tolerancePct}
                onChange={(e) => onChangeTolerance(Number(e.target.value))}
                style={{ width: 100, accentColor: '#10b981' }}
              />
            </div>
          </div>
        </div>

        <ConvergenceCurveChart analysis={convergence} mode={curveMode} />
      </div>

      {slotTab !== 'heatmap' && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">{activeSlotLabel} 상세 통계 테이블</h2>
              <p className="card-subtitle">
                이론 평균 대비 편차, Z-score, 연속 미출현 회차, 평균 복귀 소요 회차를 확인합니다.
              </p>
            </div>
          </div>

          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>값</th>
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
                {activeStats.map((s) => {
                  const ret =
                    slotTab === 'group'
                      ? convergence.groupReturns[s.val]
                      : convergence.digitReturns[slotTab][s.val];
                  return (
                    <tr key={s.val}>
                      <td>
                        <strong>{slotTab === 'group' ? `${s.val}조` : s.val}</strong>
                      </td>
                      <td>
                        {s.count}회{' '}
                        <span className="muted" style={{ fontSize: 11 }}>
                          (기대 {s.expectedCount.toFixed(1)})
                        </span>
                      </td>
                      <td>{s.ratePct.toFixed(2)}%</td>
                      <td style={{ color: s.diffPct >= 0 ? '#fda4af' : '#93c5fd', fontWeight: 700 }}>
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
                          <span className="tag tag-blue">정상 범위</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
