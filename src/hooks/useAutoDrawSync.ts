import { useCallback, useEffect, useRef } from 'react';
import {
  expectedLatestRound,
  shouldAutoSync,
  type DrawSchedule,
} from '../utils/drawFreshness';

interface RoundPayload {
  latestRound: number;
}

interface Options<P extends RoundPayload> {
  /** 추첨 이력을 처음 불러온 뒤 true */
  ready: boolean;
  latestRound: number;
  schedule: DrawSchedule;
  /** 서버에 동기화 요청(POST sync) */
  sync: () => Promise<P>;
  /** 서버에 이미 있는 이력을 다시 읽기(GET draws) */
  refetch: () => Promise<P>;
  onPayload: (payload: P) => void;
  onBusy: (busy: boolean) => void;
  /** 알릴 말이 있으면 문구, 없으면 null */
  onResult: (notice: string | null, error: string | null) => void;
}

const MIN_RETRY_MS = 60 * 1000;

/**
 * 접속(또는 앱으로 돌아왔을 때) 추첨 반영 시각이 지났는데 최신 회차가 없으면 한 번 동기화를 시도한다.
 * 서버의 동기화 쿨다운(30초)이 동시 접속을 막고, 클라이언트는 1분에 한 번만 시도한다.
 */
export function useAutoDrawSync<P extends RoundPayload>(opts: Options<P>): void {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const inFlightRef = useRef(false);
  const lastTryRef = useRef(0);

  const run = useCallback(async () => {
    const o = optsRef.current;
    const now = Date.now();
    if (!o.ready || inFlightRef.current) return;
    if (now - lastTryRef.current < MIN_RETRY_MS) return;
    if (!shouldAutoSync(o.schedule, o.latestRound, now)) return;

    inFlightRef.current = true;
    lastTryRef.current = now;
    o.onBusy(true);
    const expected = expectedLatestRound(o.schedule, now);
    const prevLatest = o.latestRound;
    let latest = prevLatest;
    try {
      let payload: P | null = null;
      try {
        payload = await o.sync();
      } catch {
        // 다른 접속자가 방금 동기화했을 수 있으니 서버에 있는 이력을 다시 읽는다.
        try {
          payload = await o.refetch();
        } catch {
          payload = null;
        }
      }
      if (payload) {
        o.onPayload(payload);
        latest = payload.latestRound;
      }
      if (latest >= expected) {
        o.onResult(
          latest > prevLatest ? `최신 ${latest}회차까지 자동으로 반영되었습니다.` : null,
          null,
        );
      } else {
        o.onResult(null, '최신 회차 업데이트에 실패했습니다. 잠시 후 다시 시도해 주세요.');
      }
    } finally {
      o.onBusy(false);
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (opts.ready) void run();
  }, [opts.ready, run]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void run();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [run]);
}
