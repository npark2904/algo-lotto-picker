import React, { useState } from 'react';
import type { NumberStat } from '../types/lotto';
import { getBallColorTheme } from '../utils/ballColors';

interface FrequencyBarChartProps {
  stats: NumberStat[];
  expectedRatePct: number;
}

export const FrequencyBarChart: React.FC<FrequencyBarChartProps> = ({
  stats,
  expectedRatePct,
}) => {
  const [hoveredNum, setHoveredNum] = useState<number | null>(null);

  const width = 960;
  const height = 270;
  const padLeft = 44;
  const padRight = 18;
  const padTop = 24;
  const padBottom = 34;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const maxRate = Math.max(
    expectedRatePct * 1.45,
    ...stats.map((s) => s.ratePct),
    18,
  );
  const yScale = (val: number) => padTop + chartH - (val / maxRate) * chartH;
  const barSlot = chartW / Math.max(1, stats.length);
  const barWidth = Math.max(6, barSlot * 0.68);

  const expectedY = yScale(expectedRatePct);
  const hovered = stats.find((s) => s.num === hoveredNum) ?? null;

  const ticks = [0, 5, 10, 15, 20, 25, 30].filter((t) => t <= maxRate + 1);

  return (
    <div style={{ position: 'relative', width: '100%' }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label="번호별 당첨 확률 막대 차트"
      >
        {ticks.map((t) => {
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
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="11"
              >
                {t}%
              </text>
            </g>
          );
        })}

        {stats.map((s, idx) => {
          const x = padLeft + idx * barSlot + (barSlot - barWidth) / 2;
          const y = yScale(s.ratePct);
          const h = Math.max(2, padTop + chartH - y);
          const theme = getBallColorTheme(s.num);
          const isHovered = hoveredNum === s.num;

          return (
            <g
              key={s.num}
              onMouseEnter={() => setHoveredNum(s.num)}
              onMouseLeave={() => setHoveredNum(null)}
              style={{ cursor: 'pointer' }}
            >
              <rect
                x={x}
                y={y}
                width={barWidth}
                height={h}
                rx={3}
                fill={theme.bg}
                opacity={hoveredNum === null || isHovered ? 0.92 : 0.45}
                stroke={isHovered ? '#ffffff' : 'none'}
                strokeWidth={isHovered ? 1.5 : 0}
              />
              <text
                x={x + barWidth / 2}
                y={height - 12}
                textAnchor="middle"
                fill={isHovered ? '#ffffff' : '#94a3b8'}
                fontSize="10"
                fontWeight={isHovered ? 700 : 500}
              >
                {s.num}
              </text>
            </g>
          );
        })}

        {/* Theoretical average line */}
        <line
          x1={padLeft}
          x2={width - padRight}
          y1={expectedY}
          y2={expectedY}
          stroke="#22d3ee"
          strokeWidth={2}
          strokeDasharray="6 4"
        />
        <text
          x={width - padRight - 4}
          y={expectedY - 6}
          textAnchor="end"
          fill="#22d3ee"
          fontSize="11"
          fontWeight={700}
        >
          이론 평균 {expectedRatePct.toFixed(2)}%
        </text>
      </svg>

      {hovered && (
        <div
          style={{
            marginTop: 8,
            padding: '8px 12px',
            borderRadius: 9,
            background: '#0f172a',
            border: '1px solid rgba(34,211,238,0.35)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 14,
            fontSize: 12,
          }}
        >
          <strong>{hovered.num}번</strong>
          <span>출현 {hovered.count}회 (기대 {hovered.expectedCount.toFixed(1)}회)</span>
          <span>
            당첨 확률 <strong>{hovered.ratePct.toFixed(2)}%</strong> (편차{' '}
            {hovered.diffPct >= 0 ? '+' : ''}
            {hovered.diffPct.toFixed(2)}%p)
          </span>
          <span>편차 지수(Z): {hovered.zScore.toFixed(2)}</span>
          <span>현재 {hovered.currentGap}회 연속 미출현</span>
        </div>
      )}
    </div>
  );
};
