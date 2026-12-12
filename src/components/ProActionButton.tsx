import { Crown } from 'lucide-react';
import React from 'react';

interface ProActionButtonProps {
  label: string;
  isPremium: boolean;
  onClick: () => void;
  title?: string;
  disabled?: boolean;
  /** Shown under the button while it is disabled (why it cannot be used now). */
  disabledHint?: string;
  icon?: React.ReactNode;
}

/**
 * Button of a PRO automatic feature. It is rendered only for PRO users; other users do not see it.
 */
export const ProActionButton: React.FC<ProActionButtonProps> = ({
  label,
  isPremium,
  onClick,
  title,
  disabled = false,
  disabledHint,
  icon,
}) => {
  if (!isPremium) return null;
  return (
    <span className="pro-action">
      <button type="button" className="btn btn-premium" disabled={disabled} title={title} onClick={onClick}>
        {icon ?? <Crown size={14} color="#fbbf24" />}
        {label}
        <span className="premium-pill">PRO</span>
      </button>
      {disabled && disabledHint && <span className="pro-action-note">{disabledHint}</span>}
    </span>
  );
};
