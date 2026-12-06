import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const RELEASE_LOTTO_DIR = path.join(ROOT_DIR, 'release', 'lotto');

const SKIP_FILENAMES = new Set(['config.php', '.DS_Store', 'Thumbs.db']);
const SKIP_EXTS = new Set(['.sqlite', '.sqlite3', '.db', '.log', '.wal', '.shm']);
const UPLOAD_CONCURRENCY = 3;

export function parseDotEnv(content) {
  const result = {};
  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const withoutExport = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = withoutExport.indexOf('=');
    if (eqIdx <= 0) continue;

    const key = withoutExport.slice(0, eqIdx).trim();
    let val = withoutExport.slice(eqIdx + 1).trim();

    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    } else {
      const hashIdx = val.indexOf(' #');
      if (hashIdx !== -1) {
        val = val.slice(0, hashIdx).trim();
      }
    }
    result[key] = val;
  }
  return result;
}

export function resolveFtpTarget(rawUrl, overrideRemoteDir = '') {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    throw new Error('.env 파일에 FTPURL이 비어 있습니다.');
  }

  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `ftp://${trimmed}`;
  const parsed = new URL(withScheme);
  const scheme = parsed.protocol === 'ftps:' ? 'ftps' : 'ftp';
  if (!parsed.hostname) {
    throw new Error(`올바른 FTPURL 형식이 아닙니다: ${trimmed}`);
  }

  const hostPort = parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  const rawPath = parsed.pathname.replace(/\/+$/, '');

  let remoteDir = String(overrideRemoteDir ?? '').trim();
  if (!remoteDir) {
    if (!rawPath || rawPath === '/') {
      remoteDir = '/html/lotto';
    } else if (rawPath === '/html') {
      remoteDir = '/html/lotto';
    } else {
      remoteDir = rawPath;
    }
  }
  if (!remoteDir.startsWith('/')) {
    remoteDir = `/${remoteDir}`;
  }
  remoteDir = remoteDir.replace(/\/+$/, '');

  return { scheme, hostPort, remoteDir };
}

function shouldSkipFile(name) {
  if (SKIP_FILENAMES.has(name)) return true;
  if (name.endsWith('-wal') || name.endsWith('-shm') || name.endsWith('-journal')) return true;
  const ext = path.extname(name).toLowerCase();
  if (SKIP_EXTS.has(ext)) return true;
  return false;
}

async function collectFiles(dir, baseDir = dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const files = [];

  for (const entry of entries) {
    if (shouldSkipFile(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(full, baseDir)));
    } else if (entry.isFile()) {
      const relPosix = path.relative(baseDir, full).split(path.sep).join('/');
      files.push({ full, relPosix });
    }
  }
  return files;
}

function escapeCurlConfigStr(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function uploadBatchWithCurl({ items, ftpId, ftpPw, useFtps }) {
  return new Promise((resolve, reject) => {
    if (items.length === 0) {
      resolve();
      return;
    }
    const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const args = ['--silent', '--show-error', '--fail', '--config', '-'];

    const child = spawn(curlBin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      reject(new Error(`curl 실행 실패: ${err.message}`));
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(stderr.trim() || `curl exited with code ${code}`));
      }
    });

    const userLine = `user = "${escapeCurlConfigStr(ftpId)}:${escapeCurlConfigStr(ftpPw)}"`;
    const blocks = items.map((item) => {
      const lines = [
        userLine,
        'ftp-create-dirs',
        'connect-timeout = 15',
        'max-time = 60',
      ];
      if (useFtps) {
        lines.push('ssl-reqd');
      }
      lines.push(`url = "${escapeCurlConfigStr(item.remoteUrl)}"`);
      lines.push(`upload-file = "${escapeCurlConfigStr(item.localPath)}"`);
      return lines.join('\n');
    });

    child.stdin.write(`${blocks.join('\nnext\n')}\n`);
    child.stdin.end();
  });
}

async function uploadPlanInBatches({ uploadPlan, ftpId, ftpPw, useFtps }) {
  const workerCount = Math.min(UPLOAD_CONCURRENCY, uploadPlan.length);
  const buckets = Array.from({ length: workerCount }, () => []);
  uploadPlan.forEach((item, idx) => {
    buckets[idx % workerCount].push(item);
  });

  await Promise.all(
    buckets.map(async (bucket, workerIdx) => {
      await uploadBatchWithCurl({
        items: bucket.map((item) => ({ localPath: item.full, remoteUrl: item.remoteUrl })),
        ftpId,
        ftpPw,
        useFtps,
      });
      console.log(`  [배치 ${workerIdx + 1}/${workerCount}] ${bucket.length}개 파일 업로드 완료`);
    }),
  );
}

async function loadEnvConfig() {
  let envVars = {};
  try {
    const raw = await fs.readFile(ENV_PATH, 'utf8');
    envVars = parseDotEnv(raw);
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      throw err;
    }
  }

  const ftpUrl = process.env.FTPURL || envVars.FTPURL || '';
  const ftpId = process.env.FTPID || envVars.FTPID || '';
  const ftpPw = process.env.FTPPW || envVars.FTPPW || '';
  const ftpRemoteDir = process.env.FTP_REMOTE_DIR || envVars.FTP_REMOTE_DIR || '';
  const ftpTls = (process.env.FTP_TLS || envVars.FTP_TLS || '').toLowerCase();

  if (!ftpUrl || !ftpId || !ftpPw) {
    throw new Error(
      '.env 파일에 FTPURL, FTPID, FTPPW 값이 모두 설정되어 있어야 합니다. (.env.example 참고)',
    );
  }

  return {
    ftpUrl,
    ftpId,
    ftpPw,
    ftpRemoteDir,
    useFtps: ftpTls === '1' || ftpTls === 'true',
  };
}

async function assertReleaseBuilt() {
  try {
    const idx = await fs.stat(path.join(RELEASE_LOTTO_DIR, 'index.html'));
    const api = await fs.stat(path.join(RELEASE_LOTTO_DIR, 'api', 'index.php'));
    if (!idx.isFile() || !api.isFile()) {
      throw new Error('incomplete');
    }
  } catch {
    throw new Error(
      'release/lotto/ 빌드 결과물이 없습니다. 먼저 `npm.cmd run build:release`를 실행해 주세요.',
    );
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const remoteArg = process.argv.find((a) => a.startsWith('--remote-dir='));
  const cliRemoteDir = remoteArg ? remoteArg.slice('--remote-dir='.length) : '';

  await assertReleaseBuilt();
  const cfg = await loadEnvConfig();
  const target = resolveFtpTarget(cfg.ftpUrl, cliRemoteDir || cfg.ftpRemoteDir);
  const useFtps = cfg.useFtps || target.scheme === 'ftps';

  const files = await collectFiles(RELEASE_LOTTO_DIR);
  if (files.length === 0) {
    throw new Error('release/lotto/ 안에 업로드할 파일이 없습니다.');
  }

  console.log(
    `[deploy:ftp] 대상: ${target.scheme}://${target.hostPort}${target.remoteDir}/ (총 ${files.length}개 파일${
      dryRun ? ', DRY-RUN' : ''
    })`,
  );

  const uploadPlan = files.map((file) => {
    const encodedRel = file.relPosix.split('/').map(encodeURIComponent).join('/');
    return {
      full: file.full,
      relPosix: file.relPosix,
      remoteUrl: `${target.scheme}://${target.hostPort}${target.remoteDir}/${encodedRel}`,
    };
  });

  if (dryRun) {
    for (let i = 0; i < uploadPlan.length; i += 1) {
      const item = uploadPlan[i];
      console.log(`  [${i + 1}/${uploadPlan.length}] (dry-run) ${item.relPosix} -> ${item.remoteUrl}`);
    }
  } else {
    console.log(
      `[deploy:ftp] 연결 재사용 + ${Math.min(UPLOAD_CONCURRENCY, uploadPlan.length)}중 병렬 전송 시작...`,
    );
    await uploadPlanInBatches({
      uploadPlan,
      ftpId: cfg.ftpId,
      ftpPw: cfg.ftpPw,
      useFtps,
    });
  }

  console.log(
    dryRun
      ? `[deploy:ftp] DRY-RUN 점검 완료 (${files.length}개 파일)`
      : `[deploy:ftp] FTP 업로드 완료 (${files.length}개 파일 -> ${target.remoteDir}/)`,
  );
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error('[deploy:ftp] 실패:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
