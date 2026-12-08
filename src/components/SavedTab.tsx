import React, { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Lock, Trash2, X } from 'lucide-react';
import type { LottoDraw, SavedTicketSet } from '../types/lotto';
import { getBallColorTheme } from '../utils/ballColors';
import { useBackOverlay } from '../utils/backNavigation';
import { evaluateMatchRank } from '../utils/combinatorics';
import { groupTicketsBySlip, SLIP_GROUP_KEYS } from '../utils/purchasePlan';
import { LottoBall } from './LottoBall';

interface SavedTabProps {
  allDraws: LottoDraw[];
  savedTickets: SavedTicketSet[];
  onDeleteTicketSet: (id: string) => void;
}

function summarizeRankLabels(
  results: { matchCount: number; bonusMatch: boolean; rank: 1 | 2 | 3 | 4 | 5 | 0; label: string }[],
): { wonCount: number; bestMatch: number; rankText: string } {
  const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let wonCount = 0;
  let bestMatch = 0;

  for (const r of results) {
    if (r.matchCount > bestMatch) bestMatch = r.matchCount;
    if (r.rank > 0) {
      wonCount += 1;
      counts[r.rank] += 1;
    }
  }

  const parts: string[] = [];
  for (const rank of [1, 2, 3, 4, 5]) {
    if (counts[rank] > 0) {
      parts.push(`${rank}등 ${counts[rank]}`);
    }
  }

  return {
    wonCount,
    bestMatch,
    rankText: parts.join(', '),
  };
}

export const SavedTab: React.FC<SavedTabProps> = ({
  allDraws,
  savedTickets,
  onDeleteTicketSet,
}) => {
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [confirmDeleteSet, setConfirmDeleteSet] = useState<SavedTicketSet | null>(null);

  useBackOverlay(Boolean(confirmDeleteSet), () => setConfirmDeleteSet(null));

  const drawByRound = useMemo(() => {
    const map = new Map<number, LottoDraw>();
    for (const d of allDraws) map.set(d.round, d);
    return map;
  }, [allDraws]);

  const isExpanded = (id: string, idx: number) =>
    expandedMap[id] !== undefined ? expandedMap[id] : idx === 0;

  const toggleExpand = (id: string, idx: number) => {
    setExpandedMap((prev) => ({
      ...prev,
      [id]: !(prev[id] !== undefined ? prev[id] : idx === 0),
    }));
  };

  const setAllExpanded = (val: boolean) => {
    const next: Record<string, boolean> = {};
    for (const set of savedTickets) {
      next[set.id] = val;
    }
    setExpandedMap(next);
  };

  return (
    <div className="stack-md">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">내 구매 번호 &amp; 자동 채점 ({savedTickets.length}세트)</h2>
            <p className="card-subtitle">
              저장한 추천 번호 세트별로 구분해 보관하며, 추첨 완료 시 용지·그룹별 당첨 결과를
              자동 채점합니다. (제목을 누르면 상세 용지를 접거나 펼칠 수 있습니다)
            </p>
          </div>
          {savedTickets.length > 1 && (
            <div className="row-wrap" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={() => setAllExpanded(true)}>
                모두 펼치기
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setAllExpanded(false)}>
                모두 접기
              </button>
            </div>
          )}
        </div>

        {savedTickets.length === 0 ? (
          <div className="muted" style={{ padding: 24, textAlign: 'center' }}>
            아직 저장된 추천 번호가 없습니다. 상단 <strong>번호 뽑기</strong> 메뉴에서 추천 번호를
            생성한 뒤 <strong>구매 번호로 저장</strong>을 눌러 보관해 두세요.
          </div>
        ) : (
          <div className="saved-sets-list">
            {savedTickets.map((set, setIdx) => {
              const actual = drawByRound.get(set.targetRound);
              const actualSet = actual ? new Set(actual.numbers) : null;
              const slipGroups = groupTicketsBySlip(set.tickets, set.purchasePlan);

              const allMatchResults = actual
                ? set.tickets.map((t) =>
                    evaluateMatchRank(t.numbers, actual.numbers, actual.bonus),
                  )
                : [];
              const setSummary = actual ? summarizeRankLabels(allMatchResults) : null;
              const expanded = isExpanded(set.id, setIdx);
              const hasWinningTicket = Boolean(actual && setSummary && setSummary.wonCount > 0);
              const statusClass = !actual
                ? 'status-pending'
                : hasWinningTicket
                  ? 'status-won'
                  : 'status-miss';

              return (
                <div key={set.id} className={`saved-set-card ${statusClass}`}>
                  <div
                    className="saved-set-header"
                    role="button"
                    tabIndex={0}
                    aria-expanded={expanded}
                    onClick={() => toggleExpand(set.id, setIdx)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleExpand(set.id, setIdx);
                      }
                    }}
                  >
                    <div className="row-wrap" style={{ gap: 8 }}>
                      <span className="saved-round-pill">{set.targetRound}회차</span>
                      <span className="tag tag-blue">
                        용지 {slipGroups.length}장 · {set.tickets.length}게임 (
                        {(set.tickets.length * 1000).toLocaleString()}원)
                      </span>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {new Date(set.createdAt).toLocaleString('ko-KR')}
                      </span>
                    </div>

                    <div className="row-wrap" style={{ gap: 8 }}>
                      {actual && setSummary ? (
                        setSummary.wonCount > 0 ? (
                          <span className="tag tag-emerald" style={{ fontSize: 12, padding: '3px 10px' }}>
                            당첨 {setSummary.wonCount}게임 · {setSummary.rankText}
                          </span>
                        ) : (
                          <span className="tag tag-blue" style={{ fontSize: 12, padding: '3px 10px' }}>
                            낙첨 · 최고 {setSummary.bestMatch}개 일치
                          </span>
                        )
                      ) : (
                        <span className="tag tag-amber" style={{ fontSize: 12, padding: '3px 10px' }}>
                          추첨 대기중
                        </span>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={hasWinningTicket}
                        title={
                          hasWinningTicket
                            ? '당첨 내역이 있는 회차는 삭제할 수 없습니다.'
                            : `${set.targetRound}회차 저장 세트 삭제`
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          if (hasWinningTicket) return;
                          setConfirmDeleteSet(set);
                        }}
                        aria-label={
                          hasWinningTicket
                            ? `${set.targetRound}회차 당첨 내역이 있어 삭제 불가`
                            : `${set.targetRound}회차 저장 세트 삭제`
                        }
                      >
                        {hasWinningTicket ? <Lock size={13} /> : <Trash2 size={13} />}
                        {hasWinningTicket ? '삭제 불가' : '삭제'}
                      </button>
                      <span className="muted" style={{ display: 'inline-flex', alignItems: 'center' }}>
                        {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                      </span>
                    </div>
                  </div>

                  {expanded && (
                    <div className="saved-set-body">
                      {actual && (
                        <div className="saved-actual-bar">
                          <span style={{ fontSize: 12, fontWeight: 700, color: '#6ee7b7' }}>
                            {actual.round}회 실제 당첨번호
                          </span>
                          <div className="balls-row" style={{ gap: 5 }}>
                            {actual.numbers.map((n) => (
                              <LottoBall key={n} num={n} size="sm" />
                            ))}
                            <span className="plus-sign">+</span>
                            <LottoBall num={actual.bonus} size="sm" title="보너스 번호" />
                          </div>
                          <span className="muted" style={{ fontSize: 11, marginLeft: 'auto' }}>
                            추첨일 {actual.date}
                          </span>
                        </div>
                      )}

                      <div className="slips-grid">
                        {slipGroups.map((slip) => {
                          const slipMatchResults = actual
                            ? slip.tickets.map((t) =>
                                evaluateMatchRank(t.numbers, actual.numbers, actual.bonus),
                              )
                            : [];
                          const slipSummary = actual ? summarizeRankLabels(slipMatchResults) : null;

                          return (
                            <div key={slip.slipNo} className="result-slip-card">
                              <div className="result-slip-head">
                                <div className="row-wrap" style={{ gap: 6 }}>
                                  <strong style={{ fontSize: 13, color: '#fde68a' }}>
                                    {slip.slipNo}번째 용지 ({slip.tickets.length}게임 ·{' '}
                                    {(slip.tickets.length * 1000).toLocaleString()}원)
                                  </strong>
                                  <span className="muted" style={{ fontSize: 11 }}>
                                    {slip.summaryText}
                                  </span>
                                </div>
                                <div className="row-wrap" style={{ gap: 5 }}>
                                  {slip.strategyLabel && (
                                    <span className="tag tag-blue" style={{ fontSize: 10 }}>
                                      {slip.strategyLabel}
                                    </span>
                                  )}
                                  {slipSummary && (
                                    <span
                                      className={`tag ${
                                        slipSummary.wonCount > 0 ? 'tag-emerald' : 'tag-blue'
                                      }`}
                                      style={{ fontSize: 10 }}
                                    >
                                      {slipSummary.wonCount > 0
                                        ? slipSummary.rankText
                                        : `최고 ${slipSummary.bestMatch}개`}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {slip.tickets.map((t, tIdx) => {
                                const matchRes = actual ? slipMatchResults[tIdx] : null;
                                const isWon = Boolean(matchRes && matchRes.rank > 0);
                                const gk =
                                  t.groupKey ??
                                  slip.rows[tIdx] ??
                                  t.rowLetter ??
                                  SLIP_GROUP_KEYS[tIdx];
                                const isShared = Boolean(t.setLabel && t.setLabel.includes('그룹'));
                                return (
                                  <div
                                    key={t.index}
                                    className={`result-slip-row group-row-${gk} ${
                                      isShared ? 'condensed' : ''
                                    } ${isWon ? 'won' : ''}`}
                                  >
                                    <div className="row-wrap" style={{ gap: 6, flexShrink: 0 }}>
                                      <span className={`row-letter-chip group-chip-${gk}`}>
                                        {gk}
                                      </span>
                                      <span
                                        className={`tag group-tag-${gk}`}
                                        style={{ fontSize: 10, padding: '2px 6px' }}
                                      >
                                        {t.setLabel ?? `${gk} 단독`}
                                      </span>
                                    </div>

                                    <div className="balls-row" style={{ gap: 7 }}>
                                      {t.numbers.map((n) => {
                                        const isMainHit = Boolean(actualSet?.has(n));
                                        const isBonusMatch = Boolean(actual && n === actual.bonus);
                                        return (
                                          <LottoBall
                                            key={n}
                                            num={n}
                                            size="sm"
                                            highlight={isMainHit}
                                            bonusHighlight={isBonusMatch}
                                            dimmed={Boolean(actual && !isMainHit && !isBonusMatch)}
                                            title={`${n}번 (${getBallColorTheme(n).label})${
                                              isMainHit
                                                ? ' · 당첨 번호 일치'
                                                : isBonusMatch
                                                  ? ' · 보너스 번호 일치'
                                                  : ''
                                            }`}
                                          />
                                        );
                                      })}
                                    </div>

                                    {matchRes ? (
                                      <span
                                        className={`tag ${
                                          matchRes.rank > 0 ? 'tag-emerald' : 'tag-blue'
                                        }`}
                                        style={{ flexShrink: 0 }}
                                      >
                                        {matchRes.label}
                                      </span>
                                    ) : (
                                      <span
                                        className="muted"
                                        style={{ fontSize: 11, fontWeight: 700, flexShrink: 0 }}
                                      >
                                        {t.compositeScore.toFixed(2)}점
                                      </span>
                                    )}
                                  </div>
                                );
                              })}

                              {slip.tickets.length < 5 && (
                                <div
                                  className="muted"
                                  style={{ fontSize: 11, textAlign: 'right', paddingTop: 2 }}
                                >
                                  나머지 {5 - slip.tickets.length}줄 미구매
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {confirmDeleteSet && (
        <div
          className="strategy-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="저장 번호 삭제 확인"
          onClick={() => setConfirmDeleteSet(null)}
        >
          <div
            className="strategy-modal-card"
            style={{ width: 'min(440px, 100%)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="strategy-modal-header">
              <div className="row-wrap" style={{ gap: 8 }}>
                <AlertTriangle size={17} color="#fb7185" />
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>
                  저장된 추천 번호 삭제 확인
                </h3>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmDeleteSet(null)}
                aria-label="삭제 확인 창 닫기"
              >
                <X size={14} />
              </button>
            </div>
            <div className="strategy-modal-body" style={{ fontSize: 13 }}>
              <div>
                <strong>{confirmDeleteSet.targetRound}회차</strong> 구매 번호 세트 (
                <strong>{confirmDeleteSet.tickets.length}게임</strong>)를 삭제하시겠습니까?
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                삭제한 저장 번호 내역은 다시 복구할 수 없습니다.
              </div>
            </div>
            <div className="strategy-modal-footer">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmDeleteSet(null)}
              >
                취소
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  onDeleteTicketSet(confirmDeleteSet.id);
                  setConfirmDeleteSet(null);
                }}
              >
                <Trash2 size={13} /> 삭제 확인
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
