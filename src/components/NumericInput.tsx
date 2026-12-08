import React, { useState } from 'react';

interface NumericInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'type' | 'value' | 'defaultValue' | 'onChange'
  > {
  value: number;
  defaultValue?: number;
  min?: number;
  max?: number;
  integer?: boolean;
  onChangeValue: (next: number) => void;
}

export const NumericInput: React.FC<NumericInputProps> = ({
  value,
  defaultValue,
  min,
  max,
  integer = true,
  onChangeValue,
  onFocus,
  onBlur,
  ...rest
}) => {
  const [draft, setDraft] = useState<string | null>(null);

  const clampValue = (num: number): number => {
    let resolved = integer ? Math.floor(num) : num;
    if (min !== undefined) resolved = Math.max(min, resolved);
    if (max !== undefined) resolved = Math.min(max, resolved);
    return resolved;
  };

  return (
    <input
      {...rest}
      type="number"
      min={min}
      max={max}
      value={draft !== null ? draft : String(value)}
      onFocus={(e) => {
        setDraft(String(value));
        onFocus?.(e);
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (raw.trim() === '') return;
        const parsed = Number(raw);
        if (!Number.isFinite(parsed)) return;
        const normalized = integer ? Math.floor(parsed) : parsed;
        if (min !== undefined && normalized < min) return;
        if (max !== undefined && normalized > max) return;
        onChangeValue(normalized);
      }}
      onBlur={(e) => {
        const raw = (draft ?? String(value)).trim();
        const fallback = defaultValue ?? min ?? 0;
        let resolved = fallback;
        if (raw !== '') {
          const parsed = Number(raw);
          if (Number.isFinite(parsed)) {
            resolved = parsed;
          }
        }
        resolved = clampValue(resolved);
        setDraft(null);
        if (resolved !== value) {
          onChangeValue(resolved);
        }
        onBlur?.(e);
      }}
    />
  );
};
