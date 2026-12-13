import React, { useState } from 'react';
import { ArrowRightLeft, RefreshCw } from 'lucide-react';
import type { GeneratedPensionTicket } from '../types/p720';
import type { ReplacementCandidate } from '../utils/soldOutReplace';
import { PensionTicketRow } from './PensionTicketRow';

interface SoldOutReplacePanelProps {
  ticket: GeneratedPensionTicket;
  /** 새 후보를 만든다. `extraExcludeKeys`는 화면에서 방금 매진 처리한 후보 등 추가로 피할 번호 키. */
  suggest: (count: number, extraExcludeKeys: string[]) => ReplacementCandidate[];
  /** 후보로 대표 번호를 바꾼다. */
  onReplace: (candidate: ReplacementCandidate) => void;
  /** 후보도 매진이라는 기록을 번호에 남긴다. */
  onMarkSoldOut: (key: string) => void;
}

/**
 * 매진된 번호 하나를 통째로 새 번호로 바꾸는 패널. 4단계와 저장함에서 같이 쓴다.
 * 후보도 매진이면 그 후보만 새 후보로 바꿔 보여 준다.
 */
export const SoldOutReplacePanel: React.FC<SoldOutReplacePanelProps> = ({
  ticket,
  suggest,
  onReplace,
  onMarkSoldOut,
}) => {
  const [candidates, setCandidates] = useState<ReplacementCandidate[]>(() => suggest(3, []));
  const [shown, setShown] = useState<string[]>(() => []);
  const isSet = ticket.mode === 'allGroupsSet';

  const allKeys = (list: ReplacementCandidate[]) => [...shown, ...list.map((c) => c.key)];

  const refill = () => {
    const next = suggest(3, allKeys(candidates));
    setShown((prev) => [...prev, ...candidates.map((c) => c.key)]);
    setCandidates(next);
  };

  const candidateSoldOut = (c: ReplacementCandidate) => {
    onMarkSoldOut(c.key);
    const rest = candidates.filter((x) => x.key !== c.key);
    const fresh = suggest(1, [...allKeys(candidates), c.key]);
    setShown((prev) => [...prev, c.key]);
    setCandidates([...rest, ...fresh]);
  };

  return (
    <div className="p720-backup-box" data-testid="soldout-panel">
      <div style={{ fontSize: 11, fontWeight: 700, color: '#93c5fd' }}>
        이 번호가 매진이면 새 번호로 바꿔 보세요. 교체하면 품절 대안(대체 후보)도 새 번호에 맞춰 바뀝니다.
      </div>
      {ticket.purchased && (
        <div className="muted" style={{ fontSize: 11 }}>
          실구매 표시는 교체하면 해제됩니다.
        </div>
      )}
      {candidates.length === 0 ? (
        <div className="muted" style={{ fontSize: 12 }}>
          지금 조건에서 더 고를 수 있는 번호가 없습니다.
        </div>
      ) : (
        candidates.map((c) => (
          <div
            key={c.key}
            className="row-wrap"
            style={{ justifyContent: 'space-between', gap: 6 }}
            data-testid="soldout-candidate"
          >
            <div className="row-wrap" style={{ gap: 8 }}>
              <PensionTicketRow group={isSet ? null : c.group} digits={c.digits} size="sm" />
              <span className="muted" style={{ fontSize: 11 }}>
                {c.compositeScore.toFixed(1)}점
              </span>
            </div>
            <div className="row-wrap" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                style={{ fontSize: 11, padding: '3px 8px' }}
                onClick={() => onReplace(c)}
              >
                <ArrowRightLeft size={11} />{' '}
                {ticket.purchased ? '실구매 해제하고 교체' : '이 번호로 교체'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                style={{ fontSize: 11, padding: '3px 8px' }}
                onClick={() => candidateSoldOut(c)}
              >
                이 후보도 매진
              </button>
            </div>
          </div>
        ))
      )}
      <div>
        <button
          type="button"
          className="btn btn-sm"
          style={{ fontSize: 11, padding: '3px 8px' }}
          onClick={refill}
        >
          <RefreshCw size={11} /> 새 후보 받기
        </button>
      </div>
    </div>
  );
};
