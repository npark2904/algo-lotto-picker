import { Check, Loader2, Wand2, X } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import {
  AUTO_SETUP_TRAIN_ROUNDS,
  AUTO_SETUP_VALIDATION_ROUNDS,
  countWins,
  runAutoSetup,
  type AutoSetupCandidate,
  type AutoSetupResult,
} from '../analytics/autoSetup';
import type {
  AlgorithmParams,
  BacktestResult,
  CombinationFilterConfig,
  CustomPreset,
  LottoDraw,
  ManualPickRecord,
  PeriodPreset,
  PersonalCondenserInput,
  PurchasePlan,
} from '../types/lotto';
import { useBackOverlay } from '../utils/backNavigation';

export interface AutoSetupOutcome {
  arrangement: { poolSize: number };
  setup: AutoSetupResult;
}

interface AutoSetupModalProps {
  isOpen: boolean;
  allDraws: LottoDraw[];
  includeBonus: boolean;
  periodPreset: Exclude<PeriodPreset, 'custom'>;
  params: AlgorithmParams;
  filterConfig: CombinationFilterConfig;
  personalInput: PersonalCondenserInput;
  manualPickHistory: ManualPickRecord[];
  customPresets: CustomPreset[];
  purchasePlan: PurchasePlan;
  candidates: AutoSetupCandidate[];
  /** Step 1: pool size for the plan (`recommendedPoolSize`), computed without saving. */
  computeArrangement: () => { poolSize: number };
  onApply: (outcome: AutoSetupOutcome, showFinalNumbers: boolean) => void;
  onClose: () => void;
}

type Stage =
  | { kind: 'running'; step: 1 | 2 | 3; detail: string; percent: number }
  | { kind: 'done'; outcome: AutoSetupOutcome }
  | { kind: 'failed'; message: string };

function topPct(result: BacktestResult): number | null {
  if (!result.nullStats) return null;
  return Math.max(1, Math.min(99, Math.round(100 * (1 - result.nullStats.percentile))));
}

/**
 * PRO one-click setup: arrangement fit → strategy comparison on the training range → check of the
 * chosen one on the validation range. Nothing is saved until the user presses an apply button;
 * closing or cancelling changes nothing.
 */
export const AutoSetupModal: React.FC<AutoSetupModalProps> = (props) => {
  const { isOpen, onClose } = props;
  const [stage, setStage] = useState<Stage>({ kind: 'running', step: 1, detail: '', percent: 0 });
  const abortRef = useRef(false);
  const propsRef = useRef(props);
  propsRef.current = props;

  const cancel = () => {
    abortRef.current = true;
    onClose();
  };
  useBackOverlay(isOpen, cancel);

  useEffect(() => {
    if (!isOpen) return;
    abortRef.current = false;
    let alive = true;
    const run = async () => {
      const p = propsRef.current;
      setStage({ kind: 'running', step: 1, detail: '게임 수에 맞는 후보 번호 개수 계산 중', percent: 3 });
      await new Promise((r) => window.setTimeout(r, 30));
      if (!alive || abortRef.current) return;
      const arrangement = p.computeArrangement();
      if (!alive || abortRef.current) return;
      const total = p.candidates.length;
      const setup = await runAutoSetup(
        {
          allDraws: p.allDraws,
          includeBonus: p.includeBonus,
          periodPreset: p.periodPreset,
          params: p.params,
          filter: p.filterConfig,
          personalInput: p.personalInput,
          manualPickHistory: p.manualPickHistory,
          customPresets: p.customPresets,
          purchasePlan: {
            ...p.purchasePlan,
            arrangement: {
              mode: 'spread',
              poolSize: arrangement.poolSize,
              ...(p.purchasePlan.arrangement?.crowdAvoid
                ? { crowdAvoid: p.purchasePlan.arrangement.crowdAvoid }
                : {}),
            },
          },
          candidates: p.candidates,
        },
        (prog) => {
          if (!alive) return;
          if (prog.phase === 'train') {
            setStage({
              kind: 'running',
              step: 2,
              detail: `전략 후보 비교 중 (${prog.done + 1}/${total}) · ${prog.label}`,
              percent: 10 + Math.round((prog.done / Math.max(1, total)) * 80),
            });
          } else {
            setStage({ kind: 'running', step: 3, detail: `고른 전략 검증 중 · ${prog.label}`, percent: 92 });
          }
        },
        () => !alive || abortRef.current,
      );
      if (!alive || abortRef.current) return;
      if (!setup) {
        setStage({ kind: 'failed', message: '데이터가 부족해 자동 설정을 끝내지 못했습니다.' });
        return;
      }
      setStage({ kind: 'done', outcome: { arrangement, setup } });
    };
    void run();
    return () => {
      alive = false;
      abortRef.current = true;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const steps = ['번호 배치 맞춤', '전략 후보 비교', '검증'];
  return (
    <div className="strategy-modal-backdrop" role="dialog" aria-modal="true" aria-label="원클릭 자동 설정">
      <div className="strategy-modal-card optimizer-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="strategy-modal-header">
          <div className="row-wrap" style={{ gap: 8 }}>
            <Wand2 size={18} color="#38bdf8" />
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>원클릭 자동 설정</h3>
              <div className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                과거 구간에서 성적이 좋았던 설정을 찾습니다.
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={cancel} aria-label="취소하고 닫기">
            <X size={15} />
          </button>
        </div>

        <div className="strategy-modal-body stack-md">
          <ol className="auto-setup-steps">
            {steps.map((label, idx) => {
              const n = (idx + 1) as 1 | 2 | 3;
              const state =
                stage.kind === 'done'
                  ? 'done'
                  : stage.kind === 'running'
                    ? n < stage.step
                      ? 'done'
                      : n === stage.step
                        ? 'active'
                        : ''
                    : '';
              return (
                <li key={label} className={state}>
                  {state === 'done' ? <Check size={13} /> : state === 'active' ? <Loader2 size={13} className="spin-icon" /> : <span>{n}</span>}
                  {label}
                </li>
              );
            })}
          </ol>

          {stage.kind === 'running' && (
            <div className="optimizer-progress-box">
              <div className="optimizer-progress-track">
                <div className="optimizer-progress-fill" style={{ width: `${Math.max(2, stage.percent)}%` }} />
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                {stage.detail}
              </div>
            </div>
          )}

          {stage.kind === 'failed' && <div className="optimizer-timeout-alert">{stage.message}</div>}

          {stage.kind === 'done' && <AutoSetupSummary outcome={stage.outcome} />}
        </div>

        <div className="strategy-modal-footer">
          <span className="muted" style={{ fontSize: 12 }}>
            취소하면 아무것도 바뀌지 않습니다
          </span>
          <div className="row-wrap" style={{ gap: 8 }}>
            <button type="button" className="btn optimizer-footer-btn" onClick={cancel}>
              취소
            </button>
            {stage.kind === 'done' && (
              <>
                <button
                  type="button"
                  className="btn optimizer-footer-btn"
                  onClick={() => props.onApply(stage.outcome, false)}
                >
                  적용만
                </button>
                <button
                  type="button"
                  className="btn btn-primary optimizer-footer-btn"
                  onClick={() => props.onApply(stage.outcome, true)}
                >
                  <Check size={15} /> 적용하고 최종 번호 보기
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const AutoSetupSummary: React.FC<{ outcome: AutoSetupOutcome }> = ({ outcome }) => {
  const { arrangement, setup } = outcome;
  const chosenTrain = setup.train[setup.chosenIndex].result;
  const val = setup.validation;
  const top = topPct(val);
  const ranked = setup.train
    .map((t, idx) => ({ ...t, idx }))
    .sort((a, b) => b.result.hitRounds - a.result.hitRounds || countWins(b.result) - countWins(a.result) || a.idx - b.idx);
  return (
    <div className="stack-sm">
      <div className="auto-setup-summary">
        <div>
          <span className="muted">번호 배치</span>
          <strong>분산 배치 · 후보 {arrangement.poolSize}개</strong>
        </div>
        <div>
          <span className="muted">점수 전략</span>
          <strong>{setup.chosen.label}</strong>
        </div>
        <div>
          <span className="muted">
            학습 구간 {setup.trainRange.start}~{setup.trainRange.end}회
          </span>
          <strong>
            당첨 회차 {chosenTrain.hitRounds}/{chosenTrain.testedRounds} · 당첨 {countWins(chosenTrain)}회
          </strong>
        </div>
        <div>
          <span className="muted">
            검증 구간 {setup.validationRange.start}~{setup.validationRange.end}회
          </span>
          <strong>
            당첨 회차 {val.hitRounds}/{val.testedRounds}
            {val.nullStats ? ` · 무작위 기대 ${val.nullStats.expectedHitRounds.toFixed(1)}회` : ''}
            {top !== null ? ` · 상위 ${top}%` : ''}
          </strong>
        </div>
      </div>
      <details className="auto-setup-candidates">
        <summary>
          전략 후보 {setup.train.length}개의 학습 구간 성적 (최근 {AUTO_SETUP_VALIDATION_ROUNDS}회 직전{' '}
          {AUTO_SETUP_TRAIN_ROUNDS}회)
        </summary>
        <table className="data-table">
          <thead>
            <tr>
              <th>전략</th>
              <th>당첨 회차</th>
              <th>당첨 횟수</th>
            </tr>
          </thead>
          <tbody>
            {ranked.map((t) => (
              <tr key={t.candidate.id} className={t.idx === setup.chosenIndex ? 'chosen' : ''}>
                <td>{t.candidate.label}</td>
                <td>
                  {t.result.hitRounds}/{t.result.testedRounds}
                </td>
                <td>{countWins(t.result)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <div className="muted" style={{ fontSize: 11.5 }}>
        검증 구간 성적은 고른 전략을 확인만 한 것이고, 후보를 고르는 데 쓰지 않았습니다.
      </div>
    </div>
  );
};
