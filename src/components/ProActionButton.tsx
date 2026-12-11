import { Crown, Lock } from 'lucide-react';
import React, { useEffect, useState } from 'react';

interface ProActionButtonProps {
  label: string;
  isPremium: boolean;
  onClick: () => void;
  /** Where the same setting can be made by hand (completes "같은 설정을 ○○에서 직접 할 수 있습니다."). */
  manualHint: string;
  title?: string;
  disabled?: boolean;
  /** Shown under the button while it is disabled (why it cannot be used now). */
  disabledHint?: string;
  icon?: React.ReactNode;
}

const HINT_MS = 6000;

/**
 * Button of a PRO automatic feature. Without PRO it stays visible but locked: pressing it only
 * explains where the same setting can be made by hand, and changes nothing.
 */
export const ProActionButton: React.FC<ProActionButtonProps> = ({
  label,
  isPremium,
  onClick,
  manualHint,
  title,
  disabled = false,
  disabledHint,
  icon,
}) => {
  const [hintOpen, setHintOpen] = useState(false);

  useEffect(() => {
    if (!hintOpen) return;
    const timer = window.setTimeout(() => setHintOpen(false), HINT_MS);
    return () => window.clearTimeout(timer);
  }, [hintOpen]);

  const locked = !isPremium;
  return (
    <span className="pro-action">
      <button
        type="button"
        className={`btn btn-premium ${locked ? 'is-locked' : ''}`}
        disabled={disabled}
        aria-disabled={locked || disabled}
        title={locked ? 'PRO 전용 자동 기능' : title}
        onClick={() => {
          if (locked) {
            setHintOpen((v) => !v);
            return;
          }
          onClick();
        }}
      >
        {locked ? <Lock size={13} color="#fbbf24" /> : (icon ?? <Crown size={14} color="#fbbf24" />)}
        {label}
        <span className="premium-pill">PRO</span>
      </button>
      {locked && hintOpen && (
        <span className="pro-action-hint" role="status">
          PRO 전용 자동 기능입니다. 같은 설정을 {manualHint}에서 직접 할 수 있습니다.
        </span>
      )}
      {disabled && disabledHint && <span className="pro-action-note">{disabledHint}</span>}
    </span>
  );
};
