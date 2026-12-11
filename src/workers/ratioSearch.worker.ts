/**
 * One slice of the parallel lotto ratio search (Phase 7 G6): scores and evaluates a contiguous
 * share of the training rounds, and on request runs the finishing stage. Driven by
 * ratioSearchParallel.ts; one request at a time per worker.
 */
import {
  finishLottoRatioSearchFromCollected,
  LottoRatioRoundSlice,
  type LottoRatioOptimizerOptions,
  type LottoRatioRawMetrics,
  type RatioOptimizerProgress,
} from '../analytics/ratioOptimizer';

export type RatioSearchWorkerRequest =
  | { type: 'init'; options: LottoRatioOptimizerOptions; from: number; to: number }
  | { type: 'evaluate'; vecs: number[][] }
  | {
      type: 'finish';
      collected: LottoRatioRawMetrics[];
      info: { evaluatedCount: number; abortedEarly: boolean };
      elapsedOffsetMs: number;
    }
  | { type: 'abort' };

export type RatioSearchWorkerResponse =
  | { type: 'count'; count: number }
  | { type: 'ready'; ok: boolean }
  | { type: 'metrics'; metrics: LottoRatioRawMetrics[] }
  | { type: 'progress'; progress: RatioOptimizerProgress }
  | { type: 'result'; result: unknown }
  | { type: 'error'; error: string };

const PROGRESS_INTERVAL_MS = 100;

let options: LottoRatioOptimizerOptions | null = null;
let slice: LottoRatioRoundSlice | null = null;
let aborted = false;
const shouldAbort = () => aborted;
const post = (msg: RatioSearchWorkerResponse) => self.postMessage(msg);

function throttledCount() {
  let last = 0;
  return (count: number, force = false) => {
    const now = performance.now();
    if (!force && now - last < PROGRESS_INTERVAL_MS) return;
    last = now;
    post({ type: 'count', count });
  };
}

self.onmessage = async (event: MessageEvent<RatioSearchWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;
  if (msg.type === 'abort') {
    aborted = true;
    return;
  }
  try {
    if (msg.type === 'init') {
      options = msg.options;
      slice = new LottoRatioRoundSlice(msg.options, msg.from, msg.to);
      const report = throttledCount();
      const ok = await slice.precompute((done) => report(done), shouldAbort);
      post({ type: 'ready', ok });
    } else if (msg.type === 'evaluate') {
      if (!slice) throw new Error('init first');
      const report = throttledCount();
      const metrics = await slice.evaluate(msg.vecs, (count) => report(count), shouldAbort);
      report(metrics.length, true);
      post({ type: 'metrics', metrics });
    } else if (msg.type === 'finish') {
      if (!options) throw new Error('init first');
      let lastAt = 0;
      const result = await finishLottoRatioSearchFromCollected(
        options,
        msg.collected,
        msg.info,
        (progress) => {
          const now = performance.now();
          if (now - lastAt < 45 && progress.percent < 100) return;
          lastAt = now;
          post({ type: 'progress', progress });
        },
        shouldAbort,
        msg.elapsedOffsetMs,
      );
      post({ type: 'result', result });
    }
  } catch (err) {
    post({ type: 'error', error: err instanceof Error ? err.message : '계산 워커 오류' });
  }
};
