import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Lock,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import type { GeneratedPensionTicket, PensionDraw, SavedPensionTicketSet } from '../types/p720';
import { useBackOverlay } from '../../utils/backNavigation';
import { evaluateGeneratedTicket, formatKrwCompact } from '../utils/pensionRules';
import { groupTicketsBySlot } from '../utils/purchasePlan';
import {
  markSoldOutInSet,
  promoteBackupToPrimary,
  replaceTicketInSet,
  setHasWinningTicket,
  toggleTicketPurchased,
  type TicketSelection,
} from '../utils/savedTickets';
import { PensionTicketRow } from './PensionTicketRow';
import { SoldOutReplacePanel } from './SoldOutReplacePanel';
import { AssistantRequestMenu } from '../../components/AssistantRequestMenu';
import { buildAssistantRequestText, requestableTickets } from '../utils/assistantRequest';
import type { ReplacementCandidate } from '../utils/soldOutReplace';
import { ShareImageModal } from '../../components/ShareImageModal';
import {
  buildP720ShareModel,
  buildP720ShareText,
  renderP720ShareCanvas,
} from '../utils/shareP720';

interface SavedTabProps {
  allDraws: PensionDraw[];
  savedTickets: SavedPensionTicketSet[];
  onUpdateTicketSet: (updatedSet: SavedPensionTicketSet) => void;
  /** 매진 교체 후보를 만든다(저장 세트 기준, 현재 전략 설정으로 점수를 계산). */
  onSuggestReplacements: (
    set: SavedPensionTicketSet,
    ticket: GeneratedPensionTicket,
    count: number,
    extraExcludeKeys: string[],
  ) => ReplacementCandidate[];
  onDeleteTicketSet: (id: string) => void;
  /** 삭제 모드에서 고른 조합을 지운다(세트 id → 조합 번호 목록). 당첨 조합은 지우지 않는다. */
  onDeleteTickets: (selection: TicketSelection) => void;
}

export const SavedTab: React.FC<SavedTabProps> = ({
  allDraws,
  savedTickets,
  onUpdateTicketSet,
  onSuggestReplacements,
  onDeleteTicketSet,
  onDeleteTickets,
}) => {
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [openBackupsMap, setOpenBackupsMap] = useState<Record<string, boolean>>({});
  const [openReplaceMap, setOpenReplaceMap] = useState<Record<string, boolean>>({});
  const [confirmDeleteSet, setConfirmDeleteSet] = useState<SavedPensionTicketSet | null>(null);
  const [shareSet, setShareSet] = useState<SavedPensionTicketSet | null>(null);

  const [deleteMode, setDeleteMode] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [confirmDeleteCombos, setConfirmDeleteCombos] = useState(false);

  useBackOverlay(Boolean(confirmDeleteSet), () => setConfirmDeleteSet(null));
  useBackOverlay(confirmDeleteCombos, () => setConfirmDeleteCombos(false));

  useEffect(() => {
    if (savedTickets.length === 0 && deleteMode) {
      setDeleteMode(false);
      setPicked(new Set());
    }
  }, [savedTickets.length, deleteMode]);

  const drawByRound = useMemo(() => {
    const map = new Map<number, PensionDraw>();
    for (const d of allDraws) map.set(d.round, d);
    return map;
  }, [allDraws]);

  const purchasedAggregate = useMemo(() => {
    let purchasedCombos = 0;
    let purchasedSheets = 0;
    let totalPurchaseCost = 0;
    let evaluatedSheets = 0;
    let evaluatedCost = 0;
    let totalPrize = 0;
    let winTicketCount = 0;

    for (const set of savedTickets) {
      const actual = drawByRound.get(set.targetRound);
      for (const t of set.tickets) {
        if (!t.purchased) continue;
        const sheets = t.groups?.length || (t.mode === 'allGroupsSet' ? 5 : 1);
        const cost = sheets * 1000;
        purchasedCombos += 1;
        purchasedSheets += sheets;
        totalPurchaseCost += cost;
        if (actual) {
          const ev = evaluateGeneratedTicket(t, actual);
          evaluatedSheets += sheets;
          evaluatedCost += cost;
          totalPrize += ev.totalPrize;
          if (ev.totalPrize > 0) winTicketCount += 1;
        }
      }
    }

    const roiPct = evaluatedCost > 0 ? (totalPrize / evaluatedCost) * 100 : 0;
    return {
      purchasedCombos,
      purchasedSheets,
      totalPurchaseCost,
      evaluatedSheets,
      evaluatedCost,
      totalPrize,
      winTicketCount,
      roiPct,
    };
  }, [savedTickets, drawByRound]);

  // 삭제 모드에서 고른 조합(이미 사라졌거나 당첨된 조합은 뺀다)
  const pickedSelection = useMemo(() => {
    const sel: TicketSelection = {};
    let count = 0;
    let sheets = 0;
    for (const set of savedTickets) {
      const actualDraw = drawByRound.get(set.targetRound);
      const chosen = set.tickets.filter(
        (t) =>
          picked.has(`${set.id}:${t.index}`) &&
          !(actualDraw && evaluateGeneratedTicket(t, actualDraw).totalPrize > 0),
      );
      if (chosen.length > 0) {
        sel[set.id] = chosen.map((t) => t.index);
        count += chosen.length;
        sheets += chosen.reduce(
          (a, t) => a + (t.groups?.length || (t.mode === 'allGroupsSet' ? 5 : 1)),
          0,
        );
      }
    }
    return { sel, count, sheets };
  }, [picked, savedTickets, drawByRound]);

  const toggleCombo = (setId: string, index: number) => {
    setPicked((prev) => {
      const next = new Set(prev);
      const key = `${setId}:${index}`;
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const setCombos = (setId: string, indexes: number[], on: boolean) => {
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
    setConfirmDeleteCombos(false);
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
            <h2 className="card-title">내 저장 번호 &amp; 자동 채점 ({savedTickets.length}세트)</h2>
            <p className="card-subtitle">
              저장한 연금복권 720+ 번호와 품절 대안 후보를 함께 보관하며, 실제 구매한 번호를
              체크하거나 대안 후보를 대표 번호로 변경할 수 있습니다.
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
                삭제할 항목이나 조합을 골라 주세요. 당첨된 조합은 고를 수 없습니다.
              </span>
            </div>
            <div className="row-wrap" style={{ gap: 6 }}>
              <span className="tag tag-blue">
                선택 {pickedSelection.count}조합 · {pickedSelection.sheets}장
              </span>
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
                onClick={() => setConfirmDeleteCombos(true)}
              >
                <Trash2 size={13} /> 선택 삭제
              </button>
            </div>
          </div>
        )}

        {savedTickets.length === 0 ? (
          <div className="muted" style={{ padding: 24, textAlign: 'center' }}>
            아직 저장된 번호가 없습니다. 상단 <strong>번호 뽑기</strong> 메뉴에서 추천 번호를 생성한
            뒤 <strong>구매 번호로 저장</strong>을 눌러 보관하세요.
          </div>
        ) : (
          <div className="stack-md">
            <div className="banner-info" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
              <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 8 }}>
                <strong style={{ fontSize: 13.5, color: '#e0f2fe' }}>
                  실구매 기준 누적 당첨 통계
                </strong>
                <span style={{ fontSize: 12, color: '#bae6fd' }}>
                  ※ 연금복권 당첨·수익률 통계는 각 번호 카드에서 <strong>실구매</strong> 체크한 번호만 집계됩니다.
                </span>
              </div>
              <div className="kpi-grid">
                <div className="kpi-card">
                  <div className="kpi-label">실구매 체크 수량</div>
                  <div className="kpi-value" style={{ fontSize: 18 }}>
                    {purchasedAggregate.purchasedCombos}조합 · {purchasedAggregate.purchasedSheets}매
                  </div>
                  <div className="kpi-sub">
                    추첨 완료 {purchasedAggregate.evaluatedSheets}매
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">실구매 금액</div>
                  <div className="kpi-value" style={{ fontSize: 18 }}>
                    {purchasedAggregate.totalPurchaseCost.toLocaleString()}원
                  </div>
                  <div className="kpi-sub">
                    추첨 완료 원금 {purchasedAggregate.evaluatedCost.toLocaleString()}원
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">실구매 당첨 금액</div>
                  <div
                    className="kpi-value"
                    style={{
                      fontSize: 18,
                      color: purchasedAggregate.totalPrize > 0 ? '#34d399' : '#94a3b8',
                    }}
                  >
                    {purchasedAggregate.totalPrize.toLocaleString()}원
                  </div>
                  <div className="kpi-sub">당첨 {purchasedAggregate.winTicketCount}건</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">실구매 회수율 (ROI)</div>
                  <div className="kpi-value" style={{ fontSize: 18 }}>
                    {purchasedAggregate.roiPct.toFixed(1)}%
                  </div>
                  <div className="kpi-sub">실구매 체크 및 추첨 완료 기준</div>
                </div>
              </div>
            </div>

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
              const totalCost = set.tickets.reduce(
                (a, t) => a + (t.groups?.length || (t.mode === 'allGroupsSet' ? 5 : 1)) * 1000,
                0,
              );
              const totalSheets = totalCost / 1000;
              const expanded = isExpanded(set.id, setIdx);
              const hasWinningTicket = setHasWinningTicket(set, actual);

              const statusClass = !actual
                ? 'status-pending'
                : purchasedCount === 0
                  ? 'status-miss'
                  : purchasedPrize > 0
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
                      <span
                        className={`tag ${purchasedCount > 0 ? 'tag-emerald' : 'tag-amber'}`}
                        style={{ fontSize: 11 }}
                      >
                        실구매 {purchasedCount}/{set.tickets.length}조합
                      </span>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {new Date(set.createdAt).toLocaleString('ko-KR')}
                      </span>
                    </div>

                    <div className="row-wrap" style={{ gap: 8 }}>
                      {actual ? (
                        purchasedCount > 0 ? (
                          <>
                            {purchasedPrize > 0 ? (
                              <span className="tag tag-emerald" style={{ fontSize: 12, padding: '3px 10px' }}>
                                실구매 당첨 {formatKrwCompact(purchasedPrize)}
                              </span>
                            ) : (
                              <span className="tag tag-blue" style={{ fontSize: 12, padding: '3px 10px' }}>
                                실구매 낙첨
                              </span>
                            )}
                            {totalPrize > purchasedPrize && (
                              <span className="muted" style={{ fontSize: 11 }}>
                                (미체크 포함 {formatKrwCompact(totalPrize)})
                              </span>
                            )}
                          </>
                        ) : (
                          <>
                            <span className="tag tag-amber" style={{ fontSize: 12, padding: '3px 10px' }}>
                              실구매 미체크
                            </span>
                            {totalPrize > 0 && (
                              <span className="muted" style={{ fontSize: 11 }}>
                                (후보 참고 {formatKrwCompact(totalPrize)})
                              </span>
                            )}
                          </>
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
                      {!drawByRound.has(set.targetRound) && (
                        <AssistantRequestMenu
                          ariaLabel={`${set.targetRound}회차 AI 비서 요청`}
                          items={[
                            {
                              key: 'check',
                              label: '매진 확인',
                              build: () => ({
                                text: buildAssistantRequestText(set, 'check'),
                                title: 'AI 비서 매진 확인 요청',
                                right: `연금복권 ${set.targetRound}회`,
                                fileName: `p720-${set.targetRound}-check.png`,
                              }),
                            },
                            {
                              key: 'buy',
                              label: '구매 요청',
                              build: () =>
                                requestableTickets(set, 'buy').length === 0
                                  ? null
                                  : {
                                      text: buildAssistantRequestText(set, 'buy'),
                                      title: 'AI 비서 구매 요청',
                                      right: `연금복권 ${set.targetRound}회`,
                                      fileName: `p720-${set.targetRound}-buy.png`,
                                    },
                              onEmpty: () =>
                                window.alert(
                                  '구매 요청은 실구매 체크한 번호로 보냅니다.\n번호 카드에서 구매할 번호를 "실구매 체크"한 뒤 다시 눌러 주세요.',
                                ),
                            },
                          ]}
                        />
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
                        {slotGroups.map((sg) => {
                          const sgHasWinner = Boolean(
                            actual &&
                              sg.tickets.some((x) => evaluateGeneratedTicket(x, actual).totalPrize > 0),
                          );
                          const sgDeletableIdx = sg.tickets
                            .filter(
                              (x) => !(actual && evaluateGeneratedTicket(x, actual).totalPrize > 0),
                            )
                            .map((x) => x.index);
                          const sgAllPicked =
                            sgDeletableIdx.length > 0 &&
                            sgDeletableIdx.every((i) => picked.has(`${set.id}:${i}`));
                          return (
                          <div key={sg.slotNo} className="result-slip-card">
                            <div className="result-slip-head">
                              <div className="row-wrap" style={{ gap: 6 }}>
                                {deleteMode &&
                                  (sgHasWinner ? (
                                    <span
                                      className="tag tag-emerald"
                                      style={{ fontSize: 10 }}
                                      title="당첨된 조합이 있는 항목은 통째로 삭제할 수 없습니다."
                                    >
                                      <Lock size={11} /> 당첨 포함
                                    </span>
                                  ) : (
                                    <label className="saved-del-label">
                                      <input
                                        type="checkbox"
                                        className="saved-del-check"
                                        checked={sgAllPicked}
                                        onChange={(e) => setCombos(set.id, sgDeletableIdx, e.target.checked)}
                                        aria-label={`${set.targetRound}회차 ${sg.slotNo}번 항목 전체 선택`}
                                      />
                                      항목 전체
                                    </label>
                                  ))}
                              <strong style={{ fontSize: 13, color: '#fde68a' }}>
                                {sg.slotNo}번 항목 ({sg.totalSheets}매 · {sg.totalCost.toLocaleString()}원)
                              </strong>
                              </div>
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
                                const replaceOpen = !actual && Boolean(openReplaceMap[backupKey]);

                                return (
                                  <div
                                    key={t.index}
                                    className={`p720-saved-ticket-card ${isPurchased ? 'is-purchased' : ''} ${
                                      deleteMode && picked.has(`${set.id}:${t.index}`) ? 'del-selected' : ''
                                    }`}
                                  >
                                    <div
                                      className="row-wrap"
                                      style={{ justifyContent: 'space-between', gap: 8 }}
                                    >
                                      <div className="row-wrap" style={{ gap: 8, flexWrap: 'nowrap' }}>
                                        {deleteMode &&
                                          (ev && ev.totalPrize > 0 ? (
                                            <span
                                              className="saved-del-lock"
                                              title="당첨된 조합은 삭제할 수 없습니다."
                                              aria-label="당첨된 조합은 삭제 불가"
                                            >
                                              <Lock size={15} />
                                            </span>
                                          ) : (
                                            <input
                                              type="checkbox"
                                              className="saved-del-check"
                                              checked={picked.has(`${set.id}:${t.index}`)}
                                              onChange={() => toggleCombo(set.id, t.index)}
                                              aria-label={`${set.targetRound}회차 ${sg.slotNo}번 항목 조합 선택`}
                                            />
                                          ))}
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
                                      </div>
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
                                        {!actual && (
                                          <button
                                            type="button"
                                            className="btn btn-sm"
                                            style={{ fontSize: 11, padding: '3px 7px' }}
                                            aria-label={`${set.targetRound}회차 ${t.index}번 번호 매진 교체`}
                                            aria-expanded={replaceOpen}
                                            onClick={() =>
                                              setOpenReplaceMap((prev) => ({
                                                ...prev,
                                                [backupKey]: !prev[backupKey],
                                              }))
                                            }
                                          >
                                            <ArrowRightLeft size={12} /> 매진 교체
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

                                    {replaceOpen && (
                                      <SoldOutReplacePanel
                                        key={`${backupKey}-${t.digits.join('')}`}
                                        ticket={t}
                                        suggest={(count, extra) =>
                                          onSuggestReplacements(set, t, count, extra)
                                        }
                                        onReplace={(c) => {
                                          onUpdateTicketSet(replaceTicketInSet(set, t.index, c));
                                          setOpenReplaceMap((prev) => ({ ...prev, [backupKey]: false }));
                                        }}
                                        onMarkSoldOut={(key) =>
                                          onUpdateTicketSet(markSoldOutInSet(set, t.index, key))
                                        }
                                      />
                                    )}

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
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            </div>
          </div>
        )}
      </div>

      {confirmDeleteCombos && pickedSelection.count > 0 && (
        <div
          className="strategy-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="선택한 조합 삭제 확인"
          onClick={() => setConfirmDeleteCombos(false)}
        >
          <div
            className="strategy-modal-card"
            style={{ width: 'min(420px, 100%)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="strategy-modal-header">
              <div className="row-wrap" style={{ gap: 8 }}>
                <AlertTriangle size={17} color="#fb7185" />
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>선택한 조합 삭제 확인</h3>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmDeleteCombos(false)}
                aria-label="닫기"
              >
                <X size={14} />
              </button>
            </div>
            <div className="strategy-modal-body" style={{ fontSize: 13 }}>
              <div>
                선택한 <strong>{pickedSelection.count}조합</strong>({pickedSelection.sheets}장)을
                삭제하시겠습니까?
              </div>
              <ul className="saved-del-summary">
                {savedTickets
                  .filter((s) => pickedSelection.sel[s.id])
                  .map((s) => (
                    <li key={s.id}>
                      {s.targetRound}회차 · {pickedSelection.sel[s.id].length}조합
                      {pickedSelection.sel[s.id].length === s.tickets.length
                        ? ' (조합이 모두 지워져 이 세트도 함께 삭제됩니다)'
                        : ''}
                    </li>
                  ))}
              </ul>
              <div className="muted" style={{ fontSize: 12 }}>
                삭제한 저장 번호 내역은 다시 복구할 수 없습니다.
              </div>
            </div>
            <div className="strategy-modal-footer">
              <button type="button" className="btn btn-sm" onClick={() => setConfirmDeleteCombos(false)}>
                취소
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => {
                  onDeleteTickets(pickedSelection.sel);
                  setPicked(new Set());
                  setConfirmDeleteCombos(false);
                }}
              >
                삭제하기
              </button>
            </div>
          </div>
        </div>
      )}


      {shareSet && (
        <ShareImageModal
          title={`${shareSet.targetRound}회차 번호 공유`}
          fileBase={`p720-${shareSet.targetRound}`}
          hasResult={drawByRound.has(shareSet.targetRound)}
          build={(includeResult) => {
            const model = buildP720ShareModel(
              shareSet,
              drawByRound.get(shareSet.targetRound),
              includeResult,
            );
            return { canvas: renderP720ShareCanvas(model), text: buildP720ShareText(model) };
          }}
          onClose={() => setShareSet(null)}
        />
      )}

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
