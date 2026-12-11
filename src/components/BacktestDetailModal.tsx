import { X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { BacktestResult, BacktestRoundDetail } from '../types/lotto';
import { LottoBall } from './LottoBall';

interface BacktestDetailModalProps {
  open: boolean;
  result: BacktestResult;
  totalWinningCount: number;
  onClose: () => void;
}

const formatTop15Hits = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/** Per-round backtest details with the top-15 popover. */
export const BacktestDetailModal: React.FC<BacktestDetailModalProps> = ({
  open,
  result,
  totalWinningCount,
  onClose,
}) => {
  const [hoveredTop15, setHoveredTop15] = useState<{
    row: BacktestRoundDetail;
    top: number;
    left: number;
  } | null>(null);

  useEffect(() => {
    if (!hoveredTop15) return;
    const clearHover = () => setHoveredTop15(null);
    window.addEventListener('scroll', clearHover, true);
    window.addEventListener('resize', clearHover);
    return () => {
      window.removeEventListener('scroll', clearHover, true);
      window.removeEventListener('resize', clearHover);
    };
  }, [hoveredTop15]);

  useEffect(() => {
    if (!open) setHoveredTop15(null);
  }, [open]);

  return (
    <>
      {open && (
        <div
          className="strategy-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="과거 회차 모의실험 상세 결과"
          onClick={onClose}
        >
          <div
            className="strategy-modal-card"
            style={{ width: 'min(920px, 100%)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="strategy-modal-header">
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>
                  과거 회차 모의실험 상세 결과
                </h3>
                <p className="muted" style={{ margin: '3px 0 0', fontSize: 12 }}>
                  전체 지표 및 회차별 적중 내역 (후보 15개 수치에 마우스를 올리면 후보 번호를
                  확인할 수 있습니다)
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={onClose}
                aria-label="상세 결과 팝업 닫기"
              >
                <X size={14} />
              </button>
            </div>

            <div className="strategy-modal-body">
              <div className="grid-4">
                <div className="kpi-card">
                  <div className="kpi-label">총 구매 / 당첨 금액</div>
                  <div className="kpi-value" style={{ fontSize: 15, color: '#34d399' }}>
                    {result.totalPrize.toLocaleString()}원
                  </div>
                  <div className="kpi-note">
                    구매 {result.totalCost.toLocaleString()}원 · 회수율 {result.roiPct.toFixed(1)}%
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">게임당 평균 적중</div>
                  <div className="kpi-value" style={{ color: '#38bdf8' }}>
                    {result.avgMatchesPerGame.toFixed(3)}개
                  </div>
                  <div className="kpi-note">
                    완전 무작위(0.80개) 대비 {result.liftPct >= 0 ? '+' : ''}
                    {result.liftPct.toFixed(1)}%
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">추천 후보 15개 중 실제 포함</div>
                  <div className="kpi-value">{result.avgTop15PoolHits.toFixed(2)}개</div>
                  <div className="kpi-note">무작위 기대치 2.00개 (6 × 15/45)</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">당첨 등수 (총 {result.totalGames}게임)</div>
                  <div className="kpi-value" style={{ color: '#34d399' }}>
                    {totalWinningCount}회
                  </div>
                  <div className="kpi-note">
                    1·2등 {result.rankCounts.rank1}/{result.rankCounts.rank2} · 3·4·5등{' '}
                    {result.rankCounts.rank3}/{result.rankCounts.rank4}/{result.rankCounts.rank5}
                  </div>
                </div>
              </div>

              <div
                className="data-table-wrap"
                style={{ maxHeight: 400, overflowY: 'auto' }}
                onScroll={() => setHoveredTop15(null)}
              >
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>회차</th>
                      <th>실제 당첨 번호</th>
                      <th>후보 15개 포함</th>
                      <th>당첨 게임 수</th>
                      <th>최고 적중 성적</th>
                      <th>최고 적중 조합 미리보기</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.details.map((row) => {
                      const actualSet = new Set(row.actualNumbers);
                      const bestIdx = row.bestLineIndex ?? 0;
                      const bestLine = row.generatedLines[bestIdx] ?? row.generatedLines[0] ?? [];
                      const showPopover = (el: HTMLElement) => {
                        const rect = el.getBoundingClientRect();
                        const popWidth = 324;
                        const popHeight = 178;
                        const left = Math.min(
                          Math.max(12, rect.left - 80),
                          window.innerWidth - popWidth - 12,
                        );
                        const top =
                          rect.bottom + 8 + popHeight > window.innerHeight
                            ? Math.max(12, rect.top - popHeight - 8)
                            : rect.bottom + 8;
                        setHoveredTop15({ row, top, left });
                      };
                      return (
                        <tr key={row.round}>
                          <td>
                            <strong>{row.round}회</strong>
                            <div className="muted" style={{ fontSize: 11 }}>
                              {row.date}
                            </div>
                          </td>
                          <td>
                            <div className="balls-row">
                              {row.actualNumbers.map((n) => (
                                <LottoBall key={n} num={n} size="sm" />
                              ))}
                            </div>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="bt-top15-trigger"
                              onMouseEnter={(e) => showPopover(e.currentTarget)}
                              onMouseLeave={() => setHoveredTop15(null)}
                              onFocus={(e) => showPopover(e.currentTarget)}
                              onBlur={() => setHoveredTop15(null)}
                            >
                              {formatTop15Hits(row.top15PoolHits)} / 6
                            </button>
                          </td>
                          <td>
                            <strong style={{ color: row.winCount > 0 ? '#34d399' : undefined }}>
                              {row.winCount}
                            </strong>
                            <span className="muted"> / {row.generatedLines.length}</span>
                          </td>
                          <td>
                            <span
                              className={`tag ${row.bestMatches >= 3 ? 'tag-emerald' : 'tag-blue'}`}
                            >
                              {row.bestRankLabel}
                            </span>
                          </td>
                          <td>
                            <div className="balls-row" style={{ gap: 6 }}>
                              {row.generatedLines.length > 1 && (
                                <span
                                  className="muted"
                                  style={{ fontSize: 11, fontWeight: 700, minWidth: 24 }}
                                >
                                  #{bestIdx + 1}
                                </span>
                              )}
                              {bestLine.map((n) => {
                                const isHit = actualSet.has(n);
                                const isBonus = n === row.actualBonus;
                                return (
                                  <LottoBall
                                    key={n}
                                    num={n}
                                    size="sm"
                                    highlight={isHit}
                                    bonusHighlight={isBonus}
                                    dimmed={!isHit && !isBonus}
                                  />
                                );
                              })}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="strategy-modal-footer">
              <button
                type="button"
                className="btn btn-primary"
                onClick={onClose}
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {hoveredTop15 && (
        <div
          className="bt-top15-popover"
          role="tooltip"
          style={{ top: hoveredTop15.top, left: hoveredTop15.left }}
        >
          <div className="bt-top15-popover-head">
            <strong>
              {hoveredTop15.row.round}회 추천 후보 15개 ({formatTop15Hits(hoveredTop15.row.top15PoolHits)} / 6개 포함)
            </strong>
          </div>
          <p className="bt-top15-popover-desc">
            알고리즘 점수 상위 15개 번호 중 실제 당첨번호가 몇 개 포함되었는지 보여줍니다.
            {hoveredTop15.row.top15FirstSlipOnly &&
              ' 아래 번호는 첫 용지 전략 기준이며, 개수는 용지별 전략의 평균입니다.'}
          </p>
          <div className="bt-top15-popover-balls">
            {hoveredTop15.row.top15Numbers.map((n) => {
              const isHit = hoveredTop15.row.actualNumbers.includes(n);
              const isBonus = n === hoveredTop15.row.actualBonus;
              return (
                <LottoBall
                  key={n}
                  num={n}
                  size="sm"
                  highlight={isHit}
                  bonusHighlight={isBonus}
                  dimmed={!isHit && !isBonus}
                />
              );
            })}
          </div>
        </div>
      )}
    </>
  );
};
