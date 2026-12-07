import {
  optimizeLottoRatiosAsync,
  type LottoRatioOptimizerOptions,
  type LottoRatioOptimizerOutput,
  type RatioOptimizerProgress,
} from '../analytics/ratioOptimizer';
import {
  optimizeLottoStrategiesAsync,
  type LottoOptimizerOptions,
  type LottoOptimizerOutput,
  type OptimizerProgress,
} from '../analytics/strategyOptimizer';
import {
  optimizeP720RatiosAsync,
  type P720RatioOptimizerOptions,
  type P720RatioOptimizerOutput,
  type P720RatioOptimizerProgress,
} from '../p720/analytics/ratioOptimizer';
import {
  optimizeP720StrategiesAsync,
  type P720OptimizerOptions,
  type P720OptimizerOutput,
  type P720OptimizerProgress,
} from '../p720/analytics/strategyOptimizer';

type TaskResultMap = {
  'lotto-strategy': {
    options: LottoOptimizerOptions;
    progress: OptimizerProgress;
    output: LottoOptimizerOutput;
  };
  'p720-strategy': {
    options: P720OptimizerOptions;
    progress: P720OptimizerProgress;
    output: P720OptimizerOutput;
  };
  'lotto-ratio': {
    options: LottoRatioOptimizerOptions;
    progress: RatioOptimizerProgress;
    output: LottoRatioOptimizerOutput;
  };
  'p720-ratio': {
    options: P720RatioOptimizerOptions;
    progress: P720RatioOptimizerProgress;
    output: P720RatioOptimizerOutput;
  };
};

type TaskName = keyof TaskResultMap;

function runInWorkerOrFallback<T extends TaskName>(
  task: T,
  options: TaskResultMap[T]['options'],
  onProgress: ((p: TaskResultMap[T]['progress']) => void) | undefined,
  shouldAbort: (() => boolean) | undefined,
  fallbackFn: () => Promise<TaskResultMap[T]['output']>,
): Promise<TaskResultMap[T]['output']> {
  if (typeof Worker === 'undefined') {
    return fallbackFn();
  }

  return new Promise<TaskResultMap[T]['output']>((resolve, reject) => {
    let settled = false;
    let abortSent = false;
    let worker: Worker;

    try {
      worker = new Worker(new URL('./optimizer.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      fallbackFn().then(resolve, reject);
      return;
    }

    const cleanup = () => {
      globalThis.clearInterval(abortPollTimer);
      worker.terminate();
    };

    const abortPollTimer = globalThis.setInterval(() => {
      if (!settled && !abortSent && shouldAbort?.()) {
        abortSent = true;
        worker.postMessage({ type: 'abort' });
        globalThis.setTimeout(() => {
          if (!settled) {
            settled = true;
            cleanup();
            resolve({ status: 'aborted' } as TaskResultMap[T]['output']);
          }
        }, 15_000);
      }
    }, 80);

    worker.onmessage = (
      event: MessageEvent<
        | { type: 'progress'; progress: TaskResultMap[T]['progress'] }
        | { type: 'done'; result: TaskResultMap[T]['output'] }
        | { type: 'error'; error: string }
      >,
    ) => {
      const msg = event.data;
      if (!msg || settled) return;
      if (msg.type === 'progress') {
        onProgress?.(msg.progress);
      } else if (msg.type === 'done') {
        settled = true;
        cleanup();
        resolve(msg.result);
      } else if (msg.type === 'error') {
        settled = true;
        cleanup();
        reject(new Error(msg.error || '최적화 실행 오류'));
      }
    };

    worker.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      fallbackFn().then(resolve, reject);
    };

    worker.postMessage({ type: 'start', task, options });
  });
}

export function runLottoStrategiesInWorker(
  options: LottoOptimizerOptions,
  onProgress?: (p: OptimizerProgress) => void,
  shouldAbort?: () => boolean,
): Promise<LottoOptimizerOutput> {
  return runInWorkerOrFallback('lotto-strategy', options, onProgress, shouldAbort, () =>
    optimizeLottoStrategiesAsync(options, onProgress, shouldAbort),
  );
}

export function runP720StrategiesInWorker(
  options: P720OptimizerOptions,
  onProgress?: (p: P720OptimizerProgress) => void,
  shouldAbort?: () => boolean,
): Promise<P720OptimizerOutput> {
  return runInWorkerOrFallback('p720-strategy', options, onProgress, shouldAbort, () =>
    optimizeP720StrategiesAsync(options, onProgress, shouldAbort),
  );
}

export function runLottoRatiosInWorker(
  options: LottoRatioOptimizerOptions,
  onProgress?: (p: RatioOptimizerProgress) => void,
  shouldAbort?: () => boolean,
): Promise<LottoRatioOptimizerOutput> {
  return runInWorkerOrFallback('lotto-ratio', options, onProgress, shouldAbort, () =>
    optimizeLottoRatiosAsync(options, onProgress, shouldAbort),
  );
}

export function runP720RatiosInWorker(
  options: P720RatioOptimizerOptions,
  onProgress?: (p: P720RatioOptimizerProgress) => void,
  shouldAbort?: () => boolean,
): Promise<P720RatioOptimizerOutput> {
  return runInWorkerOrFallback('p720-ratio', options, onProgress, shouldAbort, () =>
    optimizeP720RatiosAsync(options, onProgress, shouldAbort),
  );
}
