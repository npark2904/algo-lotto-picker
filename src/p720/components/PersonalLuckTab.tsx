import React, { useMemo, useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { analyzePersonalLuck } from '../analytics/personalLuck';
import {
  DIGIT_POS_LABELS,
  DIGIT_POSITIONS,
  type ManualPensionPickRecord,
  type PensionDraw,
} from '../types/p720';
import { useBackOverlay } from '../../utils/backNavigation';
import { PensionTicketRow } from './PensionTicketRow';

interface PersonalLuckTabProps {
  allDraws: PensionDraw[];
  manualPickHistory: ManualPensionPickRecord[];
  onDeleteManualPick: (id: string) => void;
}

export const PersonalLuckTab: React.FC<PersonalLuckTabProps> = ({
  allDraws,
  manualPickHistory,
  onDeleteManualPick,
}) => {
  const [confirmDeleteRec, setConfirmDeleteRec] = useState<ManualPensionPickRecord | null>(null);
  useBackOverlay(Boolean(confirmDeleteRec), () => setConfirmDeleteRec(null));

  const drawByRound = useMemo(() => {
    const map = new Map<number, PensionDraw>();
    for (const d of allDraws) map.set(d.round, d);
    return map;
  }, [allDraws]);

  const personalLuck = useMemo(
    () => analyzePersonalLuck(manualPickHistory, allDraws),
    [manualPickHistory, allDraws],
  );

  return (
    <div className="stack-md">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">내 직감 · 불운 역전 적중 통계 (자리별 자동 채점)</h2>
            <p className="card-subtitle">
              내가 직접 뽑았던 6자리 직감 번호가 실제 추첨에서 평균 몇 자리 맞았는지, 어느 자리에
              강점이 있는지 누적 분석합니다.
            </p>
          </div>
        </div>

        <div className="helper-box">
          번호 뽑기 1단계에서 입력한 <strong>1·2차 직감 픽</strong>이 추천 번호 저장 시 자동
          기록됩니다. 추첨 후 자리별 적중률(이론 평균 10%)을 자동 집계해 <strong>이력 기반 자리 가중치</strong>{' '}
          모드에서 활용할 수 있습니다.
        </div>

        {!personalLuck ? (
          <div className="muted" style={{ padding: 14 }}>
            아직 실제 추첨 결과와 대조 완료된 직감 이력이 없습니다. <strong>번호 뽑기</strong>{' '}
            1단계에서 직감 번호를 입력하고 4단계에서 저장하면 추첨 후 자동 채점됩니다.
          </div>
        ) : (
          <div className="stack-md">
            <div className="grid-4">
              <div className="kpi-card">
                <div className="kpi-label">채점 완료 회차</div>
                <div className="kpi-value">{personalLuck.evaluatedCount}회</div>
                <div className="kpi-note">누적 기록 {manualPickHistory.length}건 중</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">1차 픽(A) 자리 일치 평균</div>
                <div className="kpi-value" style={{ color: '#fbbf24' }}>
                  {personalLuck.avgPosHitsA}자리
                </div>
                <div className="kpi-note">
                  자리 무관 일치 평균 {personalLuck.avgAnyHitsA}개 (이론 0.6자리)
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">강점 / 약점 자리</div>
                <div className="kpi-value" style={{ color: '#34d399', fontSize: 20 }}>
                  {DIGIT_POS_LABELS[personalLuck.bestPosition]}자리 강세
                </div>
                <div className="kpi-note">
                  최고 {personalLuck.positionHitRates[personalLuck.bestPosition]}% / 최저{' '}
                  {DIGIT_POS_LABELS[personalLuck.worstPosition]}{' '}
                  {personalLuck.positionHitRates[personalLuck.worstPosition]}%
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">조(1~5) 적중률</div>
                <div className="kpi-value">{personalLuck.groupHitRatePct}%</div>
                <div className="kpi-note">무작위 이론 평균 20.0%</div>
              </div>
            </div>

            <div className="card" style={{ background: 'var(--bg-surface-2)' }}>
              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>
                자릿수별 직감 적중률 (이론 기대치 10.0%)
              </div>
              <div className="stack-sm">
                {DIGIT_POSITIONS.map((pos) => {
                  const rate = personalLuck.positionHitRates[pos];
                  return (
                    <div key={pos} style={{ fontSize: 12 }}>
                      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                        <strong>{DIGIT_POS_LABELS[pos]}자리</strong>
                        <span style={{ color: rate >= 10 ? '#34d399' : '#93c5fd', fontWeight: 700 }}>
                          {rate.toFixed(1)}%
                        </span>
                      </div>
                      <div
                        style={{
                          height: 8,
                          borderRadius: 999,
                          background: 'var(--bg-root)',
                          overflow: 'hidden',
                          marginTop: 4,
                        }}
                      >
                        <div
                          style={{
                            width: `${Math.min(100, rate * 2.5)}%`,
                            height: '100%',
                            background: rate >= 10 ? '#10b981' : '#3b82f6',
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {manualPickHistory.length > 0 && (
          <div className="data-table-wrap" style={{ marginTop: 14 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>대상 회차</th>
                  <th>1차 직감 픽(A)</th>
                  <th>2차 후보 픽(B)</th>
                  <th>실제 결과 대조</th>
                  <th>삭제</th>
                </tr>
              </thead>
              <tbody>
                {manualPickHistory.map((rec) => {
                  const draw = drawByRound.get(rec.targetRound);
                  const bestPosA = draw
                    ? Math.max(
                        0,
                        ...rec.gamesA.map((g) =>
                          DIGIT_POSITIONS.filter((p) => g.digits[p] === draw.digits[p]).length,
                        ),
                      )
                    : 0;
                  const bestPosB = draw
                    ? Math.max(
                        0,
                        ...rec.gamesB.map((g) =>
                          DIGIT_POSITIONS.filter((p) => g.digits[p] === draw.digits[p]).length,
                        ),
                      )
                    : 0;

                  return (
                    <tr key={rec.id}>
                      <td>
                        <strong>{rec.targetRound}회</strong>
                      </td>
                      <td>
                        {rec.gamesA.length === 0 ? (
                          <span className="muted">-</span>
                        ) : (
                          <div className="stack-xs">
                            {rec.gamesA.map((g) => (
                              <PensionTicketRow
                                key={g.id}
                                group={g.group}
                                groupLabelOverride={g.group === null ? '조무관' : undefined}
                                digits={g.digits}
                                size="sm"
                                actualDigits={draw?.digits}
                                actualGroup={draw?.group}
                                highlightMode="position"
                              />
                            ))}
                          </div>
                        )}
                      </td>
                      <td>
                        {rec.gamesB.length === 0 ? (
                          <span className="muted">-</span>
                        ) : (
                          <div className="stack-xs">
                            {rec.gamesB.map((g) => (
                              <PensionTicketRow
                                key={g.id}
                                group={g.group}
                                groupLabelOverride={g.group === null ? '조무관' : undefined}
                                digits={g.digits}
                                size="sm"
                                actualDigits={draw?.digits}
                                actualGroup={draw?.group}
                                highlightMode="position"
                              />
                            ))}
                          </div>
                        )}
                      </td>
                      <td>
                        {draw ? (
                          <span className="tag tag-emerald">
                            최고 A {bestPosA}자리 · B {bestPosB}자리 일치
                          </span>
                        ) : (
                          <span className="tag tag-amber">추첨 대기중</span>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setConfirmDeleteRec(rec)}
                          aria-label="마킹 기록 삭제"
                        >
                          <Trash2 size={13} /> 삭제
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {confirmDeleteRec && (
        <div
          className="strategy-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="직감 기록 삭제 확인"
          onClick={() => setConfirmDeleteRec(null)}
        >
          <div
            className="strategy-modal-card"
            style={{ width: 'min(420px, 100%)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="strategy-modal-header">
              <div className="row-wrap" style={{ gap: 8 }}>
                <AlertTriangle size={17} color="#fb7185" />
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>직감 기록 삭제 확인</h3>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmDeleteRec(null)}
                aria-label="닫기"
              >
                <X size={14} />
              </button>
            </div>
            <div className="strategy-modal-body" style={{ fontSize: 13 }}>
              <div>
                <strong>{confirmDeleteRec.targetRound}회차</strong> 직감 마킹 기록을 정말
                삭제하시겠습니까?
              </div>
            </div>
            <div className="strategy-modal-footer">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmDeleteRec(null)}
              >
                취소
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => {
                  onDeleteManualPick(confirmDeleteRec.id);
                  setConfirmDeleteRec(null);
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
