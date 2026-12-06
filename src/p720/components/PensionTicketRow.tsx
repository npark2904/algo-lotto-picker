import React from 'react';
import {
  DIGIT_POS_LABELS,
  DIGIT_POSITIONS,
  type DigitPos,
  type DigitSource,
  type SixDigits,
} from '../types/p720';
import { getDigitPosColorTheme, getGroupColorTheme } from '../utils/slotColors';

interface PensionTicketRowProps {
  group: number | null; // null => 1~5조 전체 세트
  digits: SixDigits | number[];
  size?: 'sm' | 'md' | 'lg';
  digitSources?: DigitSource[];
  maskedPositions?: DigitPos[];
  actualDigits?: readonly number[];
  actualGroup?: number;
  highlightMode?: 'none' | 'suffix' | 'position';
  showPosLabels?: boolean;
  groupLabelOverride?: string;
}

export const PensionTicketRow: React.FC<PensionTicketRowProps> = ({
  group,
  digits,
  size = 'md',
  digitSources,
  maskedPositions,
  actualDigits,
  actualGroup,
  highlightMode = 'none',
  showPosLabels = false,
  groupLabelOverride,
}) => {
  const maskSet = new Set<DigitPos>(maskedPositions ?? []);

  // Determine matched positions for suffix or positional highlight
  const matchedPos = new Set<number>();
  if (actualDigits && actualDigits.length === 6) {
    if (highlightMode === 'suffix') {
      for (let i = 5; i >= 0; i -= 1) {
        if (digits[i] === actualDigits[i]) matchedPos.add(i);
        else break;
      }
    } else if (highlightMode === 'position') {
      for (let i = 0; i < 6; i += 1) {
        if (digits[i] === actualDigits[i]) matchedPos.add(i);
      }
    }
  }

  const groupMatched =
    actualGroup !== undefined &&
    (group === null || group === actualGroup) &&
    matchedPos.size === 6;

  const groupTheme = group !== null ? getGroupColorTheme(group) : null;

  return (
    <div className="p720-ticket-row">
      {groupLabelOverride ? (
        <span className={`p720-group-badge set-all ${size === 'sm' ? 'sm' : ''}`}>
          {groupLabelOverride}
        </span>
      ) : group === null ? (
        <span
          className={`p720-group-badge set-all ${size === 'sm' ? 'sm' : ''}`}
          title="1조~5조 모든 조 동일 번호 5장 세트"
        >
          1~5조
        </span>
      ) : (
        <span
          className={`p720-group-badge ${size === 'sm' ? 'sm' : ''} ${
            groupMatched ? 'matched' : ''
          }`}
          style={{
            background: groupTheme?.bg,
            borderColor: groupTheme?.border,
          }}
        >
          {group}조
        </span>
      )}

      {DIGIT_POSITIONS.map((pos) => {
        const d = digits[pos] ?? 0;
        const theme = getDigitPosColorTheme(pos);
        const src = digitSources?.[pos];
        const isMasked = maskSet.has(pos);
        const isMatched = matchedPos.has(pos);

        return (
          <div key={pos} className="p720-digit-cell">
            <span
              className={`p720-digit-tile ${size === 'sm' ? 'sm' : size === 'lg' ? 'lg' : ''} ${
                isMatched ? 'matched' : ''
              } ${isMasked ? 'masked-ring' : ''}`}
              style={{
                background: theme.bg,
                borderColor: theme.border,
              }}
              title={`${DIGIT_POS_LABELS[pos]}자리: ${d}${
                src === 'A'
                  ? ' (1차 직감 유지)'
                  : src === 'B'
                    ? ' (2차 후보 유지)'
                    : src === 'FIXED'
                      ? ' (사용자 고정)'
                      : src === 'STAT'
                        ? ' (통계 추천)'
                        : ''
              }`}
            >
              {d}
              {src && src !== 'STAT' && (
                <span className={`p720-src-badge src-${src}`}>
                  {src === 'A' ? 'A' : src === 'B' ? 'B' : '고'}
                </span>
              )}
            </span>
            {showPosLabels && <span className="p720-pos-sub">{DIGIT_POS_LABELS[pos]}</span>}
          </div>
        );
      })}
    </div>
  );
};
