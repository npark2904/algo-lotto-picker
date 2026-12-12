/* Phase 9B A1: does recency weighting (decayHalfLife) change the top-15 hit count of the three
 * algorithms that count every draw of their learning window the same way?
 * Walk-forward: the score for draw t uses draws[0..t-1] only. Paired comparison against "off" per
 * round, Holm correction over all (algorithm, reference period, H) tests. Spec: doc/specs/PHASE9B_*.md 4절 A1.
 * bundle: node_modules/.bin/esbuild scripts/research/lotto_decay_experiment.ts --bundle --platform=node --format=esm --outfile=<tmp>/decay_exp.mjs
 * usage:  node <tmp>/decay_exp.mjs data/lotto_draws.json > report.md
 * env: START (first predicted draw index, default 300)
 * Not part of the app build (tsconfig includes only src).
 */
import fs from 'node:fs';
import { gapHazardPredictor } from '../../src/algorithms/gapHazard';
import { markovSynergyPredictor } from '../../src/algorithms/markovSynergy';
import { meanReversionPredictor } from '../../src/algorithms/meanReversion';
import { analyzeConvergence } from '../../src/analytics/convergence';

const payload = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const draws: any[] = [...payload.draws].sort((a: any, b: any) => a.round - b.round);
const n = draws.length;
const START = Number(process.env.START ?? 300);
const log = (m: string) => process.stderr.write(`[${m}]\n`);

const PARAMS = { tolerancePct: 2.5, convergenceWindowOverride: null, emaHalfLife: 10, markovBlend: 0.7 };
const EMPTY_PERSONAL: any = {
  enabled: false, groupA: [], groupB: [], excluded: [],
  pickMinA: 1, pickMaxA: 2, pickMinB: 1, pickMaxB: 2, condensedLines: 0, hedgeLines: 5,
};

const H_VALUES = [0, 13, 26, 52, 104, 208];
type Cfg = { alg: string; predictor: any; ref: '156' | 'full'; hs: number[] };
const CONFIGS: Cfg[] = [
  { alg: 'markovSynergy', predictor: markovSynergyPredictor, ref: '156', hs: H_VALUES },
  { alg: 'markovSynergy', predictor: markovSynergyPredictor, ref: 'full', hs: H_VALUES },
  { alg: 'gapHazard', predictor: gapHazardPredictor, ref: '156', hs: H_VALUES },
  { alg: 'gapHazard', predictor: gapHazardPredictor, ref: 'full', hs: H_VALUES },
  // meanReversion reads its own convergence window (W*, default 52) and ignores the reference period
  { alg: 'meanReversion', predictor: meanReversionPredictor, ref: '156', hs: [0, 13, 26, 52] },
];

function seededTie(t: number): Float64Array {
  let s = (t * 2654435761) >>> 0;
  const out = new Float64Array(46);
  for (let i = 1; i <= 45; i += 1) {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    out[i] = ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }
  return out;
}

function top15Hits(scores: Record<number, number>, t: number): number {
  const tie = seededTie(t);
  const order = Array.from({ length: 45 }, (_, k) => k + 1).sort(
    (a, b) => scores[b] - scores[a] || tie[b] - tie[a],
  );
  const winning = new Set<number>(draws[t].numbers);
  let h = 0;
  for (let r = 0; r < 15; r += 1) if (winning.has(order[r])) h += 1;
  return h;
}

// per config, per H: array of hits per round
const hits: Record<string, number[]> = {};
const key = (c: Cfg, h: number) => `${c.alg}|${c.ref}|${h}`;
for (const c of CONFIGS) for (const h of c.hs) hits[key(c, h)] = [];

for (let t = START; t < n; t += 1) {
  const history = draws.slice(0, t);
  const conv = analyzeConvergence(history, false, 2.5, null);
  for (const c of CONFIGS) {
    for (const h of c.hs) {
      const ctx: any = {
        allDraws: history,
        filteredDraws: c.ref === 'full' ? [] : history.slice(-52),
        includeBonus: false,
        convergence: conv,
        personalInput: EMPTY_PERSONAL,
        personalLuck: null,
        params: h > 0 ? { ...PARAMS, decayHalfLife: h } : PARAMS,
      };
      hits[key(c, h)].push(top15Hits(c.predictor.evaluate(ctx).scores, t));
    }
  }
  if (t % 100 === 0) log(`t=${t}/${n}`);
}

// ---------- statistics ----------
const SD15 = Math.sqrt(6 * (15 / 45) * (30 / 45) * (39 / 44));
const mean = (a: number[]) => a.reduce((p, q) => p + q, 0) / a.length;
function normCdf(z: number): number {
  // Abramowitz-Stegun 7.1.26
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const tt = 1 / (1 + 0.3275911 * x);
  const y = 1 - ((((1.061405429 * tt - 1.453152027) * tt + 1.421413741) * tt - 0.284496736) * tt + 0.254829592) * tt * Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

interface Row { alg: string; ref: string; h: number; rounds: number; top15: number; z15: number; diff: number; se: number; p: number; pHolm: number; effRounds: string }
const rows: Row[] = [];
for (const c of CONFIGS) {
  const off = hits[key(c, 0)];
  const k = off.length;
  for (const h of c.hs) {
    const cur = hits[key(c, h)];
    const m = mean(cur);
    const d = cur.map((v, i) => v - off[i]);
    const md = mean(d);
    const sd = Math.sqrt(d.reduce((p, q) => p + (q - md) ** 2, 0) / Math.max(1, k - 1));
    const se = sd / Math.sqrt(k);
    const z = se > 0 ? md / se : 0;
    const p = h === 0 ? 1 : 2 * (1 - normCdf(Math.abs(z)));
    // effective sample size (Σw)² / Σw² of the window, as a share of the window length
    const win = c.alg === 'meanReversion' ? 52 : c.ref === 'full' ? n : 156;
    let sw = 0;
    let sw2 = 0;
    for (let a = 0; a < win; a += 1) {
      const w = h === 0 ? 1 : Math.pow(0.5, a / h);
      sw += w;
      sw2 += w * w;
    }
    const eff = `${Math.round((100 * (sw * sw) / sw2) / win)}%`;
    rows.push({ alg: c.alg, ref: c.ref, h, rounds: k, top15: m, z15: (m - 2) / (SD15 / Math.sqrt(k)), diff: md, se, p, pHolm: 1, effRounds: eff });
  }
}
// Holm over the tests (h > 0)
const tests = rows.filter((r) => r.h > 0).sort((a, b) => a.p - b.p);
let running = 0;
tests.forEach((r, i) => {
  const adj = Math.min(1, (tests.length - i) * r.p);
  running = Math.max(running, adj);
  r.pHolm = running;
});

const f = (x: number, d = 3) => x.toFixed(d);
console.log('# Phase 9B A1 — 시간 감쇠 실험 보고서\n');
console.log(`예측 대상: ${START + 1}~${n}회 (${n - START}회), 지표: 상위 15개 적중 수(무작위 기대 2.000). 기준은 끔(H=0)과의 회차별 쌍 차이, Holm 보정 ${tests.length}개 검정.\n`);
console.log('| 알고리즘 | 참고 기간 | H(회) | 상위15 평균 | 무작위 z | 끔 대비 차이 | SE | p | Holm p | 유효 표본 비중 |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  console.log(`| ${r.alg} | ${r.ref === 'full' ? '전체' : r.alg === 'meanReversion' ? 'W*(52)' : '156회'} | ${r.h === 0 ? '끔' : r.h} | ${f(r.top15)} | ${f(r.z15, 2)} | ${r.h === 0 ? '-' : (r.diff >= 0 ? '+' : '') + f(r.diff, 4)} | ${r.h === 0 ? '-' : f(r.se, 4)} | ${r.h === 0 ? '-' : f(r.p, 3)} | ${r.h === 0 ? '-' : f(r.pHolm, 3)} | ${r.effRounds} |`);
}
const sig = tests.filter((r) => r.pHolm < 0.05);
console.log(`\n판정(실험 전 고정): Holm 보정 p < 0.05인 비교 ${sig.length}개.`);
if (sig.length === 0) console.log('→ 끔 대비 유의한 차이가 없다. "효과 없음"으로 보고한다.');
for (const r of sig) console.log(`- ${r.alg} / ${r.ref} / H=${r.h}: 차이 ${r.diff >= 0 ? '+' : ''}${f(r.diff, 4)} (Holm p ${f(r.pHolm, 4)}) ${r.diff < 0 ? '→ 끔보다 나쁨, 선택 목록에서 뺀다' : '→ 끔보다 좋음'}`);
