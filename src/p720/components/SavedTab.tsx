import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Trash2,
  X,
} from 'lucide-react';
import type { PensionDraw, SavedPensionTicketSet } from '../types/p720';
import { useBackOverlay } from '../../utils/backNavigation';
import { evaluateGeneratedTicket, formatKrwCompact } from '../utils/pensionRules';
import { groupTicketsBySlot } from '../utils/purchasePlan';
import { promoteBackupToPrimary, toggleTicketPurchased } from '../utils/savedTickets';
import { PensionTicketRow } from './PensionTicketRow';

interface SavedTabProps {
  allDraws: PensionDraw[];
  savedTickets: SavedPensionTicketSet[];
  onUpdateTicketSet: (updatedSet: SavedPensionTicketSet) => void;
  onDeleteTicketSet: (id: string) => void;
}

export const SavedTab: React.FC<SavedTabProps> = ({
  allDraws,
  savedTickets,
  onUpdateTicketSet,
  onDeleteTicketSet,
}) => {
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [openBackupsMap, setOpenBackupsMap] = useState<Record<string, boolean>>({});
  const [confirmDeleteSet, setConfirmDeleteSet] = useState<SavedPensionTicketSet | null>(null);

  useBackOverlay(Boolean(confirmDeleteSet), () => setConfirmDeleteSet(null));

  const drawByRound = useMemo(() => {
    const map = new Map<number, PensionDraw>();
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

  return (
    <div className="stack-md">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">내 저장 번호 &amp; 자동 채점 ({savedTickets.length}세트)</h2>
            <p className="card-subtitle">
              저장한 연금복권 720+ 번호와 품절 대안 후보를 함께 보관하며, 실제 구매한 번호를
              체크하거나 대안 후보를 대표 번호로 변경할 수 있습니다.
            </p>
          </div>
        </div>

        {savedTickets.length === 0 ? (
          <div className="muted" style={{ padding: 24, textAlign: 'center' }}>
            아직 저장된 번호가 없습니다. 상단 <strong>번호 뽑기</strong> 메뉴에서 추천 번호를 생성한
            뒤 <strong>구매 번호로 저장</strong>을 눌러 보관하세요.
          </div>
        ) : (
          <div className="saved-sets-list">
            {savedTickets.map((set, setIdx) => {
              const actual = drawByRound.get(set.targetRound);
              const slotGroups = groupTicketsBySlot(set.tickets);

              const evals = actual ? set.tickets.map((t) => evaluateGeneratedTicket(t, actual)) : [];
              const totalPrize = evals.reduce((a, e) => a + e.totalPrize, 0);
              const purchasedCount = set.tickets.filter((t) => Boolean(t.purchased)).length;
              const purchasedPrize = actual
                ? set.tickets.reduce(
                    (acc, t, idx) => acc + (t.purchased ? (evals[idx]?.totalPrize ?? 0) : 0),
                    0,
                  )
                : 0;
              const effectivePrize = purchasedCount > 0 ? purchasedPrize : totalPrize;
              const totalCost = set.tickets.reduce(
                (a, t) => a + (t.groups?.length || (t.mode === 'allGroupsSet' ? 5 : 1)) * 1000,
                0,
              );
              const totalSheets = totalCost / 1000;
              const expanded = isExpanded(set.id, setIdx);

              const statusClass = !actual
                ? 'status-pending'
                : effectivePrize > 0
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
                        {set.tickets.length}조합 · {totalSheets}매 ({totalCost.toLocaleString()}원)
                      </span>
                      {purchasedCount > 0 && (
                        <span className="tag tag-emerald" style={{ fontSize: 11 }}>
                          실구매 {purchasedCount}/{set.tickets.length}조합
                        </span>
                      )}
                      <span className="muted" style={{ fontSize: 12 }}>
                        {new Date(set.createdAt).toLocaleString('ko-KR')}
                      </span>
                    </div>

                    <div className="row-wrap" style={{ gap: 8 }}>
                      {actual ? (
                        <>
                          {effectivePrize > 0 ? (
                            <span className="tag tag-emerald" style={{ fontSize: 12, padding: '3px 10px' }}>
                              {purchasedCount > 0 ? '실구매 당첨' : '당첨'}{' '}
                              {formatKrwCompact(effectivePrize)}
                            </span>
                          ) : (
                            <span className="tag tag-blue" style={{ fontSize: 12, padding: '3px 10px' }}>
                              {purchasedCount > 0 ? '실구매 낙첨' : '낙첨'}
                            </span>
                          )}
                          {purchasedCount > 0 && totalPrize > purchasedPrize && (
                            <span className="muted" style={{ fontSize: 11 }}>
                              (전체 {formatKrwCompact(totalPrize)})
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="tag tag-amber" style={{ fontSize: 12, padding: '3px 10px' }}>
                          추첨 대기중
                        </span>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteSet(set);
                        }}
                      >
                        <Trash2 size={13} /> 삭제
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
                          <PensionTicketRow
                            group={actual.group}
                            digits={actual.digits}
                            size="sm"
                          />
                          <span className="muted" style={{ fontSize: 11 }}>
                            + 보너스
                          </span>
                          <PensionTicketRow
                            group={null}
                            groupLabelOverride="각조"
                            digits={actual.bonusDigits}
                            size="sm"
                          />
                          <span className="muted" style={{ fontSize: 11, marginLeft: 'auto' }}>
                            추첨일 {actual.date}
                          </span>
                        </div>
                      )}

                      <div className="slips-grid">
                        {slotGroups.map((sg) => (
                          <div key={sg.slotNo} className="result-slip-card">
                            <div className="result-slip-head">
                              <strong style={{ fontSize: 13, color: '#fde68a' }}>
                                {sg.slotNo}번 항목 ({sg.totalSheets}매 · {sg.totalCost.toLocaleString()}원)
                              </strong>
                              {sg.strategyLabel && (
                                <span className="tag tag-blue" style={{ fontSize: 10 }}>
                                  {sg.strategyLabel}
                                </span>
                              )}
                            </div>

                            <div className="stack-xs">
                              {sg.tickets.map((t) => {
                                const ev = actual ? evaluateGeneratedTicket(t, actual) : null;
                                const backups = Array.isArray(t.backups) ? t.backups : [];
                                const backupKey = `${set.id}:${t.index}`;
                                const backupsOpen = Boolean(openBackupsMap[backupKey]);
                                const isPurchased = Boolean(t.purchased);

                                return (
                                  <div
                                    key={t.index}
                                    className={`p720-saved-ticket-card ${isPurchased ? 'is-purchased' : ''}`}
                                  >
                                    <div
                                      className="row-wrap"
                                      style={{ justifyContent: 'space-between', gap: 8 }}
                                    >
                                      <PensionTicketRow
                                        group={t.group}
                                        digits={t.digits}
                                        size="sm"
                                        digitSources={t.digitSources}
                                        maskedPositions={t.maskedPositions}
                                        actualDigits={actual?.digits}
                                        actualGroup={actual?.group}
                                        highlightMode="suffix"
                                      />
                                      <div className="row-wrap" style={{ gap: 6 }}>
                                        <button
                                          type="button"
                                          className={`p720-purchase-toggle ${isPurchased ? 'is-purchased' : ''}`}
                                          aria-pressed={isPurchased}
                                          onClick={() =>
                                            onUpdateTicketSet(toggleTicketPurchased(set, t.index))
                                          }
                                          title={
                                            isPurchased
                                              ? '실구매 표식 해제'
                                              : '이 대표 번호를 실제 구매함으로 표식'
                                          }
                                        >
                                          <Check size={12} />
                                          {isPurchased ? '실구매 완료' : '실구매 체크'}
                                        </button>
                                        {backups.length > 0 && (
                                          <button
                                            type="button"
                                            className="btn btn-sm"
                                            style={{ fontSize: 11, padding: '3px 7px' }}
                                            onClick={() =>
                                              setOpenBackupsMap((prev) => ({
                                                ...prev,
                                                [backupKey]: !prev[backupKey],
                                              }))
                                            }
                                          >
                                            {backupsOpen ? (
                                              <ChevronUp size={12} />
                                            ) : (
                                              <ChevronDown size={12} />
                                            )}
                                            대안 {backups.length}
                                          </button>
                                        )}
                                        {ev && (
                                          <span
                                            className={`tag ${
                                              ev.totalPrize > 0 ? 'tag-emerald' : 'tag-blue'
                                            }`}
                                            style={{ fontSize: 11 }}
                                          >
                                            {ev.totalPrize > 0
                                              ? `${ev.bestLabel} (${ev.totalPrize.toLocaleString()}원)`
                                              : '낙첨'}
                                          </span>
                                        )}
                                      </div>
                                    </div>

                                    {backupsOpen && backups.length > 0 && (
                                      <div className="p720-backup-box">
                                        <div style={{ fontSize: 11, fontWeight: 700, color: '#93c5fd' }}>
                                          품절 대안 후보 (실제 구매한 후보를 선택하면 항목 대표로 변경됩니다)
                                        </div>
                                        {backups.map((bk, bIdx) => {
                                          const bkGroup =
                                            t.mode === 'allGroupsSet' ? null : (bk.group ?? t.group);
                                          return (
                                            <div
                                              key={bIdx}
                                              className="row-wrap"
                                              style={{ justifyContent: 'space-between', gap: 6 }}
                                            >
                                              <div className="row-wrap" style={{ gap: 8 }}>
                                                <PensionTicketRow
                                                  group={bkGroup}
                                                  digits={bk.digits}
                                                  size="sm"
                                                  actualDigits={actual?.digits}
                                                  actualGroup={actual?.group}
                                                  highlightMode="suffix"
                                                />
                                                <span className="muted" style={{ fontSize: 11 }}>
                                                  {bk.note} ({bk.compositeScore.toFixed(1)}점)
                                                </span>
                                              </div>
                                              <button
                                                type="button"
                                                className="btn btn-sm"
                                                style={{ fontSize: 11, padding: '3px 8px' }}
                                                onClick={() =>
                                                  onUpdateTicketSet(
                                                    promoteBackupToPrimary(set, t.index, bIdx),
                                                  )
                                                }
                                              >
                                                <ArrowRightLeft size={11} /> 이 번호로 실구매
                                              </button>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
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
          aria-label="저장 번호 세트 삭제 확인"
          onClick={() => setConfirmDeleteSet(null)}
        >
          <div
            className="strategy-modal-card"
            style={{ width: 'min(420px, 100%)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="strategy-modal-header">
              <div className="row-wrap" style={{ gap: 8 }}>
                <AlertTriangle size={17} color="#fb7185" />
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>저장 번호 삭제 확인</h3>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmDeleteSet(null)}
                aria-label="닫기"
              >
                <X size={14} />
              </button>
            </div>
            <div className="strategy-modal-body" style={{ fontSize: 13 }}>
              <div>
                <strong>{confirmDeleteSet.targetRound}회차</strong> 저장 번호 세트를 정말
                삭제하시겠습니까?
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
                className="btn btn-sm btn-danger"
                onClick={() => {
                  onDeleteTicketSet(confirmDeleteSet.id);
                  setConfirmDeleteSet(null);
                }}
              >
                삭제하기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
