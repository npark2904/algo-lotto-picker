/* Phase 9B B1: can the "popularity" of a winning combination be learned from past rounds?
 * Spec: doc/specs/PHASE9B_TIME_DECAY_AND_CROWD_AVOID.md 4절 B1. The criteria below were fixed
 * before this run (confirmation re-run: a Fable review ran an exploratory version once).
 *
 * data:  scripts/research/data/lotto_api_all.json (full public API response, not committed)
 * usage: node scripts/research/lotto_crowd_study.mjs [out.json] > report.md
 *
 * Stage 1 (train rounds 101..791): response y = log(N4 / E4), N4 = 4th-prize winners, E4 = expected
 *   count under uniform picks. Ridge on 45 per-number indicators + 4 combination features. The ridge
 *   strength comes from 5-fold contiguous time-block CV inside the training range, then is fixed.
 * Stage 2 (confirm rounds 792..1253), run once:
 *   (a) Poisson model W ~ E·exp(a + b·score) (a, b fitted on train with out-of-fold scores) lowers the
 *       deviance of W versus the constant model on the confirm range; one-sided permutation p < 0.01
 *       (score shuffled across confirm rounds, 9,999 draws).
 *   (b) confirm rounds in the lowest 20% of the score have sum(W)/sum(E) at least 10% below the top 20%.
 *   (c) out-of-sample R^2 of N3 (log N3/E3 ~ score, fitted on train) on the confirm range >= 0.05.
 * The study passes only if (a), (b) and (c) all hold.
 */
import fs from 'node:fs';

const OUT = process.argv[2];
const TRAIN = [101, 791];
const CONFIRM = [792, 1253];
const PERM = 9999;
const LAMBDAS = [1, 3, 10, 30, 100, 300, 1000];
const TOTAL = 8145060;
const P3 = 228 / TOTAL; // exactly 5 matches, bonus not matching
const P4 = 11115 / TOTAL; // exactly 4 matches

const raw = JSON.parse(fs.readFileSync('scripts/research/data/lotto_api_all.json', 'utf8'));
const list = raw.data?.list ?? raw.list ?? raw;
const rows = list
  .map((x) => ({
    round: x.ltEpsd,
    nums: [x.tm1WnNo, x.tm2WnNo, x.tm3WnNo, x.tm4WnNo, x.tm5WnNo, x.tm6WnNo].sort((a, b) => a - b),
    W: x.rnk1WnNope,
    N3: x.rnk3WnNope,
    N4: x.rnk4WnNope,
    E: x.wholEpsdSumNtslAmt / 1000 / TOTAL, // games sold / combinations = expected 1st-prize winners
    games: x.wholEpsdSumNtslAmt / 1000,
  }))
  .sort((a, b) => a.round - b.round);
const inRange = (r, [a, b]) => r.round >= a && r.round <= b;
const train = rows.filter((r) => inRange(r, TRAIN));
const conf = rows.filter((r) => inRange(r, CONFIRM));

// ---------- features ----------
function combFeatures(nums) {
  let sameLast = 0;
  for (let i = 0; i < 6; i += 1) for (let j = i + 1; j < 6; j += 1) if (nums[i] % 10 === nums[j] % 10) sameLast += 1;
  let consec = 0;
  for (let i = 0; i < 5; i += 1) if (nums[i + 1] - nums[i] === 1) consec += 1;
  const rowCnt = new Array(7).fill(0); // 7 numbers per row of the slip
  for (const x of nums) rowCnt[Math.floor((x - 1) / 7)] += 1;
  return [sameLast, consec, nums.reduce((a, b) => a + b, 0), Math.max(...rowCnt)];
}
const rawX = (r) => {
  const v = new Array(45 + 4).fill(0);
  for (const x of r.nums) v[x - 1] = 1;
  const f = combFeatures(r.nums);
  for (let k = 0; k < 4; k += 1) v[45 + k] = f[k];
  return v;
};

// ---------- linear algebra ----------
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c += 1) {
    let p = c;
    for (let r = c + 1; r < n; r += 1) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c];
    for (let k = c; k <= n; k += 1) M[c][k] /= d;
    for (let r = 0; r < n; r += 1) {
      if (r === c) continue;
      const f = M[r][c];
      if (f !== 0) for (let k = c; k <= n; k += 1) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row) => row[n]);
}
const mean = (a) => a.reduce((p, q) => p + q, 0) / a.length;

/** Ridge fitted on `fitRows`; returns a scoring function (centered, no intercept). Features standardized on the fit rows. */
function fitRidge(fitRows, yOf, lambda) {
  const X = fitRows.map(rawX);
  const d = X[0].length;
  const mu = new Array(d).fill(0);
  const sd = new Array(d).fill(1);
  for (let j = 0; j < d; j += 1) {
    const col = X.map((v) => v[j]);
    mu[j] = mean(col);
    if (j >= 45) sd[j] = Math.sqrt(mean(col.map((x) => (x - mu[j]) ** 2))) || 1;
  }
  const Z = X.map((v) => v.map((x, j) => (x - mu[j]) / sd[j]));
  const y = fitRows.map(yOf);
  const ym = mean(y);
  const yc = y.map((v) => v - ym);
  const A = Array.from({ length: d }, () => new Array(d).fill(0));
  const b = new Array(d).fill(0);
  for (let i = 0; i < Z.length; i += 1) {
    for (let j = 0; j < d; j += 1) {
      b[j] += Z[i][j] * yc[i];
      for (let k = 0; k < d; k += 1) A[j][k] += Z[i][j] * Z[i][k];
    }
  }
  for (let j = 0; j < d; j += 1) A[j][j] += lambda;
  const beta = solve(A, b);
  const score = (r) => {
    const v = rawX(r);
    let s = 0;
    for (let j = 0; j < d; j += 1) s += beta[j] * ((v[j] - mu[j]) / sd[j]);
    return s;
  };
  return { score, beta, mu, sd };
}

const y4 = (r) => Math.log((r.N4 + 0.5) / (r.games * P4));
const y3 = (r) => Math.log((r.N3 + 0.5) / (r.games * P3));

// ---------- stage 1: choose lambda by 5-fold contiguous time-block CV ----------
const K = 5;
const folds = Array.from({ length: K }, (_, k) => {
  const a = Math.floor((k * train.length) / K);
  const b = Math.floor(((k + 1) * train.length) / K);
  return [a, b];
});
function oofScores(lambda) {
  const out = new Array(train.length);
  for (const [a, b] of folds) {
    const fit = fitRidge([...train.slice(0, a), ...train.slice(b)], y4, lambda);
    for (let i = a; i < b; i += 1) out[i] = fit.score(train[i]);
  }
  return out;
}
let best = null;
const cvTable = [];
for (const lam of LAMBDAS) {
  const oof = oofScores(lam);
  const ym = mean(train.map(y4));
  // MSE of centered prediction (oof score + train mean) against y4
  const mse = mean(train.map((r, i) => (y4(r) - ym - oof[i]) ** 2));
  cvTable.push({ lambda: lam, mse });
  if (!best || mse < best.mse) best = { lambda: lam, mse, oof };
}
const final = fitRidge(train, y4, best.lambda);

// ---------- Poisson regression  W ~ E exp(a + b s)  (Newton / IRLS) ----------
function poissonFit(rowsIn, scores) {
  let a = Math.log(rowsIn.reduce((p, r) => p + r.W, 0) / rowsIn.reduce((p, r) => p + r.E, 0));
  let b = 0;
  for (let it = 0; it < 50; it += 1) {
    let g0 = 0, g1 = 0, h00 = 0, h01 = 0, h11 = 0;
    rowsIn.forEach((r, i) => {
      const mu = r.E * Math.exp(a + b * scores[i]);
      const e = r.W - mu;
      g0 += e; g1 += e * scores[i];
      h00 += mu; h01 += mu * scores[i]; h11 += mu * scores[i] * scores[i];
    });
    const det = h00 * h11 - h01 * h01;
    if (Math.abs(det) < 1e-12) break;
    const da = (h11 * g0 - h01 * g1) / det;
    const db = (-h01 * g0 + h00 * g1) / det;
    a += da; b += db;
    if (Math.abs(da) + Math.abs(db) < 1e-10) break;
  }
  return { a, b };
}
const devPoisson = (y, mu) => 2 * (y > 0 ? y * Math.log(y / mu) : 0) - 2 * (y - mu);
const sTrainOof = best.oof;
const pf = poissonFit(train, sTrainOof);
const aConst = Math.log(train.reduce((p, r) => p + r.W, 0) / train.reduce((p, r) => p + r.E, 0));

const sConf = conf.map((r) => final.score(r));
function devianceGain(scores) {
  let dConst = 0, dModel = 0;
  conf.forEach((r, i) => {
    dConst += devPoisson(r.W, r.E * Math.exp(aConst));
    dModel += devPoisson(r.W, r.E * Math.exp(pf.a + pf.b * scores[i]));
  });
  return { dConst, dModel, gain: dConst - dModel };
}
const obs = devianceGain(sConf);

// permutation test (seeded)
let seed = 20261212;
const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
let ge = 0;
const sh = [...sConf];
for (let p = 0; p < PERM; p += 1) {
  for (let i = sh.length - 1; i > 0; i -= 1) { const j = Math.floor(rnd() * (i + 1)); [sh[i], sh[j]] = [sh[j], sh[i]]; }
  if (devianceGain(sh).gain >= obs.gain) ge += 1;
}
const pPerm = (ge + 1) / (PERM + 1);

// (b) quintiles on confirm
const order = conf.map((r, i) => i).sort((i, j) => sConf[i] - sConf[j]);
const q = Math.floor(conf.length * 0.2);
const sumRatio = (idx) => idx.reduce((p, i) => p + conf[i].W, 0) / idx.reduce((p, i) => p + conf[i].E, 0);
const lowRatio = sumRatio(order.slice(0, q));
const highRatio = sumRatio(order.slice(-q));

// (c) out-of-sample R^2 for N3
const s3Train = sTrainOof;
const mS = mean(s3Train);
const z3 = train.map(y3);
const mZ = mean(z3);
let sxy = 0, sxx = 0;
train.forEach((r, i) => { sxy += (s3Train[i] - mS) * (z3[i] - mZ); sxx += (s3Train[i] - mS) ** 2; });
const c1 = sxy / sxx, c0 = mZ - c1 * mS;
let sse = 0, sst = 0;
conf.forEach((r, i) => { const z = y3(r); sse += (z - (c0 + c1 * sConf[i])) ** 2; sst += (z - mZ) ** 2; });
const r2 = 1 - sse / sst;

const passA = obs.gain > 0 && pPerm < 0.01;
const passB = lowRatio <= 0.9 * highRatio;
const passC = r2 >= 0.05;
const pass = passA && passB && passC;

const f = (x, d = 4) => Number(x).toFixed(d);
console.log('# Phase 9B B1 — 군중도 모델 연구 보고서\n');
console.log(`학습 ${TRAIN[0]}~${TRAIN[1]}회(${train.length}회), 확인 ${CONFIRM[0]}~${CONFIRM[1]}회(${conf.length}회). 확인 구간은 한 번만 실행했다.\n`);
console.log('## 1단계: 릿지 강도(5겹 시간 블록 교차 검증)\n');
console.log('| λ | 표본 밖 MSE |\n|---|---|');
for (const c of cvTable) console.log(`| ${c.lambda} | ${f(c.mse, 6)} |`);
console.log(`\n선택: λ = ${best.lambda}\n`);
console.log('## 2단계: 확인 구간 결과\n');
console.log(`- 푸아송 기울기 b = ${f(pf.b)} (학습 구간, 표본 밖 점수 기준), 절편 a = ${f(pf.a)}`);
console.log(`- (a) W 편차: 상수 모형 ${f(obs.dConst, 2)}, 점수 모형 ${f(obs.dModel, 2)}, 개선 ${f(obs.gain, 2)} (${f((100 * obs.gain) / obs.dConst, 2)}%), 순열 p = ${f(pPerm, 4)} (${PERM}회) → ${passA ? '통과' : '실패'}`);
console.log(`- (b) 점수 하위 20% ΣW/ΣE = ${f(lowRatio)}, 상위 20% = ${f(highRatio)}, 비율 ${f(lowRatio / highRatio)} (기준 ≤ 0.90) → ${passB ? '통과' : '실패'}`);
console.log(`- (c) N3 표본 밖 R² = ${f(r2)} (기준 ≥ 0.05) → ${passC ? '통과' : '실패'}`);
console.log(`\n**판정: ${pass ? '통과 — B2로 진행' : '실패 — B2를 하지 않고 사용자에게 보고한다'}**`);

if (OUT) {
  fs.writeFileSync(
    OUT,
    JSON.stringify({
      pass, lambda: best.lambda, trainRange: TRAIN, confirmRange: CONFIRM,
      numberEffects: final.beta.slice(0, 45).map((v) => v / 1),
      featureEffects: final.beta.slice(45), featureMu: final.mu.slice(45), featureSd: final.sd.slice(45),
      numberMu: final.mu.slice(0, 45), slope: pf.b, intercept: pf.a, aConst,
    }, null, 1),
  );
}
