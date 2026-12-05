export function normalizeScoresTo100(
  raw: Record<number, number>,
  floor = 5,
  ceil = 98,
): Record<number, number> {
  let min = Infinity;
  let max = -Infinity;
  for (let num = 1; num <= 45; num += 1) {
    const val = Number.isFinite(raw[num]) ? raw[num] : 0;
    if (val < min) min = val;
    if (val > max) max = val;
  }

  const out: Record<number, number> = {};
  const span = max - min;
  if (span <= 1e-9) {
    for (let num = 1; num <= 45; num += 1) {
      out[num] = 50;
    }
    return out;
  }

  for (let num = 1; num <= 45; num += 1) {
    const val = Number.isFinite(raw[num]) ? raw[num] : min;
    const norm = ((val - min) / span) * (ceil - floor) + floor;
    out[num] = Number(norm.toFixed(6));
  }
  return out;
}
