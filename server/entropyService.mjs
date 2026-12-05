const NIST_BEACON_URL = 'https://beacon.nist.gov/beacon/2.0/pulse/last';
const CACHE_TTL_MS = 55000; // NIST emits a new 512-bit pulse every 60 seconds

let cachedPulse = null;
let cachedAt = 0;

export async function fetchNistPhysicalEntropy() {
  const now = Date.now();
  if (cachedPulse && now - cachedAt < CACHE_TTL_MS) {
    return {
      ...cachedPulse,
      cached: true,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(NIST_BEACON_URL, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`NIST Beacon HTTP ${res.status}`);
    }
    const json = await res.json();
    const pulse = json?.pulse;
    const outputValue = typeof pulse?.outputValue === 'string' ? pulse.outputValue : '';
    if (!/^[0-9a-fA-F]{64,}$/.test(outputValue)) {
      throw new Error('NIST Beacon pulse outputValue invalid');
    }

    cachedPulse = {
      source: 'nist-hybrid',
      nistHex: outputValue,
      pulseTime: pulse?.timeStamp || new Date().toISOString(),
      pulseIndex: pulse?.pulseIndex ?? null,
    };
    cachedAt = now;
    return {
      ...cachedPulse,
      cached: false,
    };
  } catch (err) {
    // Graceful fallback to local OS hardware CSPRNG
    if (cachedPulse) {
      return {
        ...cachedPulse,
        cached: true,
        warning: `NIST 갱신 지연 (${err instanceof Error ? err.message : 'network'}) — 직전 펄스 결합 사용`,
      };
    }
    return {
      source: 'local-hw',
      nistHex: null,
      pulseTime: null,
      pulseIndex: null,
      cached: false,
      warning: `NIST 비콘 오프라인 (${err instanceof Error ? err.message : 'network'}) — 로컬 OS 하드웨어 난수로 동작`,
    };
  } finally {
    clearTimeout(timer);
  }
}
