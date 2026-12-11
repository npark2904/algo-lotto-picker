/* Benchmark: Phase 7 G6 parallel "자동 전략 찾기" vs the single thread, on the real history.
 * The parallel run uses the same coordinator as the app (optimizeLottoRatiosSliced) with Node
 * worker_threads standing in for Web Workers, and checks that both results are equal.
 * bundle: node_modules/.bin/esbuild scripts/research/ratio_search_parallel_bench.ts --bundle --platform=node --format=esm --outfile=<tmp>/pbench.mjs
 * usage:  node <tmp>/pbench.mjs data/lotto_draws.json
 * env: K (5), GAMES (30), TRAIN (50), VALID (30), WORKERS (4), SINGLE (1 = also run single thread)
 * Node numbers show the speed-up; in-browser timings are confirmed separately.
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import {
  finishLottoRatioSearchFromCollected,
  LottoRatioRoundSlice,
  optimizeLottoRatiosAsync,
  optimizeLottoRatiosSliced,
  type LottoRatioOptimizerOptions,
  type LottoRatioOptimizerOutput,
  type LottoRatioRawMetrics,
  type LottoRatioSliceRunner,
} from '../../src/analytics/ratioOptimizer';
import { DEFAULT_PARAMS } from '../../src/utils/defaults';
import { DEFAULT_COMBINATION_FILTER } from '../../src/utils/combinatorics';
import { normalizePurchasePlan, recommendedPoolSize } from '../../src/utils/purchasePlan';
import type { LottoDraw, PredictorId } from '../../src/types/lotto';

type Req =
  | { type: 'init'; from: number; to: number }
  | { type: 'evaluate'; vecs: number[][] }
  | { type: 'finish'; collected: LottoRatioRawMetrics[]; info: { evaluatedCount: number; abortedEarly: boolean }; offset: number };

function buildOptions(dataPath: string): LottoRatioOptimizerOptions {
  const K = Number(process.env.K ?? 5);
  const GAMES = Number(process.env.GAMES ?? 30);
  const TRAIN = Number(process.env.TRAIN ?? 50);
  const VALID = Number(process.env.VALID ?? 30);
  const payload = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  const allDraws: LottoDraw[] = [...payload.draws].sort((a: LottoDraw, b: LottoDraw) => a.round - b.round);
  const cutoff = allDraws[allDraws.length - 1].round - VALID;
  const ids: PredictorId[] = (
    ['meanReversion', 'gapHazard', 'emaMomentum', 'markovSynergy', 'hurstSpectral', 'windowRule', 'analogSegment'] as PredictorId[]
  ).slice(0, K);
  const slips = Array.from({ length: Math.ceil(GAMES / 5) }, (_, i) => ({
    id: `slip-${i + 1}`,
    rows: (['A', 'B', 'C', 'D', 'E'] as const).slice(0, Math.min(5, GAMES - i * 5)),
  }));
  const plan = normalizePurchasePlan({ slips, arrangement: { mode: 'spread', poolSize: recommendedPoolSize(GAMES) } });
  return {
    allDraws: allDraws.filter((d) => d.round <= cutoff),
    testRoundCount: TRAIN,
    gamesPerRound: GAMES,
    includeBonus: false,
    periodPreset: '1y',
    params: DEFAULT_PARAMS,
    filter: DEFAULT_COMBINATION_FILTER,
    selectedPredictorIds: ids,
    purchasePlan: plan,
    skipTimeGuard: true,
    preferSimpleRatios: true,
  };
}

if (!isMainThread) {
  const opts = buildOptions(workerData.dataPath);
  let slice: LottoRatioRoundSlice | null = null;
  parentPort!.on('message', async (msg: Req) => {
    if (msg.type === 'init') {
      slice = new LottoRatioRoundSlice(opts, msg.from, msg.to);
      parentPort!.postMessage({ type: 'ready', ok: await slice.precompute() });
    } else if (msg.type === 'evaluate') {
      parentPort!.postMessage({ type: 'metrics', metrics: await slice!.evaluate(msg.vecs) });
    } else {
      const result = await finishLottoRatioSearchFromCollected(opts, msg.collected, msg.info, undefined, undefined, msg.offset);
      parentPort!.postMessage({ type: 'result', result });
    }
  });
} else {
  const dataPath = process.argv[2];
  const WORKERS = Number(process.env.WORKERS ?? 4);
  const opts = buildOptions(dataPath);
  const self = fileURLToPath(import.meta.url);
  const workers = Array.from({ length: WORKERS }, () => new Worker(self, { workerData: { dataPath } }));
  const ask = <T>(w: Worker, msg: Req): Promise<T> =>
    new Promise((resolve) => {
      w.once('message', (m) => resolve(m as T));
      w.postMessage(msg);
    });
  const phase: Record<string, number> = {};
  let t = performance.now();
  const mark = (name: string) => {
    const now = performance.now();
    phase[name] = (phase[name] ?? 0) + (now - t);
    t = now;
  };
  const runner: LottoRatioSliceRunner = {
    sliceCount: WORKERS,
    init: async (s, from, to) => (await ask<{ ok: boolean }>(workers[s], { type: 'init', from, to })).ok,
    evaluate: async (s, vecs) => (await ask<{ metrics: LottoRatioRawMetrics[] }>(workers[s], { type: 'evaluate', vecs })).metrics,
    finish: async (collected, info, _p, offset) => {
      mark('precompute+search');
      const r = (await ask<{ result: LottoRatioOptimizerOutput }>(workers[0], { type: 'finish', collected, info, offset })).result;
      mark('finish');
      return r;
    },
  };
  const t0 = performance.now();
  t = t0;
  const parallel = await optimizeLottoRatiosSliced(opts, runner);
  const parallelMs = performance.now() - t0;
  await Promise.all(workers.map((w) => w.terminate()));
  const sec = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
  console.log(`K=${process.env.K ?? 5} games=${process.env.GAMES ?? 30} train=${opts.testRoundCount} pool=${opts.purchasePlan?.arrangement?.poolSize} workers=${WORKERS}`);
  console.log(`parallel total ${sec(parallelMs)} (precompute+search ${sec(phase['precompute+search'])}, finish ${sec(phase.finish)})`);
  if ((process.env.SINGLE ?? '1') === '1') {
    const s0 = performance.now();
    const single = await optimizeLottoRatiosAsync(opts);
    console.log(`single total ${sec(performance.now() - s0)}`);
    const strip = (o: LottoRatioOptimizerOutput) => {
      if (o.status !== 'completed') return o;
      const { elapsedMs: _e, ...rest } = o;
      return rest;
    };
    console.log(`same result: ${JSON.stringify(strip(single)) === JSON.stringify(strip(parallel))}`);
  }
  if (parallel.status === 'completed') {
    console.log(`evaluated ${parallel.evaluatedCount}, top: ${parallel.topResults[0]?.summaryParts.map((p) => `${p.id} ${p.weight}`).join(' · ')} → ${parallel.topResults[0]?.backtestResult.hitRounds}/${opts.testRoundCount}`);
  }
}
