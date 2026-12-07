import {
  optimizeLottoRatiosAsync,
  type LottoRatioOptimizerOptions,
  type RatioOptimizerProgress,
} from '../analytics/ratioOptimizer';
import {
  optimizeLottoStrategiesAsync,
  type LottoOptimizerOptions,
  type OptimizerProgress,
} from '../analytics/strategyOptimizer';
import {
  optimizeP720RatiosAsync,
  type P720RatioOptimizerOptions,
  type P720RatioOptimizerProgress,
} from '../p720/analytics/ratioOptimizer';
import {
  optimizeP720StrategiesAsync,
  type P720OptimizerOptions,
  type P720OptimizerProgress,
} from '../p720/analytics/strategyOptimizer';

export type OptimizerWorkerRequest =
  | { type: 'start'; task: 'lotto-strategy'; options: LottoOptimizerOptions }
  | { type: 'start'; task: 'p720-strategy'; options: P720OptimizerOptions }
  | { type: 'start'; task: 'lotto-ratio'; options: LottoRatioOptimizerOptions }
  | { type: 'start'; task: 'p720-ratio'; options: P720RatioOptimizerOptions }
  | { type: 'abort' };

type WorkerProgress =
  | OptimizerProgress
  | P720OptimizerProgress
  | RatioOptimizerProgress
  | P720RatioOptimizerProgress;

let aborted = false;

self.onmessage = async (event: MessageEvent<OptimizerWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'abort') {
    aborted = true;
    return;
  }

  aborted = false;
  let lastProgressSentAt = 0;
  let lastPhase: string | null = null;

  const onProgress = (progress: WorkerProgress) => {
    const now = performance.now();
    if (
      progress.phase === lastPhase &&
      now - lastProgressSentAt < 45 &&
      progress.percent < 100
    ) {
      return;
    }
    lastPhase = progress.phase;
    lastProgressSentAt = now;
    self.postMessage({ type: 'progress', progress });
  };

  const shouldAbort = () => aborted;

  try {
    let result: unknown;
    switch (msg.task) {
      case 'lotto-strategy':
        result = await optimizeLottoStrategiesAsync(msg.options, onProgress, shouldAbort);
        break;
      case 'p720-strategy':
        result = await optimizeP720StrategiesAsync(msg.options, onProgress, shouldAbort);
        break;
      case 'lotto-ratio':
        result = await optimizeLottoRatiosAsync(msg.options, onProgress, shouldAbort);
        break;
      case 'p720-ratio':
        result = await optimizeP720RatiosAsync(msg.options, onProgress, shouldAbort);
        break;
    }
    self.postMessage({ type: 'done', result });
  } catch (err) {
    self.postMessage({
      type: 'error',
      error: err instanceof Error ? err.message : '최적화 워커 실행 중 오류가 발생했습니다.',
    });
  }
};
