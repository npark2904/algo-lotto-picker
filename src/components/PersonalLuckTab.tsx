import React, { useMemo, useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { analyzePersonalLuck } from '../analytics/personalLuck';
import type { LottoDraw, ManualPickRecord } from '../types/lotto';
import { useBackOverlay } from '../utils/backNavigation';
import { LottoBall } from './LottoBall';

interface PersonalLuckTabProps {
  allDraws: LottoDraw[];
  manualPickHistory: ManualPickRecord[];
  onDeleteManualPick: (id: string) => void;
}

const DECADE_LABELS = ['1~10', '11~20', '21~30', '31~40', '41~45'];

export const PersonalLuckTab: React.FC<PersonalLuckTabProps> = ({
  allDraws,
  manualPickHistory,
  onDeleteManualPick,
}) => {
  const [confirmDeleteRec, setConfirmDeleteRec] = useState<ManualPickRecord | null>(null);

  useBackOverlay(Boolean(confirmDeleteRec), () => setConfirmDeleteRec(null));

  const drawByRound = useMemo(() => {
    const map = new Map<number, LottoDraw>();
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
            <h2 className="card-title">불운 역전 적중 통계 (수동 마킹 자동 채점)</h2>
            <p className="card-subtitle">
              내가 직접 찍었던 번호의 실제 적중률과 강점 구간을 누적 분석합니다.
            </p>
          </div>
        </div>

        <div className="helper-box">
          번호 뽑기 1단계(불운 역전 마킹)에서 입력한 <strong>내 1·2차 마킹 번호</strong>가 번호 저장 시
          자동으로 기록됩니다. 추첨 후 내가 찍은 번호 중 평균 몇 개가 맞았는지, 어느 번호대를 잘
          맞추는지 자동으로 채점해 분석합니다.
        </div>

        {!personalLuck ? (
          <div className="muted" style={{ padding: 14 }}>
            아직 실제 추첨 결과와 대조 완료된 불운 역전 마킹 이력이 없습니다.{' '}
            <strong>번호 뽑기</strong> 1단계에서 1·2차 불운 역전 번호를 고르고 최종 번호를 저장하면
            이곳에 자동으로 기록되고 추첨 후 채점됩니다.
          </div>
        ) : (
          <div className="grid-4">
            <div className="kpi-card">
              <div className="kpi-label">채점 완료 회차</div>
              <div className="kpi-value">{personalLuck.evaluatedCount}회</div>
              <div className="kpi-note">누적 기록 {manualPickHistory.length}건 중</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">1차 마킹 픽(A) 평균 적중</div>
              <div className="kpi-value" style={{ color: '#fbbf24' }}>
                {personalLuck.avgHitsA}개
              </div>
              <div className="kpi-note">
                내 번호 적중률 {personalLuck.densityA}% (무작위 {personalLuck.expectedDensity}%)
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">A+B 합산 평균 적중</div>
              <div className="kpi-value" style={{ color: '#34d399' }}>
                {personalLuck.avgTotalHits}개
              </div>
              <div className="kpi-note">홀수 적중 비중 {personalLuck.oddRateA}%</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">번호대별 A픽 적중률</div>
              <div className="row-wrap" style={{ marginTop: 6, fontSize: 11 }}>
                {DECADE_LABELS.map((lbl, idx) => (
                  <span key={lbl} className="tag tag-blue">
                    {lbl}: {personalLuck.decadeHitRates[idx] ?? 0}%
                  </span>
                ))}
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
                  <th>1차 마킹 픽(A)</th>
                  <th>2차 후보 픽(B)</th>
                  <th>실제 결과 대조</th>
                  <th>삭제</th>
                </tr>
              </thead>
              <tbody>
                {manualPickHistory.map((rec) => {
                  const draw = drawByRound.get(rec.targetRound);
                  const winSet = draw ? new Set(draw.numbers) : null;
                  const hitsA = winSet ? rec.groupA.filter((n) => winSet.has(n)).length : 0;
                  const hitsB = winSet ? rec.groupB.filter((n) => winSet.has(n)).length : 0;
                  return (
                    <tr key={rec.id}>
                      <td>
                        <strong>{rec.targetRound}회</strong>
                      </td>
                      <td>
                        {rec.gamesA && rec.gamesA.length > 0 ? (
                          <div className="stack-sm" style={{ gap: 4 }}>
                            {rec.gamesA.map((g, gIdx) => (
                              <div key={g.id} className="balls-row" style={{ gap: 4 }}>
                                <span className="muted" style={{ fontSize: 11, minWidth: 16 }}>
                                  {String.fromCharCode(65 + gIdx)}
                                </span>
                                {g.numbers.map((n) => (
                                  <LottoBall
                                    key={n}
                                    num={n}
                                    size="sm"
                                    highlight={winSet?.has(n) ?? false}
                                  />
                                ))}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="balls-row">
                            {rec.groupA.length === 0 ? (
                              <span className="muted">-</span>
                            ) : (
                              rec.groupA.map((n) => (
                                <LottoBall
                                  key={n}
                                  num={n}
                                  size="sm"
                                  highlight={winSet?.has(n) ?? false}
                                />
                              ))
                            )}
                          </div>
                        )}
                      </td>
                      <td>
                        {rec.gamesB && rec.gamesB.length > 0 ? (
                          <div className="stack-sm" style={{ gap: 4 }}>
                            {rec.gamesB.map((g, gIdx) => (
                              <div key={g.id} className="balls-row" style={{ gap: 4 }}>
                                <span className="muted" style={{ fontSize: 11, minWidth: 16 }}>
                                  {String.fromCharCode(65 + gIdx)}
                                </span>
                                {g.numbers.map((n) => (
                                  <LottoBall
                                    key={n}
                                    num={n}
                                    size="sm"
                                    highlight={winSet?.has(n) ?? false}
                                  />
                                ))}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="balls-row">
                            {rec.groupB.length === 0 ? (
                              <span className="muted">-</span>
                            ) : (
                              rec.groupB.map((n) => (
                                <LottoBall
                                  key={n}
                                  num={n}
                                  size="sm"
                                  highlight={winSet?.has(n) ?? false}
                                />
                              ))
                            )}
                          </div>
                        )}
                      </td>
                      <td>
                        {draw ? (
                          <span className="tag tag-emerald">
                            A {hitsA}개 · B {hitsB}개 적중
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
          aria-label="마킹 기록 삭제 확인"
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
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>마킹 기록 삭제 확인</h3>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmDeleteRec(null)}
                aria-label="삭제 확인 창 닫기"
              >
                <X size={14} />
              </button>
            </div>
            <div className="strategy-modal-body" style={{ fontSize: 13 }}>
              <div>
                <strong>{confirmDeleteRec.targetRound}회차</strong> 불운 역전 마킹 기록을 정말
                삭제하시겠습니까?
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                삭제 후에는 적중 통계 집계에서도 제외되며 복구할 수 없습니다.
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
                className="btn btn-danger"
                onClick={() => {
                  onDeleteManualPick(confirmDeleteRec.id);
                  setConfirmDeleteRec(null);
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
