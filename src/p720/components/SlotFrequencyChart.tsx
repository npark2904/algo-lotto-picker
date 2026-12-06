import React, { useState } from 'react';
import { DIGIT_POS_LABELS, DIGIT_POSITIONS, type SlotStat } from '../types/p720';

interface SlotFrequencyChartProps {
  stats: SlotStat[];
  expectedRatePct: number;
  slotLabel: string;
}

export const SlotFrequencyChart: React.FC<SlotFrequencyChartProps> = ({
  stats,
  expectedRatePct,
  slotLabel,
}) => {
  const [hoveredVal, setHoveredVal] = useState<number | null>(null);

  if (stats.length === 0) {
    return <div className="muted">표시할 통계 데이터가 없습니다.</div>;
  }

  const width = 760;
  const height = 220;
  const padLeft = 44;
  const padRight = 20;
  const padTop = 22;
  const padBottom = 36;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const maxRate = Math.max(expectedRatePct * 1.65, ...stats.map((s) => s.ratePct), 15);
  const yScale = (v: number) => padTop + chartH - (v / maxRate) * chartH;
  const stepW = chartW / stats.length;
  const barW = Math.min(44, stepW * 0.56);
  const expY = yScale(expectedRatePct);

  const hovered = hoveredVal !== null ? stats.find((s) => s.val === hoveredVal) : null;
  const yTicks = [0, 5, 10, 15, 20, 25, 30, 35].filter((t) => t <= maxRate + 1);

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label={`${slotLabel} 출현 확률 차트`}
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
              <text x={padLeft - 7} y={y + 4} textAnchor="end" fill="#94a3b8" fontSize="11">
                {t}%
              </text>
            </g>
          );
        })}

        <line
          x1={padLeft}
          x2={width - padRight}
          y1={expY}
          y2={expY}
          stroke="#fbbf24"
          strokeWidth={1.6}
          strokeDasharray="5 4"
        />
        <text
          x={width - padRight}
          y={expY - 5}
          textAnchor="end"
          fill="#fbbf24"
          fontSize="11"
          fontWeight={700}
        >
          이론 평균 {expectedRatePct.toFixed(1)}%
        </text>

        {stats.map((s, idx) => {
          const cx = padLeft + idx * stepW + stepW / 2;
          const x = cx - barW / 2;
          const y = yScale(s.ratePct);
          const barH = Math.max(2, padTop + chartH - y);
          const isOver = s.diffPct >= 0;
          const isHovered = hoveredVal === s.val;
          const fill = isHovered
            ? '#fbbf24'
            : isOver
              ? 'rgba(244, 63, 94, 0.78)'
              : 'rgba(59, 130, 246, 0.78)';

          return (
            <g
              key={s.val}
              onMouseEnter={() => setHoveredVal(s.val)}
              onMouseLeave={() => setHoveredVal(null)}
              style={{ cursor: 'pointer' }}
            >
              <rect x={x} y={y} width={barW} height={barH} rx={5} fill={fill} />
              <text
                x={cx}
                y={y - 5}
                textAnchor="middle"
                fill="#cbd5e1"
                fontSize="10"
                fontWeight={700}
              >
                {s.ratePct.toFixed(1)}%
              </text>
              <text
                x={cx}
                y={height - 12}
                textAnchor="middle"
                fill="#e2e8f0"
                fontSize="12"
                fontWeight={800}
              >
                {s.slot === 'group' ? `${s.val}조` : s.val}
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
          <span style={{ color: '#60a5fa', fontWeight: 700 }}>■ 평균 이하 (회귀 기대)</span>
          <span style={{ color: '#fb7185', fontWeight: 700 }}>■ 평균 이상 (단기 강세)</span>
        </div>
        {hovered && (
          <div style={{ color: '#e2e8f0' }}>
            <strong>{hovered.slot === 'group' ? `${hovered.val}조` : `${slotLabel} [${hovered.val}]`}</strong>:{' '}
            {hovered.count}회 ({hovered.ratePct.toFixed(2)}%, 편차{' '}
            {hovered.diffPct >= 0 ? '+' : ''}
            {hovered.diffPct.toFixed(2)}%p, 미출현 {hovered.currentGap}회)
          </div>
        )}
      </div>
    </div>
  );
};

export const DigitHeatmapTable: React.FC<{
  digitsStats: [SlotStat[], SlotStat[], SlotStat[], SlotStat[], SlotStat[], SlotStat[]];
}> = ({ digitsStats }) => {
  return (
    <div className="data-table-wrap">
      <table className="p720-heatmap-table">
        <thead>
          <tr>
            <th>자리 \ 숫자</th>
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
              <th key={d}>{d}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {DIGIT_POSITIONS.map((pos) => (
            <tr key={pos}>
              <th>{DIGIT_POS_LABELS[pos]}</th>
              {digitsStats[pos].map((s) => {
                const intensity = Math.min(1, Math.abs(s.diffPct) / 5);
                const bg =
                  s.diffPct >= 0
                    ? `rgba(244, 63, 94, ${(0.08 + intensity * 0.28).toFixed(2)})`
                    : `rgba(59, 130, 246, ${(0.08 + intensity * 0.28).toFixed(2)})`;
                return (
                  <td
                    key={s.val}
                    style={{ background: bg }}
                    title={`${DIGIT_POS_LABELS[pos]}자리 [${s.val}]: ${s.count}회 (${s.ratePct.toFixed(1)}%, 미출현 ${s.currentGap}회)`}
                  >
                    <div style={{ fontWeight: 800, color: '#f1f5f9' }}>{s.ratePct.toFixed(1)}%</div>
                    <div style={{ fontSize: 10, color: '#94a3b8' }}>
                      {s.count}회 · g{s.currentGap}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
