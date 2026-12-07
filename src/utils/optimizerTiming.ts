/**
 * 실시간 탐색 진행률·경과 시간·남은 시간 예측 유틸리티.
 * 모바일 화면 꺼짐/백그라운드 일시정지(pause)로 인한 긴 공백 구간을 Active 시간에서 제외하여
 * 재개 후에도 남은 시간 예측이 왜곡되지 않도록 보정합니다.
 */
export class PauseAwareEtaTracker {
  private totalActiveMs = 0;
  private phaseActiveMs = 0;
  private lastTickAt: number;
  private phaseStartActiveMs = 0;
  private readonly pauseGapThresholdMs: number;

  constructor(pauseGapThresholdMs = 2500) {
    this.pauseGapThresholdMs = pauseGapThresholdMs;
    this.lastTickAt = performance.now();
  }

  /**
   * 이전 호출 시점과의 차이를 누적하되, 모바일 백그라운드/일시정지로 인한
   * 비정상적인 큰 공백(> pauseGapThresholdMs)은 작업 시간에서 제외합니다.
   */
  tick(now = performance.now()): number {
    const rawDelta = Math.max(0, now - this.lastTickAt);
    this.lastTickAt = now;
    if (rawDelta <= this.pauseGapThresholdMs) {
      this.totalActiveMs += rawDelta;
      this.phaseActiveMs += rawDelta;
    }
    return this.totalActiveMs;
  }

  startPhase(now = performance.now()): void {
    this.tick(now);
    this.phaseActiveMs = 0;
    this.phaseStartActiveMs = this.totalActiveMs;
  }

  getElapsedMs(): number {
    return Math.round(this.totalActiveMs);
  }

  getPhaseElapsedMs(): number {
    return Math.round(this.totalActiveMs - this.phaseStartActiveMs);
  }

  /**
   * 현재 단계의 실제 진행 속도를 기반으로 남은 시간(ms)을 추정합니다.
   * 초기 워밍업(최소 샘플 수/시간 미만) 동안은 undefined를 반환해 부정확한 초기 예측을 숨깁니다.
   */
  estimatePhaseRemainingMs(
    done: number,
    total: number,
    minDone = 3,
    minPhaseMs = 350,
  ): number | undefined {
    if (done <= 0 || total <= done) return done >= total ? 0 : undefined;
    if (done < minDone || this.phaseActiveMs < minPhaseMs) return undefined;
    const msPerItem = this.phaseActiveMs / done;
    return Math.max(0, Math.round(msPerItem * (total - done)));
  }
}

export function formatDurationCompact(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}초`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return sec > 0 ? `${min}분 ${sec}초` : `${min}분`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hr}시간 ${remMin}분` : `${hr}시간`;
}
