import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { PensionDraw } from '../types/p720';
import { computePensionMetrics, formatSixDigits } from '../utils/pensionRules';
import { PensionTicketRow } from './PensionTicketRow';

interface HistoryTabProps {
  filteredDraws: PensionDraw[];
  includeBonus: boolean;
}

const PAGE_SIZE = 20;

export const HistoryTab: React.FC<HistoryTabProps> = ({ filteredDraws, includeBonus }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const sortedDesc = useMemo(() => {
    const q = searchQuery.trim();
    const list = [...filteredDraws].sort((a, b) => b.round - a.round);
    if (!q) return list;
    return list.filter((d) => {
      const mainStr = formatSixDigits(d.digits);
      const bonusStr = formatSixDigits(d.bonusDigits);
      return (
        String(d.round).includes(q) ||
        d.date.includes(q) ||
        `${d.group}조`.includes(q) ||
        mainStr.includes(q) ||
        (includeBonus && bonusStr.includes(q))
      );
    });
  }, [filteredDraws, searchQuery, includeBonus]);

  const totalPages = Math.max(1, Math.ceil(sortedDesc.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = sortedDesc.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const summary = useMemo(() => {
    if (filteredDraws.length === 0) {
      return { avgSum: 0, avgOdd: 0, topGroup: 1, latestRound: 0, oldestRound: 0 };
    }
    let sumTotal = 0;
    let oddTotal = 0;
    const gCounts = [0, 0, 0, 0, 0, 0];
    let minR = Infinity;
    let maxR = -Infinity;

    for (const d of filteredDraws) {
      const m = computePensionMetrics(d.digits);
      sumTotal += m.sum;
      oddTotal += m.oddCount;
      if (d.group >= 1 && d.group <= 5) gCounts[d.group] += 1;
      if (d.round < minR) minR = d.round;
      if (d.round > maxR) maxR = d.round;
    }

    let topGroup = 1;
    for (let g = 2; g <= 5; g += 1) {
      if (gCounts[g] > gCounts[topGroup]) topGroup = g;
    }

    return {
      avgSum: sumTotal / filteredDraws.length,
      avgOdd: oddTotal / filteredDraws.length,
      topGroup,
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
          <div className="kpi-label">평균 6자리 합계</div>
          <div className="kpi-value">{summary.avgSum.toFixed(1)}</div>
          <div className="kpi-note">이론 기댓값 27.0 (권장 15~39)</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">평균 홀수 개수</div>
          <div className="kpi-value">{summary.avgOdd.toFixed(2)}개</div>
          <div className="kpi-note">이론 기댓값 3.0개 (6자리 기준)</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">구간 최다 1등 조</div>
          <div className="kpi-value" style={{ color: '#34d399' }}>
            {summary.topGroup}조
          </div>
          <div className="kpi-note">선택 구간 내 최다 출현 조</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">연금복권 720+ 당첨 번호 이력</h2>
            <p className="card-subtitle">
              회차, 추첨일(YYYY-MM-DD), 조(예: 2조), 또는 6자리 번호 일부로 검색할 수 있습니다.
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
                <th>1등 당첨 번호</th>
                <th>보너스 번호</th>
                <th>합계</th>
                <th>홀:짝</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}
                  >
                    검색 조건에 일치하는 회차가 없습니다.
                  </td>
                </tr>
              ) : (
                pageItems.map((draw) => {
                  const m = computePensionMetrics(draw.digits);
                  return (
                    <tr key={draw.round}>
                      <td>
                        <strong>{draw.round}회</strong>
                      </td>
                      <td className="muted">{draw.date}</td>
                      <td>
                        <PensionTicketRow
                          group={draw.group}
                          digits={draw.digits}
                          size="sm"
                        />
                      </td>
                      <td>
                        <PensionTicketRow
                          group={null}
                          groupLabelOverride="각조"
                          digits={draw.bonusDigits}
                          size="sm"
                        />
                      </td>
                      <td>{m.sum}</td>
                      <td>
                        {m.oddCount}:{6 - m.oddCount}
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
              const m = computePensionMetrics(draw.digits);
              return (
                <article key={draw.round} className="history-mobile-card">
                  <div className="history-mobile-card-head">
                    <div className="history-mobile-round-wrap">
                      <span className="saved-round-pill">{draw.round}회</span>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {draw.date}
                      </span>
                    </div>
                    <span className="tag tag-blue" style={{ fontSize: 11 }}>
                      합계 {m.sum} · 홀:짝 {m.oddCount}:{6 - m.oddCount}
                    </span>
                  </div>

                  <div className="history-mobile-p720-rows">
                    <div className="history-mobile-p720-line">
                      <span className="muted" style={{ fontSize: 11.5, fontWeight: 700 }}>
                        1등
                      </span>
                      <PensionTicketRow
                        group={draw.group}
                        digits={draw.digits}
                        size="sm"
                      />
                    </div>
                    <div className="history-mobile-p720-line">
                      <span className="muted" style={{ fontSize: 11.5, fontWeight: 700 }}>
                        보너스
                      </span>
                      <PensionTicketRow
                        group={null}
                        groupLabelOverride="각조"
                        digits={draw.bonusDigits}
                        size="sm"
                      />
                    </div>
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
