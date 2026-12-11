/* Research harness: walk-forward evaluation of number-scoring methods and ticket arrangements
 * on the real Lotto 6/45 history. Read-only against the project; writes only OUT_PATH.
 * bundle: node_modules/.bin/esbuild scripts/research/lotto_research.ts --bundle --platform=node --format=esm --outfile=<tmp>/lotto_research.mjs
 * usage:  node <tmp>/lotto_research.mjs data/lotto_draws.json <tmp>/out.json > <tmp>/report.txt
 * env: R_LONG (default 1000), R_ARR (default 200), PARTS (default "A,B,C"; "D" = arrangement grid), D_REPS (4), D_MC (10000), EXTRA_RESTARTS (0)
 * Not part of the app build (tsconfig includes only src). Results of the 1..1253 run: research_report_1253.txt
 */
import fs from 'node:fs';
import { meanReversionPredictor } from '../../src/algorithms/meanReversion';
import { gapHazardPredictor } from '../../src/algorithms/gapHazard';
import { emaMomentumPredictor } from '../../src/algorithms/emaMomentum';
import { markovSynergyPredictor } from '../../src/algorithms/markovSynergy';
import { hurstSpectralPredictor } from '../../src/algorithms/hurstSpectral';
import { generateTickets } from '../../src/algorithms/ticketGenerator';
import { analyzeConvergence } from '../../src/analytics/convergence';
import { DEFAULT_COMBINATION_FILTER } from '../../src/utils/combinatorics';

const DATA_PATH = process.argv[2];
const OUT_PATH = process.argv[3];
const R_LONG = Number(process.env.R_LONG ?? 1000);
const R_ARR = Number(process.env.R_ARR ?? 200);
const PARTS = (process.env.PARTS ?? 'A,B,C').split(',');
const T0 = Date.now();
const log = (msg: string) => process.stderr.write(`[${((Date.now() - T0) / 1000).toFixed(1)}s] ${msg}\n`);

function rngOf(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- data ----------
const payload = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
const draws: any[] = [...payload.draws].sort((a: any, b: any) => a.round - b.round);
const n = draws.length;
const P = 6 / 45;
const hit: Uint8Array[] = draws.map((d) => {
  const a = new Uint8Array(47);
  for (const x of d.numbers) a[x] = 1;
  return a;
});
const prefix: Int32Array[] = [new Int32Array(46)];
for (let t = 0; t < n; t += 1) {
  const next = prefix[t].slice();
  for (const x of draws[t].numbers) next[x] += 1;
  prefix.push(next);
}
const gapAt: Int16Array[] = [];
{
  const last = new Int32Array(46).fill(-1);
  for (let t = 0; t <= n; t += 1) {
    const g = new Int16Array(46);
    for (let i = 1; i <= 45; i += 1) g[i] = last[i] < 0 ? t : t - 1 - last[i];
    gapAt.push(g);
    if (t < n) for (const x of draws[t].numbers) last[x] = t;
  }
}
const emaAt: Float64Array[] = [];
{
  const d = Math.pow(0.5, 1 / 6);
  const cur = new Float64Array(46);
  for (let t = 0; t <= n; t += 1) {
    emaAt.push(cur.slice());
    if (t < n) for (let i = 1; i <= 45; i += 1) cur[i] = cur[i] * d + hit[t][i];
  }
}
const cntW = (t: number, i: number, W: number) => prefix[t][i] - prefix[Math.max(0, t - W)][i];

const out: any = { meta: { rounds: n, firstRound: draws[0].round, lastRound: draws[n - 1].round, R_LONG, R_ARR } };

// ---------- Part A: uniformity ----------
if (PARTS.includes('A')) {
  const e = n * P;
  let x2 = 0;
  let minC = Infinity;
  let maxC = -Infinity;
  for (let i = 1; i <= 45; i += 1) {
    const c = prefix[n][i];
    x2 += ((c - e) * (c - e)) / e;
    if (c < minC) minC = c;
    if (c > maxC) maxC = c;
  }
  const x2c = (x2 * 44) / 39; // correction for sampling 6 without replacement
  out.partA = {
    expectedCount: Number(e.toFixed(2)),
    minCount: minC,
    maxCount: maxC,
    chi2Corrected: Number(x2c.toFixed(2)),
    df: 44,
    zApprox: Number(((x2c - 44) / Math.sqrt(88)).toFixed(2)),
  };
  // lag-1 repeat: mean number of numbers repeated from the previous draw (null 0.8)
  let rep = 0;
  for (let t = 1; t < n; t += 1) for (const x of draws[t].numbers) rep += hit[t - 1][x];
  const repMean = rep / (n - 1);
  const repSd = Math.sqrt(6 * P * (1 - P) * (39 / 44));
  out.partA.lag1RepeatMean = Number(repMean.toFixed(4));
  out.partA.lag1RepeatZ = Number(((repMean - 0.8) / (repSd / Math.sqrt(n - 1))).toFixed(2));
  log('part A done');
}

// ---------- scoring methods ----------
const PARAMS = { tolerancePct: 2.5, convergenceWindowOverride: null, emaHalfLife: 10, markovBlend: 0.7 };
const EMPTY_PERSONAL: any = {
  enabled: false, groupA: [], groupB: [], excluded: [],
  pickMinA: 1, pickMaxA: 2, pickMinB: 1, pickMaxB: 2, condensedLines: 0, hedgeLines: 5,
};
const existingPredictors = [meanReversionPredictor, gapHazardPredictor, emaMomentumPredictor, markovSynergyPredictor, hurstSpectralPredictor];
const existingCache = new Map<number, Record<string, Float64Array>>();
function existing(t: number): Record<string, Float64Array> {
  let c = existingCache.get(t);
  if (c) return c;
  const history = draws.slice(0, t);
  const conv = analyzeConvergence(history, false, 2.5, null);
  const ctx: any = {
    allDraws: history, filteredDraws: history.slice(-52), includeBonus: false,
    convergence: conv, personalInput: EMPTY_PERSONAL, personalLuck: null, params: PARAMS,
  };
  c = {};
  for (const p of existingPredictors) {
    const r = p.evaluate(ctx);
    const v = new Float64Array(46);
    for (let i = 1; i <= 45; i += 1) v[i] = r.scores[i];
    c[p.id] = v;
  }
  existingCache.set(t, c);
  return c;
}
const vec = (f: (i: number) => number) => {
  const v = new Float64Array(46);
  for (let i = 1; i <= 45; i += 1) v[i] = f(i);
  return v;
};

// window logistic "rule learner"
const F = 12;
const featCache = new Map<number, Float64Array>();
function featAt(t: number): Float64Array {
  let x = featCache.get(t);
  if (x) return x;
  x = new Float64Array(46 * F);
  const prev = t >= 1 ? draws[t - 1].numbers : [];
  for (let i = 1; i <= 45; i += 1) {
    const b = i * F;
    x[b] = 1;
    [5, 10, 20, 50, 100].forEach((W, k) => {
      const We = Math.min(W, t);
      x![b + 1 + k] = We > 0 ? (cntW(t, i, We) - We * P) / Math.sqrt(We * P * (1 - P)) : 0;
    });
    x[b + 6] = Math.min(gapAt[t][i], 40) / 10;
    x[b + 7] = t >= 1 ? hit[t - 1][i] : 0;
    x[b + 8] = t >= 2 ? hit[t - 2][i] : 0;
    x[b + 9] = t >= 1 ? hit[t - 1][i - 1] * (i > 1 ? 1 : 0) + hit[t - 1][i + 1] * (i < 45 ? 1 : 0) : 0;
    let ld = 0;
    let dc = 0;
    for (const j of prev) {
      if (j !== i) {
        if (j % 10 === i % 10) ld += 1;
        if (Math.floor(j / 10) === Math.floor(i / 10)) dc += 1;
      }
    }
    x[b + 10] = ld;
    x[b + 11] = dc;
  }
  featCache.set(t, x);
  return x;
}
function solve(A: Float64Array, bvec: Float64Array, m: number): Float64Array {
  const M = Array.from({ length: m }, (_, r) => {
    const row = new Float64Array(m + 1);
    for (let c = 0; c < m; c += 1) row[c] = A[r * m + c];
    row[m] = bvec[r];
    return row;
  });
  for (let c = 0; c < m; c += 1) {
    let piv = c;
    for (let r = c + 1; r < m; r += 1) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c] || 1e-12;
    for (let k = c; k <= m; k += 1) M[c][k] /= d;
    for (let r = 0; r < m; r += 1) {
      if (r === c) continue;
      const f = M[r][c];
      if (f === 0) continue;
      for (let k = c; k <= m; k += 1) M[r][k] -= f * M[c][k];
    }
  }
  return Float64Array.from(M.map((row) => row[m]));
}
function makeLogit(W: number, lambda: number) {
  const beta = new Float64Array(F);
  beta[0] = Math.log(P / (1 - P));
  return (t: number): Float64Array => {
    const start = Math.max(2, t - W);
    for (let it = 0; it < 3; it += 1) {
      const g = new Float64Array(F);
      const H = new Float64Array(F * F);
      for (let s = start; s < t; s += 1) {
        const X = featAt(s);
        for (let i = 1; i <= 45; i += 1) {
          const b = i * F;
          let z = 0;
          for (let k = 0; k < F; k += 1) z += beta[k] * X[b + k];
          const pr = 1 / (1 + Math.exp(-z));
          const r = hit[s][i] - pr;
          const wgt = pr * (1 - pr);
          for (let k = 0; k < F; k += 1) {
            const xk = X[b + k];
            if (xk === 0) continue;
            g[k] += r * xk;
            const wx = wgt * xk;
            for (let l = 0; l <= k; l += 1) H[k * F + l] += wx * X[b + l];
          }
        }
      }
      for (let k = 0; k < F; k += 1) for (let l = 0; l < k; l += 1) H[l * F + k] = H[k * F + l];
      for (let k = 1; k < F; k += 1) {
        g[k] -= lambda * beta[k];
        H[k * F + k] += lambda;
      }
      H[0] += 1e-6;
      const delta = solve(H, g, F);
      for (let k = 0; k < F; k += 1) beta[k] += Math.max(-2, Math.min(2, delta[k]));
    }
    const X = featAt(t);
    return vec((i) => {
      let z = 0;
      for (let k = 0; k < F; k += 1) z += beta[k] * X[i * F + k];
      return z;
    });
  };
}

// analog (similar past state) methods
const unitEma: Float64Array[] = emaAt.map((v) => {
  let m = 0;
  for (let i = 1; i <= 45; i += 1) m += v[i];
  m /= 45;
  const u = new Float64Array(46);
  let ss = 0;
  for (let i = 1; i <= 45; i += 1) {
    u[i] = v[i] - m;
    ss += u[i] * u[i];
  }
  const nn = Math.sqrt(ss) || 1;
  for (let i = 1; i <= 45; i += 1) u[i] /= nn;
  return u;
});
function analogDirect(t: number): Float64Array {
  const K = 25;
  const ut = unitEma[t];
  const sims: { s: number; v: number }[] = [];
  for (let s = 30; s < t; s += 1) {
    const us = unitEma[s];
    let d = 0;
    for (let i = 1; i <= 45; i += 1) d += ut[i] * us[i];
    sims.push({ s, v: d });
  }
  sims.sort((a, b) => b.v - a.v);
  const sc = new Float64Array(46);
  for (let k = 0; k < Math.min(K, sims.length); k += 1) {
    const { s, v } = sims[k];
    for (const x of draws[s].numbers) sc[x] += Math.max(0, v);
  }
  return sc;
}
const numAtRank: Uint8Array[] = [];
const rankOf: Uint8Array[] = [];
for (let t = 0; t <= n; t += 1) {
  const ord = Array.from({ length: 45 }, (_, k) => k + 1).sort(
    (a, b) => emaAt[t][b] - emaAt[t][a] || gapAt[t][a] - gapAt[t][b] || a - b,
  );
  const nr = new Uint8Array(45);
  const ro = new Uint8Array(46);
  ord.forEach((num, r) => {
    nr[r] = num;
    ro[num] = r;
  });
  numAtRank.push(nr);
  rankOf.push(ro);
}
const GF = 6;
const finger: Float64Array[] = [];
for (let t = 0; t <= n; t += 1) {
  const g = new Float64Array(GF);
  if (t >= 2) {
    const p1 = draws[t - 1].numbers as number[];
    let rep = 0;
    let sum = 0;
    let odd = 0;
    for (const x of p1) {
      rep += hit[t - 2][x];
      sum += x;
      odd += x % 2;
    }
    let m = 0;
    for (let i = 1; i <= 45; i += 1) m += emaAt[t][i];
    m /= 45;
    let ss = 0;
    let longGap = 0;
    for (let i = 1; i <= 45; i += 1) {
      ss += (emaAt[t][i] - m) ** 2;
      if (gapAt[t][i] >= 15) longGap += 1;
    }
    g[0] = rep;
    g[1] = sum;
    g[2] = odd;
    g[3] = Math.sqrt(ss / 45);
    g[4] = longGap;
    g[5] = Math.max(...p1) - Math.min(...p1);
  }
  finger.push(g);
}
{
  // standardize with early rounds only (strictly before any evaluated round)
  const lo = 30;
  const hi = Math.min(250, n);
  for (let k = 0; k < GF; k += 1) {
    let m = 0;
    for (let t = lo; t < hi; t += 1) m += finger[t][k];
    m /= hi - lo;
    let ss = 0;
    for (let t = lo; t < hi; t += 1) ss += (finger[t][k] - m) ** 2;
    const sd = Math.sqrt(ss / (hi - lo)) || 1;
    for (let t = 0; t <= n; t += 1) finger[t][k] = (finger[t][k] - m) / sd;
  }
}
function analogRole(t: number): Float64Array {
  const K = 40;
  const gt = finger[t];
  const dists: { s: number; v: number }[] = [];
  for (let s = 30; s < t; s += 1) {
    let d = 0;
    for (let k = 0; k < GF; k += 1) d += (gt[k] - finger[s][k]) ** 2;
    dists.push({ s, v: d });
  }
  dists.sort((a, b) => a.v - b.v);
  const roleHit = new Float64Array(45);
  for (let k = 0; k < Math.min(K, dists.length); k += 1) {
    const s = dists[k].s;
    for (let r = 0; r < 45; r += 1) roleHit[r] += hit[s][numAtRank[s][r]];
  }
  const sm = new Float64Array(45);
  for (let r = 0; r < 45; r += 1) {
    let a = 0;
    let wsum = 0;
    for (let d = -3; d <= 3; d += 1) {
      const rr = r + d;
      if (rr < 0 || rr >= 45) continue;
      const w = 4 - Math.abs(d);
      a += w * roleHit[rr];
      wsum += w;
    }
    sm[r] = a / wsum;
  }
  return vec((i) => sm[rankOf[t][i]]);
}

const logit60 = makeLogit(60, 50);
const logit300 = makeLogit(300, 50);
const baseMethods: { id: string; label: string; fn: (t: number) => Float64Array }[] = [
  { id: 'meanReversion', label: '기존 평균 수렴', fn: (t) => existing(t).meanReversion },
  { id: 'gapHazard', label: '기존 오래 안 나온 번호', fn: (t) => existing(t).gapHazard },
  { id: 'emaMomentum', label: '기존 최근 자주(EMA,1y)', fn: (t) => existing(t).emaMomentum },
  { id: 'markovSynergy', label: '기존 직전 회차 연관', fn: (t) => existing(t).markovSynergy },
  { id: 'hurstSpectral', label: '기존 AI 변곡점', fn: (t) => existing(t).hurstSpectral },
  { id: 'hot13', label: '최근 13회 다출현', fn: (t) => vec((i) => cntW(t, i, 13)) },
  { id: 'hot30', label: '최근 30회 다출현', fn: (t) => vec((i) => cntW(t, i, 30)) },
  { id: 'hot52', label: '최근 52회 다출현', fn: (t) => vec((i) => cntW(t, i, 52)) },
  { id: 'hot100', label: '최근 100회 다출현', fn: (t) => vec((i) => cntW(t, i, 100)) },
  { id: 'hotAll', label: '전체 누적 다출현', fn: (t) => vec((i) => prefix[t][i]) },
  { id: 'cold30', label: '최근 30회 소출현', fn: (t) => vec((i) => -cntW(t, i, 30)) },
  { id: 'longGap', label: '최장 미출현', fn: (t) => vec((i) => gapAt[t][i]) },
  { id: 'logit60', label: '윈도우 규칙학습(60회)', fn: logit60 },
  { id: 'logit300', label: '윈도우 규칙학습(300회)', fn: logit300 },
  { id: 'analogDirect', label: '유사 구간(번호 동일성)', fn: analogDirect },
  { id: 'analogRole', label: '유사 구간(역할 전이)', fn: analogRole },
];

// ---------- metrics ----------
const tieRng = rngOf(12345);
function orderDesc(sc: Float64Array): number[] {
  const tie = new Float64Array(46);
  for (let i = 1; i <= 45; i += 1) tie[i] = tieRng();
  return Array.from({ length: 45 }, (_, k) => k + 1).sort((a, b) => sc[b] - sc[a] || tie[b] - tie[a]);
}
function metricsOf(sc: Float64Array, t: number): { top15: number; top10: number; auc: number } {
  const ord = orderDesc(sc);
  let top15 = 0;
  let top10 = 0;
  let u = 0;
  let seenHits = 0;
  for (let r = 0; r < 45; r += 1) {
    if (hit[t][ord[r]]) {
      seenHits += 1;
      if (r < 15) top15 += 1;
      if (r < 10) top10 += 1;
    } else {
      u += seenHits; // each non-hit ranked below `seenHits` hits
    }
  }
  return { top15, top10, auc: u / (6 * 39) };
}
function zscore(sc: Float64Array): Float64Array {
  let m = 0;
  for (let i = 1; i <= 45; i += 1) m += sc[i];
  m /= 45;
  let ss = 0;
  for (let i = 1; i <= 45; i += 1) ss += (sc[i] - m) ** 2;
  const sd = Math.sqrt(ss / 45);
  const z = new Float64Array(46);
  if (sd < 1e-12) return z;
  for (let i = 1; i <= 45; i += 1) z[i] = (sc[i] - m) / sd;
  return z;
}

const SD15 = Math.sqrt(6 * (15 / 45) * (30 / 45) * (39 / 44));
const SD10 = Math.sqrt(6 * (10 / 45) * (35 / 45) * (39 / 44));
const SDAUC = Math.sqrt(46 / (12 * 6 * 39));
function summarize(m15: number[], m10: number[], auc: number[], lastK: number) {
  const a = m15.slice(-lastK);
  const b = auc.slice(-lastK);
  const c = m10.slice(-lastK);
  const k = a.length;
  const mean = (x: number[]) => x.reduce((p, q) => p + q, 0) / x.length;
  const mu15 = mean(a);
  const muA = mean(b);
  const mu10 = mean(c);
  return {
    rounds: k,
    top15: Number(mu15.toFixed(3)),
    z15: Number(((mu15 - 2) / (SD15 / Math.sqrt(k))).toFixed(2)),
    top10: Number(mu10.toFixed(3)),
    z10: Number(((mu10 - 60 / 45) / (SD10 / Math.sqrt(k))).toFixed(2)),
    auc: Number(muA.toFixed(4)),
    zAuc: Number(((muA - 0.5) / (SDAUC / Math.sqrt(k))).toFixed(2)),
    pool3plusPct: Number(((a.filter((x) => x >= 3).length / k) * 100).toFixed(1)),
  };
}

// ---------- Part B: predictive edge ----------
const WARM = 60;
const tStart = Math.max(260, n - R_LONG);
const tWarm = tStart - WARM;
const zStore: Record<string, Float64Array[]> = {}; // z-scored score vectors indexed by t - tWarm
const aucStore: Record<string, number[]> = {};
const store15: Record<string, number[]> = {};
const store10: Record<string, number[]> = {};
const scoreOf: Record<string, (t: number) => Float64Array> = {};

if (PARTS.includes('B') || PARTS.includes('C')) {
  for (const m of baseMethods) {
    zStore[m.id] = [];
    aucStore[m.id] = [];
    store15[m.id] = [];
    store10[m.id] = [];
  }
  for (let t = tWarm; t < n; t += 1) {
    for (const m of baseMethods) {
      const sc = m.fn(t);
      const mt = metricsOf(sc, t);
      zStore[m.id].push(zscore(sc));
      aucStore[m.id].push(mt.auc);
      store15[m.id].push(mt.top15);
      store10[m.id].push(mt.top10);
    }
    if ((t - tWarm) % 100 === 0) log(`part B base methods t=${t}/${n}`);
  }
  for (const m of baseMethods) scoreOf[m.id] = (t) => zStore[m.id][t - tWarm];

  // composites (causal: weights at t use only performance at s < t)
  const composites: { id: string; label: string; fn: (t: number) => Float64Array }[] = [];
  const wsum = (parts: [string, number][]) => (t: number) => {
    const ex = existing(t);
    return vec((i) => parts.reduce((acc, [id, w]) => acc + w * ex[id][i], 0));
  };
  composites.push({
    id: 'balanced', label: '기존 균형 복합(35/25/15/15)',
    fn: wsum([['meanReversion', 35], ['gapHazard', 25], ['emaMomentum', 15], ['markovSynergy', 15]]),
  });
  composites.push({
    id: 'aiResonance', label: '기존 AI 공명 복합',
    fn: wsum([['hurstSpectral', 50], ['meanReversion', 25], ['gapHazard', 10], ['markovSynergy', 10], ['emaMomentum', 5]]),
  });
  const expertIds = baseMethods.map((m) => m.id);
  const makeHedge = (eta: number, gamma: number) => (t: number) => {
    const k = t - tWarm;
    const sc = new Float64Array(46);
    for (const id of expertIds) {
      let cum = 0;
      for (let s = Math.max(0, k - 150); s < k; s += 1) cum += Math.pow(gamma, k - 1 - s) * ((aucStore[id][s] - 0.5) / SDAUC);
      // signed expert: positive weight follows it, negative weight fades it
      const w = Math.tanh(eta * cum);
      const z = zStore[id][k];
      for (let i = 1; i <= 45; i += 1) sc[i] += w * z[i];
    }
    return sc;
  };
  composites.push({ id: 'hedge', label: '적응형 메타(부호 포함, 유효 ~30회)', fn: makeHedge(0.15, 0.97) });
  composites.push({ id: 'hedgeFast', label: '적응형 메타(유효 ~10회)', fn: makeHedge(0.25, 0.9) });
  const makeFtl = (W: number) => (t: number) => {
    const k = t - tWarm;
    let bestId = expertIds[0];
    let best = -Infinity;
    let sign = 1;
    for (const id of expertIds) {
      let a = 0;
      let c = 0;
      for (let s = Math.max(0, k - W); s < k; s += 1) {
        a += aucStore[id][s] - 0.5;
        c += 1;
      }
      const v = c > 0 ? a / c : 0;
      if (Math.abs(v) > best) {
        best = Math.abs(v);
        bestId = id;
        sign = v >= 0 ? 1 : -1;
      }
    }
    const z = zStore[bestId][k];
    return vec((i) => sign * z[i]);
  };
  composites.push({ id: 'ftl30', label: '최근 30회 1위 규칙 추종(역방향 포함)', fn: makeFtl(30) });
  composites.push({ id: 'ftl13', label: '최근 13회 1위 규칙 추종(역방향 포함)', fn: makeFtl(13) });

  const compZ: Record<string, Float64Array[]> = {};
  for (const c of composites) {
    compZ[c.id] = [];
    aucStore[c.id] = [];
    store15[c.id] = [];
    store10[c.id] = [];
    for (let t = tStart; t < n; t += 1) {
      const sc = c.fn(t);
      const mt = metricsOf(sc, t);
      compZ[c.id].push(zscore(sc));
      aucStore[c.id].push(mt.auc);
      store15[c.id].push(mt.top15);
      store10[c.id].push(mt.top10);
    }
    scoreOf[c.id] = (t) => compZ[c.id][t - tStart];
    log(`composite ${c.id} done`);
  }

  // random-score null (empirical check of the standard errors)
  const nullMeans: Record<string, number[]> = { long: [], r200: [], r30: [] };
  for (let seed = 1; seed <= 200; seed += 1) {
    const r = rngOf(seed * 7919);
    const a: number[] = [];
    for (let t = tStart; t < n; t += 1) a.push(metricsOf(vec(() => r()), t).top15);
    const mean = (x: number[]) => x.reduce((p, q) => p + q, 0) / x.length;
    nullMeans.long.push(mean(a));
    nullMeans.r200.push(mean(a.slice(-200)));
    nullMeans.r30.push(mean(a.slice(-30)));
  }
  const q = (x: number[], p: number) => {
    const s = [...x].sort((a, b) => a - b);
    return Number(s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(3));
  };
  out.partB = {
    evaluatedRounds: n - tStart,
    nullTop15: {
      long: { p2_5: q(nullMeans.long, 0.025), p50: q(nullMeans.long, 0.5), p97_5: q(nullMeans.long, 0.975) },
      last200: { p2_5: q(nullMeans.r200, 0.025), p50: q(nullMeans.r200, 0.5), p97_5: q(nullMeans.r200, 0.975) },
      last30: { p2_5: q(nullMeans.r30, 0.025), p50: q(nullMeans.r30, 0.5), p97_5: q(nullMeans.r30, 0.975) },
    },
    methods: [] as any[],
  };
  const all = [...baseMethods.map((m) => ({ id: m.id, label: m.label, base: true })), ...composites.map((c) => ({ id: c.id, label: c.label, base: false }))];
  for (const m of all) {
    const a15 = m.base ? store15[m.id].slice(WARM) : store15[m.id];
    const a10 = m.base ? store10[m.id].slice(WARM) : store10[m.id];
    const aA = m.base ? aucStore[m.id].slice(WARM) : aucStore[m.id];
    const hist = [0, 0, 0, 0, 0, 0, 0];
    for (const v of a15) hist[v] += 1;
    out.partB.methods.push({
      id: m.id, label: m.label,
      long: summarize(a15, a10, aA, a15.length),
      last200: summarize(a15, a10, aA, 200),
      last30: summarize(a15, a10, aA, 30),
      top15Hist: hist,
    });
  }
  // stability: split the long window into halves, does the ranking of methods persist?
  const half = Math.floor((n - tStart) / 2);
  const firstHalf: number[] = [];
  const secondHalf: number[] = [];
  for (const m of baseMethods) {
    const aA = aucStore[m.id].slice(WARM);
    const mean = (x: number[]) => x.reduce((p, q2) => p + q2, 0) / x.length;
    firstHalf.push(mean(aA.slice(0, half)));
    secondHalf.push(mean(aA.slice(half)));
  }
  const corr = (x: number[], y: number[]) => {
    const mx = x.reduce((p, q2) => p + q2, 0) / x.length;
    const my = y.reduce((p, q2) => p + q2, 0) / y.length;
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (let i = 0; i < x.length; i += 1) {
      sxy += (x[i] - mx) * (y[i] - my);
      sxx += (x[i] - mx) ** 2;
      syy += (y[i] - my) ** 2;
    }
    return sxy / Math.sqrt(sxx * syy);
  };
  out.partB.halfSplitAucCorrelation = Number(corr(firstHalf, secondHalf).toFixed(3));
  log('part B done');
}

// ---------- Part C: ticket arrangement ----------
function decadeIdx(x: number): number {
  return x <= 10 ? 0 : x <= 20 ? 1 : x <= 30 ? 2 : x <= 40 ? 3 : 4;
}
const FILT = DEFAULT_COMBINATION_FILTER;
const diffSeen = new Uint8Array(46);
function violCount(T: number[]): number {
  // T sorted ascending
  let sum = 0;
  let odd = 0;
  let high = 0;
  let maxCons = 1;
  let cons = 1;
  const dec = [0, 0, 0, 0, 0];
  for (let i = 0; i < 6; i += 1) {
    const x = T[i];
    sum += x;
    odd += x & 1;
    if (x >= 23) high += 1;
    dec[decadeIdx(x)] += 1;
    if (i > 0) {
      if (x === T[i - 1] + 1) {
        cons += 1;
        if (cons > maxCons) maxCons = cons;
      } else cons = 1;
    }
  }
  let distinct = 0;
  for (let i = 0; i < 6; i += 1) for (let j = i + 1; j < 6; j += 1) {
    const d = T[j] - T[i];
    if (!diffSeen[d]) {
      diffSeen[d] = 1;
      distinct += 1;
    }
  }
  for (let i = 0; i < 6; i += 1) for (let j = i + 1; j < 6; j += 1) diffSeen[T[j] - T[i]] = 0;
  const ac = distinct - 5;
  let v = 0;
  if (sum < FILT.minSum || sum > FILT.maxSum) v += 1;
  if (odd < FILT.minOdd || odd > FILT.maxOdd) v += 1;
  if (high < FILT.minHigh || high > FILT.maxHigh) v += 1;
  if (maxCons > FILT.maxConsecutive) v += 1;
  if (Math.max(dec[0], dec[1], dec[2], dec[3], dec[4]) > FILT.maxSameDecade) v += 1;
  if (ac < FILT.minAC) v += 1;
  return v;
}

/** Greedy spread/coverage arrangement: each new ticket maximizes weighted not-yet-covered triples,
 *  with penalties for re-used pairs and numbers. w = per-number weights (mean ~1). */
const EXTRA_RESTARTS = Number(process.env.EXTRA_RESTARTS ?? 0); // 0 reproduces the 1..1253 reports; the app spec uses 4
function spreadTickets(w: Float64Array, poolIn: number[], N: number, rng: () => number, restarts = 2): number[][] {
  const ALPHA = 0.5;
  const BETA = 0.05;
  const cov = new Uint8Array(46 * 46 * 46);
  const pairCnt = new Uint16Array(46 * 46);
  const useCnt = new Uint16Array(46);
  const used = new Set<string>();
  const tickets: number[][] = [];
  const objOf = (T: number[]): number => {
    let s = 0;
    for (let a = 0; a < 6; a += 1) {
      const x = T[a];
      s -= BETA * useCnt[x] * w[x];
      for (let b = a + 1; b < 6; b += 1) {
        const y = T[b];
        const wxy = w[x] * w[y];
        s -= ALPHA * pairCnt[x * 46 + y] * wxy;
        for (let c = b + 1; c < 6; c += 1) {
          const z = T[c];
          if (!cov[x * 2116 + y * 46 + z]) s += wxy * w[z];
        }
      }
    }
    return s;
  };
  const pool = [...poolIn];
  for (let g = 0; g < N; g += 1) {
    let bestT: number[] | null = null;
    let bestV = Infinity;
    let bestO = -Infinity;
    // extra restarts (up to EXTRA_RESTARTS) only while the best candidate still violates a constraint
    for (let rs = 0; rs < restarts || (bestV > 0 && rs < restarts + EXTRA_RESTARTS); rs += 1) {
      // shuffle pool to avoid positional bias on ties
      for (let i = pool.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rng() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      // weighted random init favoring less-used numbers
      const cand = [...pool];
      const cur: number[] = [];
      while (cur.length < 6) {
        let tot = 0;
        const ws = cand.map((x) => {
          const v = w[x] / ((1 + useCnt[x]) * (1 + useCnt[x]));
          tot += v;
          return v;
        });
        let r = rng() * tot;
        let pick = cand.length - 1;
        for (let i = 0; i < cand.length; i += 1) {
          r -= ws[i];
          if (r <= 0) {
            pick = i;
            break;
          }
        }
        cur.push(cand[pick]);
        cand.splice(pick, 1);
      }
      cur.sort((a, b) => a - b);
      let curV = violCount(cur) + (used.has(cur.join(',')) ? 10 : 0);
      let curO = objOf(cur);
      for (let iter = 0; iter < 30; iter += 1) {
        let nT: number[] | null = null;
        let nV = curV;
        let nO = curO;
        const T2 = [0, 0, 0, 0, 0, 0];
        for (let pos = 0; pos < 6; pos += 1) {
          for (const x of pool) {
            if (cur.includes(x)) continue;
            // build sorted copy of cur with cur[pos] replaced by x
            let k = 0;
            let placed = false;
            for (let q = 0; q < 6; q += 1) {
              if (q === pos) continue;
              if (!placed && x < cur[q]) {
                T2[k] = x;
                k += 1;
                placed = true;
              }
              T2[k] = cur[q];
              k += 1;
            }
            if (!placed) T2[5] = x;
            const v = violCount(T2);
            if (v > nV) continue;
            const o = objOf(T2);
            if (v < nV || o > nO + 1e-12) {
              if (used.has(T2.join(','))) continue;
              nT = T2.slice();
              nV = v;
              nO = o;
            }
          }
        }
        if (!nT) break;
        cur.splice(0, 6, ...nT);
        curV = nV;
        curO = nO;
      }
      if (curV < bestV || (curV === bestV && curO > bestO)) {
        bestT = cur.slice();
        bestV = curV;
        bestO = curO;
      }
    }
    const T = bestT!;
    used.add(T.join(','));
    tickets.push(T);
    for (let a = 0; a < 6; a += 1) {
      useCnt[T[a]] += 1;
      for (let b = a + 1; b < 6; b += 1) {
        pairCnt[T[a] * 46 + T[b]] += 1;
        for (let c = b + 1; c < 6; c += 1) cov[T[a] * 2116 + T[b] * 46 + T[c]] = 1;
      }
    }
  }
  return tickets;
}

function randomTickets(N: number, rng: () => number): number[][] {
  const res: number[][] = [];
  const seen = new Set<string>();
  while (res.length < N) {
    const nums = Array.from({ length: 45 }, (_, k) => k + 1);
    for (let i = 0; i < 6; i += 1) {
      const j = i + Math.floor(rng() * (45 - i));
      [nums[i], nums[j]] = [nums[j], nums[i]];
    }
    const T = nums.slice(0, 6).sort((a, b) => a - b);
    if (violCount(T) > 0 || seen.has(T.join(','))) continue;
    seen.add(T.join(','));
    res.push(T);
  }
  return res;
}

function currentTickets(sc: Float64Array, N: number): number[][] {
  // rescale to the app's 5..98 score range, then use the project's real generator (plan path, 'top' mode)
  let mn = Infinity;
  let mx = -Infinity;
  for (let i = 1; i <= 45; i += 1) {
    if (sc[i] < mn) mn = sc[i];
    if (sc[i] > mx) mx = sc[i];
  }
  const compositeScores: Record<number, number> = {};
  for (let i = 1; i <= 45; i += 1) compositeScores[i] = mx - mn > 1e-12 ? 5 + ((sc[i] - mn) / (mx - mn)) * 93 : 50;
  const topNumbers = Array.from({ length: 45 }, (_, k) => k + 1).sort((a, b) => compositeScores[b] - compositeScores[a]);
  const slips: any[] = [];
  let rem = N;
  let idx = 1;
  while (rem > 0) {
    const c = Math.min(5, rem);
    slips.push({ id: `s${idx}`, rows: ['A', 'B', 'C', 'D', 'E'].slice(0, c), presetId: 'current' });
    idx += 1;
    rem -= c;
  }
  const ev: any = { compositeScores, breakdown: {}, results: {}, topNumbers };
  return generateTickets(ev, EMPTY_PERSONAL, FILT, { samplingMode: 'top', purchasePlan: { slips } }).map((t) => t.numbers);
}

function nullHitProb(tickets: number[][], M: number, rng: () => number): number {
  const mark = new Uint8Array(46);
  const nums = Array.from({ length: 45 }, (_, k) => k + 1);
  let hits = 0;
  for (let m = 0; m < M; m += 1) {
    for (let i = 0; i < 6; i += 1) {
      const j = i + Math.floor(rng() * (45 - i));
      [nums[i], nums[j]] = [nums[j], nums[i]];
      mark[nums[i]] = 1;
    }
    for (const T of tickets) {
      const c = mark[T[0]] + mark[T[1]] + mark[T[2]] + mark[T[3]] + mark[T[4]] + mark[T[5]];
      if (c >= 3) {
        hits += 1;
        break;
      }
    }
    for (let i = 0; i < 6; i += 1) mark[nums[i]] = 0;
  }
  return hits / M;
}

if (PARTS.includes('C')) {
  const arrRng = rngOf(424242);
  const nullScoreRng = rngOf(777);
  const sources: { id: string; fn: (t: number) => Float64Array }[] = [
    { id: 'null(무작위 점수)', fn: () => zscore(vec(() => nullScoreRng())) },
    { id: 'balanced', fn: (t) => scoreOf.balanced(t) },
    { id: 'hot13', fn: (t) => scoreOf.hot13(t) },
    { id: 'hedge', fn: (t) => scoreOf.hedge(t) },
  ];
  const topPool = (z: Float64Array, V: number) => orderDesc(z).slice(0, V);
  const tilt = (z: Float64Array, kappa: number) => {
    const w = new Float64Array(46);
    let m = 0;
    for (let i = 1; i <= 45; i += 1) {
      w[i] = Math.exp(kappa * z[i]);
      m += w[i];
    }
    m /= 45;
    for (let i = 1; i <= 45; i += 1) w[i] /= m;
    return w;
  };
  const ones = tilt(new Float64Array(46), 0);
  const arrangements: { id: string; fn: (z: Float64Array, N: number) => number[][] }[] = [
    { id: 'current(점수합 상위 조합)', fn: (z, N) => currentTickets(z, N) },
    { id: 'pool15 커버링', fn: (z, N) => spreadTickets(ones, topPool(z, 15), N, arrRng) },
    { id: 'pool18 커버링', fn: (z, N) => spreadTickets(ones, topPool(z, 18), N, arrRng) },
    { id: 'pool24 커버링', fn: (z, N) => spreadTickets(ones, topPool(z, 24), N, arrRng) },
    { id: 'pool45 분산(k=0)', fn: (z, N) => spreadTickets(ones, topPool(z, 45), N, arrRng) },
    { id: 'pool45 기울임(k=0.1)', fn: (z, N) => spreadTickets(tilt(z, 0.1), topPool(z, 45), N, arrRng) },
    { id: 'pool45 기울임(k=0.3)', fn: (z, N) => spreadTickets(tilt(z, 0.3), topPool(z, 45), N, arrRng) },
    { id: 'random 독립 무작위', fn: (_z, N) => randomTickets(N, arrRng) },
  ];
  const Ns = [5, 10, 30];
  const tArr = Math.max(tStart, n - R_ARR);
  const rows: any[] = [];
  for (const src of sources) {
    const zs: Float64Array[] = [];
    for (let t = tArr; t < n; t += 1) zs.push(src.fn(t));
    for (const N of Ns) {
      for (const arr of arrangements) {
        const acc = { rounds: 0, hitRounds: 0, wins: 0, wins4: 0, hitRounds30: 0, wins30: 0, nullP: 0, nullCnt: 0, dupOverlap: 0 };
        const mcRng = rngOf(99991);
        for (let t = tArr; t < n; t += 1) {
          const tk = arr.fn(zs[t - tArr], N);
          let any = 0;
          let w3 = 0;
          let w4 = 0;
          for (const T of tk) {
            let c = 0;
            for (const x of T) c += hit[t][x];
            if (c >= 3) {
              w3 += 1;
              any = 1;
            }
            if (c >= 4) w4 += 1;
          }
          acc.rounds += 1;
          acc.hitRounds += any;
          acc.wins += w3;
          acc.wins4 += w4;
          if (t >= n - 30) {
            acc.hitRounds30 += any;
            acc.wins30 += w3;
          }
          if (t >= n - 10) {
            acc.nullP += nullHitProb(tk, 4000, mcRng);
            acc.nullCnt += 1;
            const distinct = new Set<number>();
            for (const T of tk) for (const x of T) distinct.add(x);
            acc.dupOverlap += distinct.size;
          }
        }
        rows.push({
          source: src.id, N, arrangement: arr.id,
          rounds: acc.rounds,
          hitRoundPct: Number(((acc.hitRounds / acc.rounds) * 100).toFixed(1)),
          winsPerGamePct: Number(((acc.wins / (acc.rounds * N)) * 100).toFixed(2)),
          wins: acc.wins,
          wins4plus: acc.wins4,
          last30HitRounds: acc.hitRounds30,
          last30Wins: acc.wins30,
          nullHitRoundPct: Number(((acc.nullP / acc.nullCnt) * 100).toFixed(1)),
          distinctNumbersUsed: Number((acc.dupOverlap / acc.nullCnt).toFixed(1)),
        });
        log(`part C ${src.id} N=${N} ${arr.id} done`);
      }
    }
  }
  const pWin = 194130 / 8145060;
  out.partC = {
    rounds: n - tArr,
    reference: Ns.map((N) => ({
      N,
      independentRandomPct: Number(((1 - Math.pow(1 - pWin, N)) * 100).toFixed(1)),
      upperBoundPct: Number((Math.min(1, N * pWin) * 100).toFixed(1)),
    })),
    rows,
  };
  log('part C done');
}

// ---------- Part D: arrangement grid under random draws (pool size x tilt x games) ----------
// Answers "for N games, how much round-hit probability does a pool of V numbers / a tilt of kappa cost?"
// Scores are random (no predictive signal), so the result is purely structural.
if (PARTS.includes('D')) {
  const D_REPS = Number(process.env.D_REPS ?? 4);
  const D_MC = Number(process.env.D_MC ?? 10000);
  const dRng = rngOf(20261211);
  const dScoreRng = rngOf(555);
  const mcRngD = rngOf(31337);
  const tiltW = (z: Float64Array, kappa: number) => {
    const w = new Float64Array(46);
    let m = 0;
    for (let i = 1; i <= 45; i += 1) {
      w[i] = Math.exp(kappa * z[i]);
      m += w[i];
    }
    m /= 45;
    for (let i = 1; i <= 45; i += 1) w[i] /= m;
    return w;
  };
  const cfgs: { id: string; V: number; kappa: number; restarts: number }[] = [
    ...[15, 18, 21, 24, 28, 32, 36, 40, 45].map((V) => ({ id: `V${V}`, V, kappa: 0, restarts: 2 })),
    ...[0.05, 0.1, 0.2, 0.3].map((kappa) => ({ id: `V45 k${kappa}`, V: 45, kappa, restarts: 2 })),
    { id: 'V32 k0.1', V: 32, kappa: 0.1, restarts: 2 },
    { id: 'V45 r1', V: 45, kappa: 0, restarts: 1 },
    { id: 'V45 r4', V: 45, kappa: 0, restarts: 4 },
  ];
  const NsD = [5, 10, 15, 20, 25, 30, 40, 50, 75, 100];
  const pWin = 194130 / 8145060;
  const rowsD: any[] = [];
  for (const N of NsD) {
    const row: any = {
      N,
      independentPct: Number(((1 - Math.pow(1 - pWin, N)) * 100).toFixed(1)),
      upperBoundPct: Number((Math.min(1, N * pWin) * 100).toFixed(1)),
      cells: {} as Record<string, any>,
    };
    let rp = 0;
    for (let rep = 0; rep < D_REPS; rep += 1) rp += nullHitProb(randomTickets(N, dRng), D_MC, mcRngD);
    row.randomFilteredPct = Number(((rp / D_REPS) * 100).toFixed(1));
    for (const c of cfgs) {
      let p = 0;
      let distinct = 0;
      let viol = 0;
      let ms = 0;
      for (let rep = 0; rep < D_REPS; rep += 1) {
        const z = zscore(vec(() => dScoreRng()));
        const pool = orderDesc(z).slice(0, c.V);
        const t0 = Date.now();
        const tk = spreadTickets(tiltW(z, c.kappa), pool, N, dRng, c.restarts);
        ms += Date.now() - t0;
        p += nullHitProb(tk, D_MC, mcRngD);
        const ds = new Set<number>();
        for (const T of tk) {
          viol += violCount(T);
          for (const x of T) ds.add(x);
        }
        distinct += ds.size;
      }
      row.cells[c.id] = {
        hitPct: Number(((p / D_REPS) * 100).toFixed(1)),
        distinct: Number((distinct / D_REPS).toFixed(1)),
        filterViolations: viol,
        msPerSet: Math.round(ms / D_REPS),
      };
    }
    rowsD.push(row);
    log(`part D N=${N} done`);
  }
  out.partD = { reps: D_REPS, mcDraws: D_MC, configs: cfgs.map((c) => c.id), rows: rowsD };
}

out.meta.elapsedSec = Number(((Date.now() - T0) / 1000).toFixed(1));
fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 1));

// ---------- readable report ----------
const pad = (s: any, w: number) => String(s).padEnd(w);
const lines: string[] = [];
lines.push(`rounds ${out.meta.firstRound}..${out.meta.lastRound} (${n}), elapsed ${out.meta.elapsedSec}s`);
if (out.partA) lines.push(`A: ${JSON.stringify(out.partA)}`);
if (out.partB) {
  lines.push(`B: evaluated ${out.partB.evaluatedRounds} rounds; null top15 mean 95% band: ${JSON.stringify(out.partB.nullTop15)}`);
  lines.push(`B: half-split AUC rank correlation across base methods = ${out.partB.halfSplitAucCorrelation}`);
  lines.push(`${pad('method', 18)}${pad('top15(long)', 12)}${pad('z15', 7)}${pad('auc', 8)}${pad('zAuc', 7)}${pad('pool>=3%', 9)}| ${pad('top15(200)', 11)}${pad('z15', 7)}| ${pad('top15(30)', 10)}${pad('z15', 7)}${pad('pool>=3%', 9)}`);
  for (const m of out.partB.methods) {
    lines.push(`${pad(m.id, 18)}${pad(m.long.top15, 12)}${pad(m.long.z15, 7)}${pad(m.long.auc, 8)}${pad(m.long.zAuc, 7)}${pad(m.long.pool3plusPct, 9)}| ${pad(m.last200.top15, 11)}${pad(m.last200.z15, 7)}| ${pad(m.last30.top15, 10)}${pad(m.last30.z15, 7)}${pad(m.last30.pool3plusPct, 9)}`);
  }
}
if (out.partC) {
  lines.push(`C: rounds=${out.partC.rounds} reference=${JSON.stringify(out.partC.reference)}`);
  lines.push(`${pad('source', 20)}${pad('N', 4)}${pad('arrangement', 28)}${pad('hitRound%', 10)}${pad('null%', 8)}${pad('win/game%', 10)}${pad('wins', 6)}${pad('4+', 5)}${pad('L30 rounds', 11)}${pad('L30 wins', 9)}${pad('distinct#', 9)}`);
  for (const r of out.partC.rows) {
    lines.push(`${pad(r.source, 20)}${pad(r.N, 4)}${pad(r.arrangement, 28)}${pad(r.hitRoundPct, 10)}${pad(r.nullHitRoundPct, 8)}${pad(r.winsPerGamePct, 10)}${pad(r.wins, 6)}${pad(r.wins4plus, 5)}${pad(r.last30HitRounds, 11)}${pad(r.last30Wins, 9)}${pad(r.distinctNumbersUsed, 9)}`);
  }
}
if (out.partD) {
  const ids: string[] = out.partD.configs;
  lines.push(`D: round-hit probability (%) under random draws, reps=${out.partD.reps}, mc=${out.partD.mcDraws}`);
  lines.push(`${pad('N', 5)}${pad('indep', 7)}${pad('rndFilt', 8)}${pad('upper', 7)}${ids.map((id) => pad(id, 10)).join('')}`);
  for (const r of out.partD.rows) {
    lines.push(`${pad(r.N, 5)}${pad(r.independentPct, 7)}${pad(r.randomFilteredPct, 8)}${pad(r.upperBoundPct, 7)}${ids.map((id) => pad(r.cells[id].hitPct, 10)).join('')}`);
  }
  lines.push('D: ms per ticket set');
  for (const r of out.partD.rows) lines.push(`${pad(r.N, 5)}${pad('', 22)}${ids.map((id) => pad(r.cells[id].msPerSet, 10)).join('')}`);
  lines.push('D: distinct numbers used');
  for (const r of out.partD.rows) lines.push(`${pad(r.N, 5)}${pad('', 22)}${ids.map((id) => pad(r.cells[id].distinct, 10)).join('')}`);
  lines.push(`D: total filter violations = ${out.partD.rows.reduce((a: number, r: any) => a + ids.reduce((b, id) => b + r.cells[id].filterViolations, 0), 0)} (EXTRA_RESTARTS=${EXTRA_RESTARTS})`);
  for (const r of out.partD.rows) {
    const v = ids.filter((id) => r.cells[id].filterViolations > 0).map((id) => `${id}:${r.cells[id].filterViolations}`);
    if (v.length > 0) lines.push(`D: violations at N=${r.N} -> ${v.join(', ')}`);
  }
}
console.log(lines.join('\n'));
