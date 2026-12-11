// JSON files of the dev server (data/*.json). A write replaces the file in one step, so a request
// that reads at the same time sees either the old or the new content, never a half-written file.
// A file that exists but cannot be parsed is never treated as empty: that used to overwrite the
// dev accounts and saved states with an empty store (Phase 8).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** Parsed content, or `onMissing()` when the file does not exist. Throws if it stays unreadable. */
export async function readDevJson(file, onMissing) {
  let lastError;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (err) {
      if (err && err.code === 'ENOENT') return onMissing();
      lastError = err;
      await sleep(25 * (attempt + 1));
    }
  }
  throw new Error(`${file}: 읽을 수 없는 JSON (덮어쓰지 않음): ${lastError?.message ?? lastError}`);
}

/** Writes to a temporary file, then renames it over `file`. */
export async function writeDevJson(file, value) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(tmp, file);
      return;
    } catch (err) {
      if (!RETRY_CODES.has(err?.code) || attempt >= 10) {
        await fs.rm(tmp, { force: true });
        throw err;
      }
      await sleep(20 * (attempt + 1));
    }
  }
}
