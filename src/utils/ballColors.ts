export interface BallColorTheme {
  bg: string;
  border: string;
  text: string;
  label: string;
}

export function getBallColorTheme(num: number): BallColorTheme {
  if (num <= 10) {
    return {
      bg: '#f5b400',
      border: '#ffd659',
      text: '#1c1400',
      label: '1~10번대(노랑)',
    };
  }
  if (num <= 20) {
    return {
      bg: '#2b7de9',
      border: '#6ca9ff',
      text: '#ffffff',
      label: '11~20번대(파랑)',
    };
  }
  if (num <= 30) {
    return {
      bg: '#e5484d',
      border: '#ff8085',
      text: '#ffffff',
      label: '21~30번대(빨강)',
    };
  }
  if (num <= 40) {
    return {
      bg: '#64748b',
      border: '#94a3b8',
      text: '#ffffff',
      label: '31~40번대(회색)',
    };
  }
  return {
    bg: '#22a06b',
    border: '#57d9a3',
    text: '#ffffff',
    label: '41~45번대(초록)',
  };
}

export function getDecadeIndex(num: number): number {
  if (num <= 10) return 0;
  if (num <= 20) return 1;
  if (num <= 30) return 2;
  if (num <= 40) return 3;
  return 4;
}
