import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, Lock, Share2, Trash2, X } from 'lucide-react';
import type { LottoDraw, SavedTicketSet } from '../types/lotto';
import { getBallColorTheme } from '../utils/ballColors';
import { useBackOverlay } from '../utils/backNavigation';
import { evaluateMatchRank } from '../utils/combinatorics';
import { groupTicketsBySlip, SLIP_GROUP_KEYS } from '../utils/purchasePlan';
import { isWinningTicket, type TicketSelection } from '../utils/savedTicketEdit';
import {
  buildLottoShareModel,
  buildLottoShareText,
  renderLottoShareCanvas,
} from '../utils/shareLotto';
import { AssistantRequestMenu } from './AssistantRequestMenu';
import { buildLottoAssistantRequestText } from '../utils/assistantRequest';
import { LottoBall } from './LottoBall';
import { ShareImageModal } from './ShareImageModal';

interface SavedTabProps {
  allDraws: LottoDraw[];
  savedTickets: SavedTicketSet[];
  onDeleteTicketSet: (id: string) => void;
  /** 삭제 모드에서 고른 게임을 지운다(세트 id → 게임 번호 목록). 당첨 게임은 지우지 않는다. */
  onDeleteTickets: (selection: TicketSelection) => void;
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
  onDeleteTickets,
}) => {
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [confirmDeleteSet, setConfirmDeleteSet] = useState<SavedTicketSet | null>(null);
  const [shareSet, setShareSet] = useState<SavedTicketSet | null>(null);

  const [deleteMode, setDeleteMode] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [confirmDeleteGames, setConfirmDeleteGames] = useState(false);

  useBackOverlay(Boolean(confirmDeleteSet), () => setConfirmDeleteSet(null));
  useBackOverlay(confirmDeleteGames, () => setConfirmDeleteGames(false));

  useEffect(() => {
    if (savedTickets.length === 0 && deleteMode) {
      setDeleteMode(false);
      setPicked(new Set());
    }
  }, [savedTickets.length, deleteMode]);

  const drawByRound = useMemo(() => {
    const map = new Map<number, LottoDraw>();
    for (const d of allDraws) map.set(d.round, d);
    return map;
  }, [allDraws]);

  // 삭제 모드에서 고른 게임(이미 사라졌거나 당첨된 게임은 뺀다)
  const pickedSelection = useMemo(() => {
    const sel: TicketSelection = {};
    let count = 0;
    let emptied = 0;
    for (const set of savedTickets) {
      const actualDraw = drawByRound.get(set.targetRound);
      const idxs = set.tickets
        .filter((t) => picked.has(`${set.id}:${t.index}`) && !isWinningTicket(t, actualDraw))
        .map((t) => t.index);
      if (idxs.length > 0) {
        sel[set.id] = idxs;
        count += idxs.length;
        if (idxs.length === set.tickets.length) emptied += 1;
      }
    }
    return { sel, count, emptied };
  }, [picked, savedTickets, drawByRound]);

  const toggleGame = (setId: string, index: number) => {
    setPicked((prev) => {
      const next = new Set(prev);
      const key = `${setId}:${index}`;
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const setGames = (setId: string, indexes: number[], on: boolean) => {
    setPicked((prev) => {
      const next = new Set(prev);
      for (const i of indexes) {
        const key = `${setId}:${i}`;
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };

  const enterDeleteMode = () => {
    setDeleteMode(true);
    setPicked(new Set());
    const next: Record<string, boolean> = {};
    for (const set of savedTickets) next[set.id] = true;
    setExpandedMap(next);
  };

  const exitDeleteMode = () => {
    setDeleteMode(false);
    setPicked(new Set());
    setConfirmDeleteGames(false);
  };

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
          {savedTickets.length > 0 && (
            <div className="row-wrap" style={{ gap: 6 }}>
              {savedTickets.length > 1 && !deleteMode && (
                <>
                  <button type="button" className="btn btn-sm" onClick={() => setAllExpanded(true)}>
                    모두 펼치기
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => setAllExpanded(false)}>
                    모두 접기
                  </button>
                </>
              )}
              <button
                type="button"
                className={`btn btn-sm ${deleteMode ? 'btn-primary' : ''}`}
                aria-pressed={deleteMode}
                onClick={deleteMode ? exitDeleteMode : enterDeleteMode}
              >
                {deleteMode ? (
                  <>
                    <Check size={13} /> 삭제 모드 끝내기
                  </>
                ) : (
                  <>
                    <Trash2 size={13} /> 구매 안한 게임 삭제하기
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {deleteMode && savedTickets.length > 0 && (
          <div className="saved-delete-bar" role="region" aria-label="삭제 모드">
            <div className="saved-delete-bar-text">
              <strong>삭제 모드</strong>
              <span className="muted">
                삭제할 용지나 게임을 골라 주세요. 당첨된 게임은 고를 수 없습니다.
              </span>
            </div>
            <div className="row-wrap" style={{ gap: 6 }}>
              <span className="tag tag-blue">선택 {pickedSelection.count}게임</span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={pickedSelection.count === 0}
                onClick={() => setPicked(new Set())}
              >
                선택 해제
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={pickedSelection.count === 0}
                onClick={() => setConfirmDeleteGames(true)}
              >
                <Trash2 size={13} /> 선택 삭제
              </button>
            </div>
          </div>
        )}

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
                        title="번호를 이미지로 공유"
                        aria-label={`${set.targetRound}회차 번호 공유`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setShareSet(set);
                        }}
                      >
                        <Share2 size={13} /> 공유
                      </button>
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
                          const slipHasWinner = slipMatchResults.some((r) => r.rank > 0);
                          const slipDeletableIdx = slip.tickets
                            .filter((_, i) => !(slipMatchResults[i] && slipMatchResults[i].rank > 0))
                            .map((t) => t.index);
                          const slipAllPicked =
                            slipDeletableIdx.length > 0 &&
                            slipDeletableIdx.every((i) => picked.has(`${set.id}:${i}`));

                          return (
                            <div key={slip.slipNo} className="result-slip-card">
                              <div className="result-slip-head">
                                <div className="row-wrap" style={{ gap: 6 }}>
                                  {deleteMode &&
                                    (slipHasWinner ? (
                                      <span
                                        className="tag tag-emerald"
                                        style={{ fontSize: 10 }}
                                        title="당첨된 게임이 있는 용지는 통째로 삭제할 수 없습니다."
                                      >
                                        <Lock size={11} /> 당첨 포함
                                      </span>
                                    ) : (
                                      <label className="saved-del-label">
                                        <input
                                          type="checkbox"
                                          className="saved-del-check"
                                          checked={slipAllPicked}
                                          onChange={(e) => setGames(set.id, slipDeletableIdx, e.target.checked)}
                                          aria-label={`${set.targetRound}회차 ${slip.slipNo}번째 용지 전체 선택`}
                                        />
                                        용지 전체
                                      </label>
                                    ))}
                                  <strong style={{ fontSize: 13, color: '#fde68a' }}>
                                    {slip.slipNo}번째 용지 ({slip.tickets.length}게임 ·{' '}
                                    {(slip.tickets.length * 1000).toLocaleString()}원)
                                  </strong>
                                  <span className="muted" style={{ fontSize: 11 }}>
                                    {slip.summaryText}
                                  </span>
                                </div>
                                <div className="row-wrap" style={{ gap: 5 }}>
                                  {!actual && !deleteMode && (
                                    <AssistantRequestMenu
                                      small
                                      ariaLabel={`${set.targetRound}회차 ${slip.slipNo}번째 용지 AI 비서 요청`}
                                      items={[
                                        {
                                          key: 'buy',
                                          label: '구매 요청',
                                          build: () => {
                                            const text = buildLottoAssistantRequestText(set.targetRound, slip);
                                            return text
                                              ? {
                                                  text,
                                                  title: 'AI 비서 구매 요청',
                                                  right: `로또 ${set.targetRound}회 · 용지 ${slip.slipNo}`,
                                                  fileName: `lotto-${set.targetRound}-slip${slip.slipNo}-buy.png`,
                                                }
                                              : null;
                                          },
                                        },
                                      ]}
                                    />
                                  )}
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
                                    } ${isWon ? 'won' : ''} ${
                                      deleteMode && picked.has(`${set.id}:${t.index}`) ? 'del-selected' : ''
                                    }`}
                                  >
                                    {deleteMode &&
                                      (isWon ? (
                                        <span
                                          className="saved-del-lock"
                                          title="당첨된 게임은 삭제할 수 없습니다."
                                          aria-label="당첨된 게임은 삭제 불가"
                                        >
                                          <Lock size={15} />
                                        </span>
                                      ) : (
                                        <input
                                          type="checkbox"
                                          className="saved-del-check"
                                          checked={picked.has(`${set.id}:${t.index}`)}
                                          onChange={() => toggleGame(set.id, t.index)}
                                          aria-label={`${set.targetRound}회차 ${slip.slipNo}번째 용지 ${gk}게임 선택`}
                                        />
                                      ))}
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

      {confirmDeleteGames && pickedSelection.count > 0 && (
        <div
          className="strategy-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="선택한 게임 삭제 확인"
          onClick={() => setConfirmDeleteGames(false)}
        >
          <div
            className="strategy-modal-card"
            style={{ width: 'min(440px, 100%)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="strategy-modal-header">
              <div className="row-wrap" style={{ gap: 8 }}>
                <AlertTriangle size={17} color="#fb7185" />
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>선택한 게임 삭제 확인</h3>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmDeleteGames(false)}
                aria-label="삭제 확인 창 닫기"
              >
                <X size={14} />
              </button>
            </div>
            <div className="strategy-modal-body" style={{ fontSize: 13 }}>
              <div>
                선택한 <strong>{pickedSelection.count}게임</strong>을 삭제하시겠습니까?
              </div>
              <ul className="saved-del-summary">
                {savedTickets
                  .filter((s) => pickedSelection.sel[s.id])
                  .map((s) => (
                    <li key={s.id}>
                      {s.targetRound}회차 · {pickedSelection.sel[s.id].length}게임
                      {pickedSelection.sel[s.id].length === s.tickets.length
                        ? ' (게임이 모두 지워져 이 세트도 함께 삭제됩니다)'
                        : ''}
                    </li>
                  ))}
              </ul>
              <div className="muted" style={{ fontSize: 12 }}>
                삭제한 저장 번호 내역은 다시 복구할 수 없습니다.
              </div>
            </div>
            <div className="strategy-modal-footer">
              <button type="button" className="btn btn-sm" onClick={() => setConfirmDeleteGames(false)}>
                취소
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  onDeleteTickets(pickedSelection.sel);
                  setPicked(new Set());
                  setConfirmDeleteGames(false);
                }}
              >
                <Trash2 size={13} /> 삭제 확인
              </button>
            </div>
          </div>
        </div>
      )}

      {shareSet && (
        <ShareImageModal
          title={`${shareSet.targetRound}회차 번호 공유`}
          fileBase={`lotto-${shareSet.targetRound}`}
          hasResult={drawByRound.has(shareSet.targetRound)}
          build={(includeResult) => {
            const model = buildLottoShareModel(
              shareSet,
              drawByRound.get(shareSet.targetRound),
              includeResult,
            );
            return { canvas: renderLottoShareCanvas(model), text: buildLottoShareText(model) };
          }}
          onClose={() => setShareSet(null)}
        />
      )}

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
