import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { LottoDraw } from '../types/lotto';
import { computeTicketMetrics } from '../utils/combinatorics';
import { LottoBall } from './LottoBall';

interface HistoryTabProps {
  filteredDraws: LottoDraw[];
  includeBonus: boolean;
}

const PAGE_SIZE = 20;

export const HistoryTab: React.FC<HistoryTabProps> = ({
  filteredDraws,
  includeBonus,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const sortedDesc = useMemo(() => {
    const q = searchQuery.trim();
    const list = [...filteredDraws].sort((a, b) => b.round - a.round);
    if (!q) return list;
    const numQ = Number(q);
    return list.filter(
      (d) =>
        String(d.round).includes(q) ||
        d.date.includes(q) ||
        (Number.isInteger(numQ) &&
          numQ >= 1 &&
          numQ <= 45 &&
          (d.numbers.includes(numQ) || (includeBonus && d.bonus === numQ))),
    );
  }, [filteredDraws, searchQuery, includeBonus]);

  const totalPages = Math.max(1, Math.ceil(sortedDesc.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = sortedDesc.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const summary = useMemo(() => {
    if (filteredDraws.length === 0) {
      return { avgSum: 0, avgAC: 0, avgFirstPrize: 0, latestRound: 0, oldestRound: 0 };
    }
    let sumTotal = 0;
    let acTotal = 0;
    let prizeTotal = 0;
    let prizeCount = 0;
    let minR = Infinity;
    let maxR = -Infinity;

    for (const d of filteredDraws) {
      const m = computeTicketMetrics(d.numbers);
      sumTotal += m.sum;
      acTotal += m.ac;
      if (d.firstPrizeAmount > 0) {
        prizeTotal += d.firstPrizeAmount;
        prizeCount += 1;
      }
      if (d.round < minR) minR = d.round;
      if (d.round > maxR) maxR = d.round;
    }

    return {
      avgSum: sumTotal / filteredDraws.length,
      avgAC: acTotal / filteredDraws.length,
      avgFirstPrize: prizeCount > 0 ? prizeTotal / prizeCount : 0,
      latestRound: maxR,
      oldestRound: minR,
    };
  }, [filteredDraws]);

  return (
    <div className="stack-md">
      <div className="grid-4">
        <div className="kpi-card">
          <div className="kpi-label">조회 회차 수</div>
          <div className="kpi-value">{filteredDraws.length.toLocaleString()}회</div>
          <div className="kpi-note">
            {summary.oldestRound}회 ~ {summary.latestRound}회
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">평균 당첨번호 합계</div>
          <div className="kpi-value">{summary.avgSum.toFixed(1)}</div>
          <div className="kpi-note">이론 기댓값 138.0 (권장 100~175)</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">평균 번호 분산도(AC)</div>
          <div className="kpi-value">{summary.avgAC.toFixed(2)}</div>
          <div className="kpi-note">숫자가 고르게 퍼진 정도 (7 이상 권장)</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">평균 1등 당첨금</div>
          <div className="kpi-value">
            {summary.avgFirstPrize > 0
              ? `${(summary.avgFirstPrize / 100000000).toFixed(1)}억`
              : '-'}
          </div>
          <div className="kpi-note">선택 구간 내 1등 1게임 평균</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">기간별 당첨 번호 이력</h2>
            <p className="card-subtitle">
              회차 번호, 날짜(YYYY-MM-DD), 또는 특정 당첨 번호(1~45)로 즉시 필터링할 수 있습니다.
            </p>
          </div>
          <div className="row-wrap">
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <Search
                size={15}
                style={{ position: 'absolute', left: 10, color: 'var(--text-muted)' }}
              />
              <input
                type="text"
                className="input-field"
                style={{ paddingLeft: 30, width: 220 }}
                placeholder="회차·날짜·번호 검색..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </div>
        </div>

        <div className="history-desktop-view data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>회차</th>
                <th>추첨일</th>
                <th>당첨 번호 + 보너스</th>
                <th>합계</th>
                <th>홀:짝</th>
                <th>분산도</th>
                <th>1등 당첨금 (인원)</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                    검색 조건에 일치하는 회차가 없습니다.
                  </td>
                </tr>
              ) : (
                pageItems.map((draw) => {
                  const m = computeTicketMetrics(draw.numbers);
                  return (
                    <tr key={draw.round}>
                      <td>
                        <strong>{draw.round}회</strong>
                      </td>
                      <td className="muted">{draw.date}</td>
                      <td>
                        <div className="balls-row">
                          {draw.numbers.map((n) => (
                            <LottoBall key={n} num={n} size="sm" />
                          ))}
                          <span className="plus-sign">+</span>
                          <LottoBall
                            num={draw.bonus}
                            size="sm"
                            highlight={includeBonus}
                            title={`보너스 ${draw.bonus}번`}
                          />
                        </div>
                      </td>
                      <td>{m.sum}</td>
                      <td>
                        {m.oddCount}:{6 - m.oddCount}
                      </td>
                      <td>{m.ac}</td>
                      <td>
                        {draw.firstPrizeAmount > 0
                          ? `${Math.round(draw.firstPrizeAmount / 100000000 * 10) / 10}억원 (${draw.firstPrizeWinners}명)`
                          : '-'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="history-mobile-view">
          {pageItems.length === 0 ? (
            <div className="muted" style={{ textAlign: 'center', padding: 24 }}>
              검색 조건에 일치하는 회차가 없습니다.
            </div>
          ) : (
            pageItems.map((draw) => {
              const m = computeTicketMetrics(draw.numbers);
              return (
                <article key={draw.round} className="history-mobile-card">
                  <div className="history-mobile-card-head">
                    <div className="history-mobile-round-wrap">
                      <span className="saved-round-pill">{draw.round}회</span>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {draw.date}
                      </span>
                    </div>
                    {draw.firstPrizeAmount > 0 && (
                      <span className="tag tag-emerald" style={{ fontSize: 11 }}>
                        1등 {(Math.round((draw.firstPrizeAmount / 100000000) * 10) / 10)}억 ({draw.firstPrizeWinners}명)
                      </span>
                    )}
                  </div>

                  <div className="history-mobile-balls">
                    {draw.numbers.map((n) => (
                      <LottoBall key={n} num={n} size="sm" />
                    ))}
                    <span className="plus-sign">+</span>
                    <LottoBall
                      num={draw.bonus}
                      size="sm"
                      highlight={includeBonus}
                      title={`보너스 ${draw.bonus}번`}
                    />
                  </div>

                  <div className="history-mobile-metrics">
                    <span>
                      합계 <strong style={{ color: '#e2e8f0' }}>{m.sum}</strong>
                    </span>
                    <span>
                      홀:짝 <strong style={{ color: '#e2e8f0' }}>{m.oddCount}:{6 - m.oddCount}</strong>
                    </span>
                    <span>
                      분산도(AC) <strong style={{ color: '#e2e8f0' }}>{m.ac}</strong>
                    </span>
                  </div>
                </article>
              );
            })
          )}
        </div>

        <div
          className="row-wrap"
          style={{ justifyContent: 'space-between', marginTop: 14, fontSize: 12 }}
        >
          <span className="muted">
            총 {sortedDesc.length}건 중 {(safePage - 1) * PAGE_SIZE + (pageItems.length ? 1 : 0)}~
            {(safePage - 1) * PAGE_SIZE + pageItems.length} 표시
          </span>
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-sm"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              이전
            </button>
            <span>
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              다음
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
