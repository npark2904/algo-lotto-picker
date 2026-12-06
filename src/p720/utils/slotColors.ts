import type { DigitPos } from '../types/p720';

export interface SlotColorTheme {
  bg: string;
  border: string;
  text: string;
  label: string;
}

/**
 * 연금복권 720+ 공식 조·자릿수 색상 감각을 다크 UI에 맞게 정제한 팔레트
 */
export const GROUP_COLOR_THEMES: Record<number, SlotColorTheme> = {
  1: { bg: 'linear-gradient(135deg, #64748b, #475569)', border: '#94a3b8', text: '#f8fafc', label: '1조' },
  2: { bg: 'linear-gradient(135deg, #06b6d4, #0e7490)', border: '#22d3ee', text: '#ecfeff', label: '2조' },
  3: { bg: 'linear-gradient(135deg, #f59e0b, #b45309)', border: '#fbbf24', text: '#fffbeb', label: '3조' },
  4: { bg: 'linear-gradient(135deg, #ec4899, #9d174d)', border: '#f472b6', text: '#fdf2f8', label: '4조' },
  5: { bg: 'linear-gradient(135deg, #8b5cf6, #5b21b6)', border: '#a78bfa', text: '#f5f3ff', label: '5조' },
};

export const DIGIT_POS_COLOR_THEMES: Record<DigitPos, SlotColorTheme> = {
  0: { bg: 'linear-gradient(135deg, #f43f5e, #be123c)', border: '#fb7185', text: '#fff1f2', label: '십만' },
  1: { bg: 'linear-gradient(135deg, #f97316, #c2410c)', border: '#fb923c', text: '#fff7ed', label: '만' },
  2: { bg: 'linear-gradient(135deg, #eab308, #a16207)', border: '#facc15', text: '#fefce8', label: '천' },
  3: { bg: 'linear-gradient(135deg, #3b82f6, #1d4ed8)', border: '#60a5fa', text: '#eff6ff', label: '백' },
  4: { bg: 'linear-gradient(135deg, #8b5cf6, #6d28d9)', border: '#a78bfa', text: '#f5f3ff', label: '십' },
  5: { bg: 'linear-gradient(135deg, #10b981, #047857)', border: '#34d399', text: '#ecfdf5', label: '일' },
};

export function getGroupColorTheme(group: number): SlotColorTheme {
  return GROUP_COLOR_THEMES[group] ?? GROUP_COLOR_THEMES[1];
}

export function getDigitPosColorTheme(pos: DigitPos): SlotColorTheme {
  return DIGIT_POS_COLOR_THEMES[pos];
}
