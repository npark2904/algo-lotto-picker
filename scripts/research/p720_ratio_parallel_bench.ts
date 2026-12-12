/* Phase 9 I4: 연금복권 자동 비율 찾기를 Node worker_threads N개로 나눠 돌린 시간.
 * bundle: esbuild scripts/research/p720_ratio_parallel_bench.ts --bundle --platform=node --format=esm --outfile=<tmp>/par_bench.mjs
 *         esbuild scripts/research/p720_ratio_parallel_worker.ts --bundle --platform=node --format=esm --outfile=<tmp>/par_worker.mjs
 * usage:  WORKER_JS=<tmp>/par_worker.mjs node <tmp>/par_bench.mjs data/p720_draws.json
 * env: K(5) ROUNDS(40) COMBOS(10) WORKERS(4) SINGLE(1: 단일 스레드도 돌려 비교)
 */
import fs from 'node:fs';
import { Worker } from 'node:worker_threads';
import {
  optimizeP720RatiosAsync,
  optimizeP720RatiosSliced,
  type P720RatioOptimizerOptions,
  type P720RatioOptimizerOutput,
  type P720RatioRawMetrics,
  type P720RatioSliceRunner,
} from '../../src/p720/analytics/ratioOptimizer';
import type { PensionAlgorithmParams, PensionDraw, PredictorId } from '../../src/p720/types/p720';
import { DEFAULT_PENSION_FILTER } from '../../src/p720/utils/pensionRules';

const file = process.argv[2] ?? 'data/p720_draws.json';
const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { draws: PensionDraw[] };
const draws = [...raw.draws].sort((a, b) => a.round - b.round);
const PARAMS: PensionAlgorithmParams = { tolerancePct: 2.5, convergenceWindowOverride: null, emaHalfLife: 12, markovBlend: 0.7 };
const IDS: PredictorId[] = ['meanReversion', 'gapHazard', 'emaMomentum', 'markovSynergy', 'metaAdaptive'];
const K = Number(process.env.K ?? 5);
const ROUNDS = Number(process.env.ROUNDS ?? 40);
const COMBOS = Number(process.env.COMBOS ?? 10);
const WORKERS = Number(process.env.WORKERS ?? 4);
const workerJs = process.env.WORKER_JS!;

const opts: P720RatioOptimizerOptions = {
  allDraws: draws,
  testRoundCount: ROUNDS,
  combosPerRound: COMBOS,
  unitMode: 'allGroupsSet',
  includeBonus: false,
  periodPreset: '1y',
  params: PARAMS,
  filter: DEFAULT_PENSION_FILTER,
  selectedPredictorIds: IDS.slice(0, K),
  skipTimeGuard: true,
  preferSimpleRatios: true,
};

function summary(out: P720RatioOptimizerOutput) {
  if (out.status !== 'completed') return out.status;
  return JSON.stringify({
    mode: out.mode,
    evaluated: out.evaluatedCount,
    top: out.topResults.map((r) => [r.weights, r.hitRounds, r.backtestResult.rankCounts]),
  });
}

let singleSummary: string | null = null;
if ((process.env.SINGLE ?? '1') === '1') {
  const t0 = Date.now();
  const single = await optimizeP720RatiosAsync(opts);
  console.log(`single thread: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  singleSummary = summary(single);
}

const workers = Array.from({ length: WORKERS }, () => new Worker(workerJs));
const request = <T,>(i: number, msg: unknown, want: string): Promise<T> =>
  new Promise((resolve, reject) => {
    const w = workers[i];
    const onMsg = (m: any) => {
      if (m.type === 'error') {
        w.off('message', onMsg);
        reject(new Error(m.error));
      } else if (m.type === want) {
        w.off('message', onMsg);
        resolve(m as T);
      }
    };
    w.on('message', onMsg);
    w.postMessage(msg);
  });
const runner: P720RatioSliceRunner = {
  sliceCount: WORKERS,
  init: async (i) => (await request<{ ok: boolean }>(i, { type: 'init', options: opts }, 'ready')).ok,
  evaluate: async (i, vecs) => (await request<{ metrics: P720RatioRawMetrics[] }>(i, { type: 'evaluate', vecs }, 'metrics')).metrics,
  finish: async (collected, info, _onProgress, elapsedOffsetMs) =>
    (await request<{ result: P720RatioOptimizerOutput }>(0, { type: 'finish', collected, info, elapsedOffsetMs }, 'result')).result,
};
const t1 = Date.now();
const par = await optimizeP720RatiosSliced(opts, runner);
const sec = (Date.now() - t1) / 1000;
console.log(`${WORKERS} workers: ${sec.toFixed(1)} s`);
if (singleSummary !== null) console.log(`same result as single thread: ${singleSummary === summary(par)}`);
workers.forEach((w) => w.terminate());
