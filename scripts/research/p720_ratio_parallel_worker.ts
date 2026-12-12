/* Phase 9 I4 bench worker (Node worker_threads): the same slice protocol as the browser worker. */
import { parentPort } from 'node:worker_threads';
import { P720RatioSlice, type P720RatioOptimizerOptions } from '../../src/p720/analytics/ratioOptimizer';

let slice: P720RatioSlice | null = null;
parentPort!.on('message', async (msg: any) => {
  try {
    if (msg.type === 'init') {
      slice = new P720RatioSlice(msg.options as P720RatioOptimizerOptions);
      const ok = await slice.precompute(() => {});
      parentPort!.postMessage({ type: 'ready', ok });
    } else if (msg.type === 'evaluate') {
      const metrics = await slice!.evaluate(msg.vecs, () => {});
      parentPort!.postMessage({ type: 'metrics', metrics });
    } else if (msg.type === 'finish') {
      const result = await slice!.finish(msg.collected, msg.info, () => {}, undefined, msg.elapsedOffsetMs);
      parentPort!.postMessage({ type: 'result', result });
    }
  } catch (e) {
    parentPort!.postMessage({ type: 'error', error: String(e) });
  }
});
