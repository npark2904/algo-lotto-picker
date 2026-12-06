import React from 'react';
import type { TicketNumberSource } from '../types/lotto';
import { getBallColorTheme } from '../utils/ballColors';

interface LottoBallProps {
  num: number;
  size?: 'sm' | 'md' | 'lg';
  source?: TicketNumberSource;
  highlight?: boolean;
  bonusHighlight?: boolean;
  dimmed?: boolean;
  title?: string;
}

export const LottoBall: React.FC<LottoBallProps> = ({
  num,
  size = 'md',
  source,
  highlight = false,
  bonusHighlight = false,
  dimmed = false,
  title,
}) => {
  const theme = getBallColorTheme(num);

  return (
    <span
      className={`lotto-ball ${size} ${highlight ? 'hit-ring' : ''} ${
        bonusHighlight && !highlight ? 'bonus-hit-ring' : ''
      } ${dimmed ? 'dimmed' : ''}`}
      style={{
        background: `radial-gradient(circle at 30% 28%, ${theme.border}, ${theme.bg} 68%)`,
        borderColor: theme.border,
        color: theme.text,
      }}
      title={title || `${num}번 (${theme.label})`}
    >
      {num}
      {source && (
        <span className={`ball-badge src-${source}`}>
          {source === 'FIXED' ? '고' : source === 'STAT' ? '통' : source}
        </span>
      )}
    </span>
  );
};
