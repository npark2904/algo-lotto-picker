/**
 * "자동 전략 찾기" (lotto ratio search) on several Web Workers (Phase 7 G6). Each worker takes a
 * share of the training rounds; the result equals the single-thread search. Falls back to the
 * one-worker path when workers are unavailable, fail, or would be only one.
 */
import {
  optimizeLottoRatiosSliced,
  outlineLottoRatioSearch,
  type LottoRatioOptimizerOptions,
  type LottoRatioOptimizerOutput,
  type LottoRatioRawMetrics,
  type LottoRatioSliceRunner,
  type RatioOptimizerProgress,
} from '../analytics/ratioOptimizer';
import { runLottoRatiosInWorker } from './optimizerWorkerClient';
import type { RatioSearchWorkerRequest, RatioSearchWorkerResponse } from './ratioSearch.worker';

const MAX_WORKERS = 4;
const ABORT_GRACE_MS = 15_000;

/** min(4, cores − 1): one core stays for the page. */
export function lottoRatioWorkerCount(hardwareConcurrency?: number): number {
  const cores = hardwareConcurrency ?? (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 0);
  return Math.min(MAX_WORKERS, Math.max(1, (cores || 2) - 1));
}

function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints ?? 0) > 1;
}

class WorkerFailed extends Error {}

interface Pending {
  onMessage: (msg: RatioSearchWorkerResponse) => void;
  reject: (err: Error) => void;
}

/** A worker that serves one request at a time. */
class SliceWorker {
  private pending: Pending | null = null;
  private failed = false;

  constructor(private readonly worker: Worker) {
    worker.onmessage = (event: MessageEvent<RatioSearchWorkerResponse>) => {
      if (event.data) this.pending?.onMessage(event.data);
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      this.failed = true;
      const p = this.pending;
      this.pending = null;
      p?.reject(new WorkerFailed('worker error'));
    };
  }

  request<T>(
    msg: RatioSearchWorkerRequest,
    handle: (msg: RatioSearchWorkerResponse, resolve: (v: T) => void) => void,
  ): Promise<T> {
    if (this.failed) return Promise.reject(new WorkerFailed('worker error'));
    return new Promise<T>((resolve, reject) => {
      this.pending = {
        reject,
        onMessage: (m) => {
          if (m.type === 'error') {
            this.pending = null;
            reject(new Error(m.error));
            return;
          }
          handle(m, (v) => {
            this.pending = null;
            resolve(v);
          });
        },
      };
      this.worker.postMessage(msg);
    });
  }

  abort() {
    this.worker.postMessage({ type: 'abort' } satisfies RatioSearchWorkerRequest);
  }

  terminate() {
    this.worker.terminate();
  }
}

export async function runLottoRatiosParallel(
  options: LottoRatioOptimizerOptions,
  onProgress?: (p: RatioOptimizerProgress) => void,
  shouldAbort?: () => boolean,
): Promise<LottoRatioOptimizerOutput> {
  const single = () => runLottoRatiosInWorker(options, onProgress, shouldAbort);
  const outline = outlineLottoRatioSearch(options);
  const count = Math.min(lottoRatioWorkerCount(), Math.max(1, outline.testedRounds));
  if (typeof Worker === 'undefined' || count < 2 || outline.usesTimeGuard) return single();

  const workers: SliceWorker[] = [];
  try {
    for (let i = 0; i < count; i += 1) {
      workers.push(
        new SliceWorker(new Worker(new URL('./ratioSearch.worker.ts', import.meta.url), { type: 'module' })),
      );
    }
  } catch {
    workers.forEach((w) => w.terminate());
    return single();
  }

  let abortSent = false;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let forceAbort: (() => void) | null = null;
  const forced = new Promise<LottoRatioOptimizerOutput>((resolve) => {
    forceAbort = () => resolve({ status: 'aborted' });
  });
  const abortPoll = globalThis.setInterval(() => {
    if (!abortSent && shouldAbort?.()) {
      abortSent = true;
      workers.forEach((w) => w.abort());
      graceTimer = globalThis.setTimeout(() => forceAbort?.(), ABORT_GRACE_MS);
    }
  }, 80);

  const runner: LottoRatioSliceRunner = {
    sliceCount: count,
    init: (slice, from, to, onRound) =>
      workers[slice].request<boolean>({ type: 'init', options, from, to }, (m, resolve) => {
        if (m.type === 'count') onRound(m.count);
        else if (m.type === 'ready') resolve(m.ok);
      }),
    evaluate: (slice, vecs, onDone) =>
      workers[slice].request<LottoRatioRawMetrics[]>({ type: 'evaluate', vecs }, (m, resolve) => {
        if (m.type === 'count') onDone(m.count);
        else if (m.type === 'metrics') resolve(m.metrics);
      }),
    finish: (collected, info, onFinishProgress, elapsedOffsetMs) => {
      // the other workers are done; free them before the re-check
      workers.slice(1).forEach((w) => w.terminate());
      return workers[0].request<LottoRatioOptimizerOutput>(
        { type: 'finish', collected, info, elapsedOffsetMs },
        (m, resolve) => {
          if (m.type === 'progress') onFinishProgress(m.progress);
          else if (m.type === 'result') resolve(m.result as LottoRatioOptimizerOutput);
        },
      );
    },
  };

  const suffix = ` · 동시 계산 ${count}개${isMobileDevice() ? ' · 계산 중에는 화면을 켜 두세요' : ''}`;
  try {
    return await Promise.race([
      optimizeLottoRatiosSliced(options, runner, onProgress, shouldAbort, suffix),
      forced,
    ]);
  } catch (err) {
    if (!(err instanceof WorkerFailed)) throw err;
    if (shouldAbort?.()) return { status: 'aborted' };
    workers.forEach((w) => w.terminate());
    return single();
  } finally {
    globalThis.clearInterval(abortPoll);
    if (graceTimer !== undefined) globalThis.clearTimeout(graceTimer);
    workers.forEach((w) => w.terminate());
  }
}
