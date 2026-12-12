/**
 * One slice of the parallel 연금복권 ratio search (Phase 9 I4): precomputes every training round,
 * evaluates its share of the candidate list, and on request runs the finishing stage. Driven by
 * p720RatioSearchParallel.ts; one request at a time per worker.
 */
import {
  P720RatioSlice,
  type P720RatioOptimizerOptions,
  type P720RatioOptimizerProgress,
  type P720RatioRawMetrics,
} from '../p720/analytics/ratioOptimizer';

export type P720RatioSearchWorkerRequest =
  | { type: 'init'; options: P720RatioOptimizerOptions }
  | { type: 'evaluate'; vecs: number[][] }
  | {
      type: 'finish';
      collected: P720RatioRawMetrics[];
      info: { evaluatedCount: number; abortedEarly: boolean };
      elapsedOffsetMs: number;
    }
  | { type: 'abort' };

export type P720RatioSearchWorkerResponse =
  | { type: 'count'; count: number }
  | { type: 'ready'; ok: boolean }
  | { type: 'metrics'; metrics: P720RatioRawMetrics[] }
  | { type: 'progress'; progress: P720RatioOptimizerProgress }
  | { type: 'result'; result: unknown }
  | { type: 'error'; error: string };

const PROGRESS_INTERVAL_MS = 100;

let slice: P720RatioSlice | null = null;
let aborted = false;
const shouldAbort = () => aborted;
const post = (msg: P720RatioSearchWorkerResponse) => self.postMessage(msg);

function throttledCount() {
  let last = 0;
  return (count: number, force = false) => {
    const now = performance.now();
    if (!force && now - last < PROGRESS_INTERVAL_MS) return;
    last = now;
    post({ type: 'count', count });
  };
}

self.onmessage = async (event: MessageEvent<P720RatioSearchWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;
  if (msg.type === 'abort') {
    aborted = true;
    return;
  }
  try {
    if (msg.type === 'init') {
      slice = new P720RatioSlice(msg.options);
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
      if (!slice) throw new Error('init first');
      let lastAt = 0;
      const result = await slice.finish(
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
