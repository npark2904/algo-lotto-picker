/**
 * Cryptographically secure OS hardware CSPRNG (crypto.getRandomValues)
 * optionally XOR-combined with NIST Randomness Beacon 512-bit physical entropy.
 *
 * Works identically on Desktop WebView (Edge/Chrome/Tauri) and Android WebView (AOS).
 */

function parseHexToUint32Words(hex?: string | null): Uint32Array | null {
  if (!hex || typeof hex !== 'string') return null;
  const cleaned = hex.trim().replace(/^0x/i, '');
  if (cleaned.length < 16 || !/^[0-9a-fA-F]+$/.test(cleaned)) {
    return null;
  }
  const wordCount = Math.floor(cleaned.length / 8);
  const words = new Uint32Array(wordCount);
  for (let i = 0; i < wordCount; i += 1) {
    words[i] = parseInt(cleaned.slice(i * 8, i * 8 + 8), 16) >>> 0;
  }
  return words;
}

function fillOsRandomWords(target: Uint32Array): void {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(target);
    return;
  }
  // Extremely rare non-WebCrypto fallback
  for (let i = 0; i < target.length; i += 1) {
    target[i] = Math.floor(Math.random() * 0x100000000) >>> 0;
  }
}

/**
 * Returns a uniform [0, 1) generator with full 53-bit IEEE-754 mantissa precision.
 * Each batch pulls fresh OS hardware CSPRNG bytes and XORs them with NIST 512-bit
 * physical entropy words (when available), ensuring:
 * 1) True physical entropy is mixed into every draw.
 * 2) Multiple clicks within the same 60-second NIST pulse produce completely independent results.
 * 3) Seamless offline operation using OS hardware CSPRNG alone.
 */
export function createSecureHybridRng(nistHex?: string | null): () => number {
  const nistWords = parseHexToUint32Words(nistHex);
  const buffer = new Uint32Array(32); // 16 pairs of 32-bit words per refill
  let cursor = buffer.length;
  let nistOffset = 0;

  const refill = () => {
    fillOsRandomWords(buffer);
    if (nistWords && nistWords.length > 0) {
      // Shift starting offset by a fresh OS random byte so even the XOR alignment is unpredictable
      const shift = buffer[0] % nistWords.length;
      for (let i = 0; i < buffer.length; i += 1) {
        const idx = (nistOffset + shift + i) % nistWords.length;
        buffer[i] = (buffer[i] ^ nistWords[idx]) >>> 0;
      }
      nistOffset = (nistOffset + buffer.length) % nistWords.length;
    }
    cursor = 0;
  };

  return () => {
    if (cursor + 2 > buffer.length) {
      refill();
    }
    const hi = buffer[cursor++] >>> 5; // 27 bits
    const lo = buffer[cursor++] >>> 6; // 26 bits
    // Combine into 53-bit uniform integer in [0, 2^53) divided by 2^53
    return (hi * 67108864 + lo) / 9007199254740992;
  };
}

/**
 * Fisher-Yates uniform sampling without replacement from `pool`.
 */
export function drawUniformRandomNumbers(
  count: number,
  pool: number[],
  rng: () => number,
): number[] {
  const copy = [...pool];
  const target = Math.max(0, Math.min(count, copy.length));
  for (let i = 0; i < target; i += 1) {
    const j = i + Math.floor(rng() * (copy.length - i));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, target).sort((a, b) => a - b);
}

/**
 * Picks `count` uniform random Lotto numbers (1..45 excluding `excluded`)
 * using OS CSPRNG XOR NIST physical entropy.
 */
export function pickSecureRandomLottoNumbers(
  count: number,
  excluded: number[] = [],
  nistHex?: string | null,
): number[] {
  const excludedSet = new Set(excluded);
  const pool = Array.from({ length: 45 }, (_, i) => i + 1).filter(
    (n) => !excludedSet.has(n),
  );
  const rng = createSecureHybridRng(nistHex);
  return drawUniformRandomNumbers(count, pool, rng);
}
