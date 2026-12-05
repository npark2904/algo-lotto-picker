import React, { useState } from 'react';
import type { ConvergenceAnalysis } from '../types/lotto';

interface ConvergenceCurveChartProps {
  analysis: ConvergenceAnalysis;
}

export const ConvergenceCurveChart: React.FC<ConvergenceCurveChartProps> = ({
  analysis,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const { points, convergedWindow, tolerancePct } = analysis;

  if (points.length === 0) {
    return <div className="muted">수렴 곡선을 그릴 데이터가 부족합니다.</div>;
  }

  const width = 920;
  const height = 270;
  const padLeft = 48;
  const padRight = 24;
  const padTop = 24;
  const padBottom = 38;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const minW = points[0].windowSize;
  const maxW = Math.max(minW + 1, points[points.length - 1].windowSize);
  const maxY = Math.max(
    tolerancePct * 1.4,
    ...points.map((p) => Math.max(p.empiricalMAD, p.theoreticalMAD)),
    8,
  );

  const xScale = (w: number) =>
    padLeft + ((w - minW) / (maxW - minW)) * chartW;
  const yScale = (v: number) => padTop + chartH - (v / maxY) * chartH;

  const empPath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xScale(p.windowSize)} ${yScale(p.empiricalMAD)}`)
    .join(' ');
  const theoPath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xScale(p.windowSize)} ${yScale(p.theoreticalMAD)}`)
    .join(' ');

  const tolY = yScale(tolerancePct);
  const convX = xScale(Math.min(maxW, Math.max(minW, convergedWindow)));
  const hovered = hoveredIdx !== null ? points[hoveredIdx] : null;

  const yTicks = [0, 2, 4, 6, 8, 10].filter((t) => t <= maxY + 0.5);

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label="관찰 기간별 평균 수렴 곡선 차트"
      >
        {yTicks.map((t) => {
          const y = yScale(t);
          return (
            <g key={t}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="rgba(148,163,184,0.14)"
                strokeDasharray="3 3"
              />
              <text x={padLeft - 8} y={y + 4} textAnchor="end" fill="#94a3b8" fontSize="11">
                {t}%p
              </text>
            </g>
          );
        })}

        {/* Tolerance horizontal line */}
        <line
          x1={padLeft}
          x2={width - padRight}
          y1={tolY}
          y2={tolY}
          stroke="#10b981"
          strokeWidth={1.5}
          strokeDasharray="5 4"
        />
        <text
          x={width - padRight}
          y={tolY - 5}
          textAnchor="end"
          fill="#34d399"
          fontSize="11"
          fontWeight={700}
        >
          수렴 목표 임계치 ({tolerancePct.toFixed(1)}%p)
        </text>

        {/* Converged Window W* vertical marker */}
        <line
          x1={convX}
          x2={convX}
          y1={padTop}
          y2={padTop + chartH}
          stroke="#f59e0b"
          strokeWidth={2}
          strokeDasharray="4 3"
        />
        <text
          x={Math.min(width - 100, convX + 6)}
          y={padTop + 14}
          fill="#fbbf24"
          fontSize="11"
          fontWeight={700}
        >
          수렴 주기 W* = {convergedWindow}회
        </text>

        {/* Theoretical curve */}
        <path
          d={theoPath}
          fill="none"
          stroke="#22d3ee"
          strokeWidth={2}
          strokeDasharray="6 4"
        />

        {/* Empirical curve */}
        <path d={empPath} fill="none" stroke="#3b82f6" strokeWidth={3} />

        {points.map((p, idx) => {
          const cx = xScale(p.windowSize);
          const cy = yScale(p.empiricalMAD);
          const isHovered = hoveredIdx === idx;
          return (
            <g
              key={p.windowSize}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              style={{ cursor: 'pointer' }}
            >
              <circle
                cx={cx}
                cy={cy}
                r={isHovered ? 6 : 4}
                fill={isHovered ? '#fbbf24' : '#3b82f6'}
                stroke="#090e1a"
                strokeWidth={1.5}
              />
              <text
                x={cx}
                y={height - 12}
                textAnchor="middle"
                fill="#94a3b8"
                fontSize="10"
              >
                {p.windowSize}
              </text>
            </g>
          );
        })}
      </svg>

      <div
        className="row-wrap"
        style={{ justifyContent: 'space-between', marginTop: 8, fontSize: 12 }}
      >
        <div className="row-wrap">
          <span style={{ color: '#60a5fa', fontWeight: 700 }}>━━ 실제 평균 오차</span>
          <span style={{ color: '#22d3ee', fontWeight: 700 }}>- - - 이론 기대 오차</span>
          <span style={{ color: '#fbbf24', fontWeight: 700 }}>┆ 도출된 수렴 주기 W*</span>
        </div>
        {hovered && (
          <div style={{ color: '#e2e8f0' }}>
            윈도우 <strong>{hovered.windowSize}회</strong>: 실제 편차{' '}
            <strong>{hovered.empiricalMAD.toFixed(2)}%p</strong> / 이론 편차{' '}
            {hovered.theoreticalMAD.toFixed(2)}%p (표본 {hovered.sampleCount}개 구간)
          </div>
        )}
      </div>
    </div>
  );
};
