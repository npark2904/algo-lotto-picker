import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PHP_API_DIR = path.join(ROOT_DIR, 'php', 'lotto', 'api');
const DRAWS_SEED_SRC = path.join(ROOT_DIR, 'data', 'lotto_draws.json');
const RELEASE_LOTTO_DIR = path.join(ROOT_DIR, 'release', 'lotto');

const FORBIDDEN_FILENAMES = new Set(['config.php', '.DS_Store', 'Thumbs.db']);
const FORBIDDEN_EXTS = new Set(['.sqlite', '.sqlite3', '.db', '.log', '.wal', '.shm']);

function shouldSkip(name) {
  if (FORBIDDEN_FILENAMES.has(name)) return true;
  if (name.endsWith('-wal') || name.endsWith('-shm') || name.endsWith('-journal')) return true;
  const ext = path.extname(name).toLowerCase();
  if (FORBIDDEN_EXTS.has(ext)) return true;
  return false;
}

async function copyTree(src, dest) {
  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  let count = 0;

  for (const entry of entries) {
    if (shouldSkip(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      count += await copyTree(srcPath, destPath);
    } else if (entry.isFile()) {
      await fs.copyFile(srcPath, destPath);
      count += 1;
    }
  }
  return count;
}

async function runFrontendBuild() {
  const tscBin = path.join(ROOT_DIR, 'node_modules', 'typescript', 'bin', 'tsc');
  const viteBin = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');

  console.log('[build:release] 1/3 TypeScript 타입 검사...');
  await execFileAsync(process.execPath, [tscBin, '--noEmit'], { cwd: ROOT_DIR });

  console.log('[build:release] 2/3 Vite 프로덕션 빌드 (base=/lotto/)...');
  await execFileAsync(process.execPath, [viteBin, 'build'], { cwd: ROOT_DIR });
}

async function main() {
  await runFrontendBuild();

  console.log('[build:release] 3/3 release/lotto/ 클린 패키지 조립...');
  await fs.rm(RELEASE_LOTTO_DIR, { recursive: true, force: true });

  const frontendCount = await copyTree(DIST_DIR, RELEASE_LOTTO_DIR);
  const apiDestDir = path.join(RELEASE_LOTTO_DIR, 'api');
  const apiCount = await copyTree(PHP_API_DIR, apiDestDir);

  const seedDestDir = path.join(apiDestDir, 'seed');
  await fs.mkdir(seedDestDir, { recursive: true });
  let seedCount = 0;
  try {
    await fs.access(DRAWS_SEED_SRC);
    await fs.copyFile(DRAWS_SEED_SRC, path.join(seedDestDir, 'lotto_draws.json'));
    seedCount = 1;
  } catch {
    // Optional: PHP backend fetches all draws from dhlottery.co.kr if seed is absent
  }

  console.log(
    `[build:release] 완료: release/lotto/ (프론트 ${frontendCount}개 + PHP API ${apiCount}개 + 초기 시드 ${seedCount}개)`,
  );
}

main().catch((err) => {
  console.error('[build:release] 실패:', err);
  process.exit(1);
});
