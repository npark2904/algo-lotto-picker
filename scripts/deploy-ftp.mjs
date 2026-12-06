import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');

const SKIP_FILENAMES = new Set(['config.php', '.DS_Store', 'Thumbs.db']);
const SKIP_EXTS = new Set(['.sqlite', '.sqlite3', '.db', '.log', '.wal', '.shm']);
const UPLOAD_CONCURRENCY = 3;

const DEPLOY_TARGETS = {
  lotto: {
    id: 'lotto',
    releaseDir: path.join(ROOT_DIR, 'release', 'lotto'),
    defaultRemoteDir: '/html/lotto',
  },
  '720pgc': {
    id: '720pgc',
    releaseDir: path.join(ROOT_DIR, 'release', '720pgc'),
    defaultRemoteDir: '/html/720pgc',
  },
};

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

export function resolveFtpTarget(
  rawUrl,
  overrideRemoteDir = '',
  defaultRemoteDir = '/html/lotto',
  targetId = 'lotto',
) {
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
  if (remoteDir && targetId === '720pgc' && remoteDir.endsWith('/lotto')) {
    remoteDir = `${remoteDir.slice(0, -'/lotto'.length)}/720pgc`;
  }
  if (!remoteDir) {
    if (!rawPath || rawPath === '/' || rawPath === '/html') {
      remoteDir = defaultRemoteDir;
    } else if (targetId === '720pgc' && rawPath.endsWith('/lotto')) {
      remoteDir = `${rawPath.slice(0, -'/lotto'.length)}/720pgc`;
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
    const args = ['--silent', '--show-error', '--fail', '--fail-early', '--config', '-'];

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

function splitDirPrimers(uploadPlan) {
  const seenDirs = new Set();
  const dirPrimers = [];
  const remaining = [];

  // Create parent directories before nested subdirectories to prevent concurrent MKD races.
  const ordered = [...uploadPlan].sort((a, b) => {
    const dirA = path.posix.dirname(a.relPosix);
    const dirB = path.posix.dirname(b.relPosix);
    const depthA = dirA === '.' ? 0 : dirA.split('/').length;
    const depthB = dirB === '.' ? 0 : dirB.split('/').length;
    if (depthA !== depthB) return depthA - depthB;
    return a.relPosix.localeCompare(b.relPosix);
  });

  for (const item of ordered) {
    const dir = path.posix.dirname(item.relPosix);
    if (!seenDirs.has(dir)) {
      seenDirs.add(dir);
      dirPrimers.push(item);
    } else {
      remaining.push(item);
    }
  }

  return { dirPrimers, remaining };
}

async function uploadBucketWithRetry({ bucket, ftpId, ftpPw, useFtps }) {
  const mapped = bucket.map((item) => ({ localPath: item.full, remoteUrl: item.remoteUrl }));
  try {
    await uploadBatchWithCurl({ items: mapped, ftpId, ftpPw, useFtps });
  } catch (batchErr) {
    // Fall back to sequential per-file uploads with a single retry so transient FTP limits don't drop files.
    if (bucket.length <= 1) {
      throw batchErr;
    }
    for (const item of bucket) {
      const single = [{ localPath: item.full, remoteUrl: item.remoteUrl }];
      try {
        await uploadBatchWithCurl({ items: single, ftpId, ftpPw, useFtps });
      } catch {
        await uploadBatchWithCurl({ items: single, ftpId, ftpPw, useFtps });
      }
    }
  }
}

async function uploadPlanInBatches({ uploadPlan, ftpId, ftpPw, useFtps }) {
  const { dirPrimers, remaining } = splitDirPrimers(uploadPlan);

  if (dirPrimers.length > 0) {
    await uploadBucketWithRetry({ bucket: dirPrimers, ftpId, ftpPw, useFtps });
    console.log(`  [디렉터리 초기화] ${dirPrimers.length}개 경로 생성 및 대표 파일 업로드 완료`);
  }

  if (remaining.length === 0) {
    return;
  }

  const workerCount = Math.min(UPLOAD_CONCURRENCY, remaining.length);
  const buckets = Array.from({ length: workerCount }, () => []);
  remaining.forEach((item, idx) => {
    buckets[idx % workerCount].push(item);
  });

  await Promise.all(
    buckets.map(async (bucket, workerIdx) => {
      await uploadBucketWithRetry({ bucket, ftpId, ftpPw, useFtps });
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

async function assertReleaseBuilt(cfg) {
  try {
    const idx = await fs.stat(path.join(cfg.releaseDir, 'index.html'));
    const api = await fs.stat(path.join(cfg.releaseDir, 'api', 'index.php'));
    if (!idx.isFile() || !api.isFile()) {
      throw new Error('incomplete');
    }
  } catch {
    throw new Error(
      `release/${cfg.id}/ 빌드 결과물이 없습니다. 먼저 \`npm.cmd run build:release\`를 실행해 주세요.`,
    );
  }
}

async function deployOneTarget(deployCfg, envCfg, { dryRun, cliRemoteDir }) {
  await assertReleaseBuilt(deployCfg);
  const target = resolveFtpTarget(
    envCfg.ftpUrl,
    cliRemoteDir || envCfg.ftpRemoteDir,
    deployCfg.defaultRemoteDir,
    deployCfg.id,
  );
  const useFtps = envCfg.useFtps || target.scheme === 'ftps';

  const files = await collectFiles(deployCfg.releaseDir);
  if (files.length === 0) {
    throw new Error(`release/${deployCfg.id}/ 안에 업로드할 파일이 없습니다.`);
  }

  console.log(
    `[deploy:ftp:${deployCfg.id}] 대상: ${target.scheme}://${target.hostPort}${target.remoteDir}/ (총 ${files.length}개 파일${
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
      `[deploy:ftp:${deployCfg.id}] 연결 재사용 + ${Math.min(UPLOAD_CONCURRENCY, uploadPlan.length)}중 병렬 전송 시작...`,
    );
    await uploadPlanInBatches({
      uploadPlan,
      ftpId: envCfg.ftpId,
      ftpPw: envCfg.ftpPw,
      useFtps,
    });
  }

  console.log(
    dryRun
      ? `[deploy:ftp:${deployCfg.id}] DRY-RUN 점검 완료 (${files.length}개 파일)`
      : `[deploy:ftp:${deployCfg.id}] FTP 업로드 완료 (${files.length}개 파일 -> ${target.remoteDir}/)`,
  );
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const remoteArg = process.argv.find((a) => a.startsWith('--remote-dir='));
  const cliRemoteDir = remoteArg ? remoteArg.slice('--remote-dir='.length) : '';
  const onlyArg = process.argv.find((a) => a.startsWith('--only='));
  const only = onlyArg ? onlyArg.slice('--only='.length).trim() : '';

  const envCfg = await loadEnvConfig();
  const targets =
    only === 'lotto'
      ? [DEPLOY_TARGETS.lotto]
      : only === '720pgc'
        ? [DEPLOY_TARGETS['720pgc']]
        : [DEPLOY_TARGETS.lotto, DEPLOY_TARGETS['720pgc']];

  for (const t of targets) {
    await deployOneTarget(t, envCfg, { dryRun, cliRemoteDir });
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error('[deploy:ftp] 실패:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
