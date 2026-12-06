import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const FORBIDDEN_FILENAMES = new Set(['config.php', '.DS_Store', 'Thumbs.db']);
const FORBIDDEN_EXTS = new Set(['.sqlite', '.sqlite3', '.db', '.log', '.wal', '.shm']);

const TARGETS = {
  lotto: {
    id: 'lotto',
    base: '/lotto/',
    distDir: path.join(ROOT_DIR, 'dist', 'lotto'),
    phpApiDir: path.join(ROOT_DIR, 'php', 'lotto', 'api'),
    drawsSeedSrc: path.join(ROOT_DIR, 'data', 'lotto_draws.json'),
    seedFilename: 'lotto_draws.json',
    releaseDir: path.join(ROOT_DIR, 'release', 'lotto'),
  },
  '720pgc': {
    id: '720pgc',
    base: '/720pgc/',
    distDir: path.join(ROOT_DIR, 'dist', '720pgc'),
    phpApiDir: path.join(ROOT_DIR, 'php', '720pgc', 'api'),
    drawsSeedSrc: path.join(ROOT_DIR, 'data', 'p720_draws.json'),
    seedFilename: 'p720_draws.json',
    releaseDir: path.join(ROOT_DIR, 'release', '720pgc'),
  },
};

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

async function runTypeCheck() {
  const tscBin = path.join(ROOT_DIR, 'node_modules', 'typescript', 'bin', 'tsc');
  console.log('[build:release] TypeScript 타입 검사...');
  await execFileAsync(process.execPath, [tscBin, '--noEmit'], { cwd: ROOT_DIR });
}

async function buildTarget(cfg) {
  const viteBin = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  console.log(`[build:release:${cfg.id}] Vite 프로덕션 빌드 (base=${cfg.base})...`);
  await execFileAsync(process.execPath, [viteBin, 'build'], {
    cwd: ROOT_DIR,
    env: { ...process.env, APP_TARGET: cfg.id },
  });

  console.log(`[build:release:${cfg.id}] release/${cfg.id}/ 클린 패키지 조립...`);
  await fs.rm(cfg.releaseDir, { recursive: true, force: true });

  const frontendCount = await copyTree(cfg.distDir, cfg.releaseDir);
  const apiDestDir = path.join(cfg.releaseDir, 'api');
  const apiCount = await copyTree(cfg.phpApiDir, apiDestDir);

  const seedDestDir = path.join(apiDestDir, 'seed');
  await fs.mkdir(seedDestDir, { recursive: true });
  let seedCount = 0;
  try {
    await fs.access(cfg.drawsSeedSrc);
    await fs.copyFile(cfg.drawsSeedSrc, path.join(seedDestDir, cfg.seedFilename));
    seedCount = 1;
  } catch {
    // Optional seed file
  }

  console.log(
    `[build:release:${cfg.id}] 완료: release/${cfg.id}/ (프론트 ${frontendCount}개 + PHP API ${apiCount}개 + 시드 ${seedCount}개)`,
  );
}

async function main() {
  const onlyArg = process.argv.find((a) => a.startsWith('--only='));
  const only = onlyArg ? onlyArg.slice('--only='.length).trim() : '';

  const selected =
    only === 'lotto'
      ? [TARGETS.lotto]
      : only === '720pgc'
        ? [TARGETS['720pgc']]
        : [TARGETS.lotto, TARGETS['720pgc']];

  await runTypeCheck();
  for (const cfg of selected) {
    await buildTarget(cfg);
  }
}

main().catch((err) => {
  console.error('[build:release] 실패:', err);
  process.exit(1);
});
