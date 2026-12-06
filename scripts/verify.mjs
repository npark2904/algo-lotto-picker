import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PHP_DIR = path.join(ROOT_DIR, 'php');
const RELEASE_LOTTO_DIR = path.join(ROOT_DIR, 'release', 'lotto');
const RELEASE_P720_DIR = path.join(ROOT_DIR, 'release', '720pgc');

async function walkFiles(dir) {
  const out = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function checkBalancedPhpDelimiters(code, relPath) {
  let i = 0;
  const n = code.length;
  let inPhp = false;
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;

  while (i < n) {
    if (!inPhp) {
      const openIdx = code.indexOf('<?php', i);
      if (openIdx === -1) break;
      inPhp = true;
      i = openIdx + 5;
      continue;
    }

    const ch = code[i];
    const next = i + 1 < n ? code[i + 1] : '';

    if (ch === '?' && next === '>') {
      inPhp = false;
      i += 2;
      continue;
    }
    if ((ch === '/' && next === '/') || ch === '#') {
      const nl = code.indexOf('\n', i);
      i = nl === -1 ? n : nl + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2);
      assert.notEqual(end, -1, `${relPath}: 닫히지 않은 블록 주석(/*) 발견`);
      i = end + 2;
      continue;
    }
    if (ch === "'") {
      i += 1;
      while (i < n) {
        if (code[i] === '\\') i += 2;
        else if (code[i] === "'") {
          i += 1;
          break;
        } else i += 1;
      }
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < n) {
        if (code[i] === '\\') i += 2;
        else if (code[i] === '"') {
          i += 1;
          break;
        } else i += 1;
      }
      continue;
    }

    if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth -= 1;
    else if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth -= 1;
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth -= 1;

    assert.ok(braceDepth >= 0, `${relPath}: 여분 닫는 중괄호(}) 발견`);
    assert.ok(parenDepth >= 0, `${relPath}: 여분 닫는 괄호()) 발견`);
    assert.ok(bracketDepth >= 0, `${relPath}: 여분 닫는 대괄호(]) 발견`);

    i += 1;
  }

  assert.equal(braceDepth, 0, `${relPath}: 중괄호({}) 짝 불일치`);
  assert.equal(parenDepth, 0, `${relPath}: 소괄호(()) 짝 불일치`);
  assert.equal(bracketDepth, 0, `${relPath}: 대괄호([]) 짝 불일치`);
}

function checkPhp7Compatibility(code, relPath) {
  const forbidden = [
    { re: /\bfn\s*\(/, label: 'PHP 7.4+ 화살표 함수(fn())' },
    { re: /\bstr_contains\s*\(/, label: 'PHP 8.0+ str_contains()' },
    { re: /\bstr_starts_with\s*\(/, label: 'PHP 8.0+ str_starts_with()' },
    { re: /\bstr_ends_with\s*\(/, label: 'PHP 8.0+ str_ends_with()' },
    { re: /\barray_is_list\s*\(/, label: 'PHP 8.1+ array_is_list()' },
    { re: /\?\?=/, label: 'PHP 7.4+ null 병합 할당(??=)' },
  ];
  for (const rule of forbidden) {
    assert.equal(rule.re.test(code), false, `${relPath}: PHP 7.0 호환성 위반 (${rule.label})`);
  }
}

async function verifyPhpFiles() {
  const files = (await walkFiles(PHP_DIR)).filter((f) => f.endsWith('.php'));
  assert.ok(files.length >= 10, '예상된 PHP 파일 수(lotto + 720pgc)보다 적습니다.');

  for (const file of files) {
    const relPath = path.relative(ROOT_DIR, file);
    const code = await fs.readFile(file, 'utf8');
    checkBalancedPhpDelimiters(code, relPath);
    checkPhp7Compatibility(code, relPath);

    if (file.includes(`${path.sep}api${path.sep}lib${path.sep}`)) {
      assert.ok(
        code.includes("defined('LOTTO_API_BOOTSTRAPPED')") ||
          code.includes("defined('P720_API_BOOTSTRAPPED')"),
        `${relPath}: API_BOOTSTRAPPED 직접 실행 차단 가드가 필요합니다.`,
      );
    }
    if (file.endsWith(`${path.sep}api${path.sep}index.php`)) {
      assert.ok(
        code.includes("require_once __DIR__ . '/../../auth/sdk.php';"),
        `${relPath}: 공용 auth sdk.php require_once 경로가 규약과 일치해야 합니다.`,
      );
      assert.ok(
        code.includes('dothome_auth_sdk_require_user()'),
        `${relPath}: dothome_auth_sdk_require_user() 인증 검증이 필요합니다.`,
      );
      assert.ok(
        code.includes('dothome_auth_sdk_get_private_dir()'),
        `${relPath}: dothome_auth_sdk_get_private_dir() 비공개 경로 연동이 필요합니다.`,
      );
    }
  }
  console.log(`[verify] PHP 정적/7.0+ 호환성 검사 통과 (${files.length}개 파일)`);
}

async function verifyLottoSqliteSchema() {
  const schemaPath = path.join(PHP_DIR, 'lotto', 'api', 'schema.sql');
  const schemaSql = await fs.readFile(schemaPath, 'utf8');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lotto-sqlite-test-'));
  const dbPath = path.join(tmpDir, 'lotto.sqlite');

  const testSql = [
    'PRAGMA journal_mode = WAL;',
    schemaSql,
    "INSERT INTO draws (round, draw_date, n1, n2, n3, n4, n5, n6, bonus, first_prize_amount, first_prize_winners) VALUES (1, '2002-12-07', 10, 23, 29, 33, 37, 40, 16, 0, 0);",
    "INSERT INTO app_meta (meta_key, meta_value, updated_at) VALUES ('draws_source', 'dhlottery', '2026-12-06T00:00:00Z');",
    "INSERT INTO user_configs (user_id, active_preset, weights_json, custom_presets_json, personal_input_json, purchase_plan_json, updated_at) VALUES (101, 'balanced', '{}', '[]', '{}', '{}', '2026-12-06T00:00:00Z');",
    "INSERT INTO user_configs (user_id, active_preset, weights_json, custom_presets_json, personal_input_json, purchase_plan_json, updated_at) VALUES (202, 'balanced', '{}', '[]', '{}', '{}', '2026-12-06T00:00:00Z');",
    "INSERT INTO saved_tickets (user_id, id, sort_order, created_at, target_round, preset_name, tickets_json) VALUES (101, 'set-1', 0, '2026-12-06T00:00:00Z', 1254, 'balanced', '[]');",
    "INSERT INTO saved_tickets (user_id, id, sort_order, created_at, target_round, preset_name, tickets_json) VALUES (202, 'set-1', 0, '2026-12-06T00:00:00Z', 1254, 'balanced', '[]');",
    "INSERT INTO manual_pick_history (user_id, id, sort_order, created_at, target_round, group_a_json, group_b_json) VALUES (101, 'pick-1', 0, '2026-12-06T00:00:00Z', 1254, '[1,2,3,4,5,6]', '[]');",
    'DELETE FROM "saved_tickets" WHERE user_id = 101;',
    'DELETE FROM "manual_pick_history" WHERE user_id = 101;',
    'DELETE FROM "user_configs" WHERE user_id = 101;',
    'SELECT COUNT(*) FROM saved_tickets WHERE user_id = 101;',
    'SELECT COUNT(*) FROM saved_tickets WHERE user_id = 202;',
    'SELECT COUNT(*) FROM manual_pick_history WHERE user_id = 101;',
    'SELECT COUNT(*) FROM user_configs WHERE user_id = 101;',
    'SELECT COUNT(*) FROM user_configs WHERE user_id = 202;',
    'SELECT COUNT(*) FROM draws;',
  ].join('\n');

  try {
    const res = spawnSync('sqlite3', [dbPath], { input: testSql, encoding: 'utf8' });
    if (res.error) throw res.error;
    if (res.status !== 0) {
      throw new Error(res.stderr || `sqlite3 exited ${res.status}`);
    }
    const lines = (res.stdout || '')
      .trim()
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    assert.equal(lines[0], 'wal', `WAL 모드 활성화 실패: ${res.stdout}`);
    assert.deepEqual(
      lines.slice(-6),
      ['0', '1', '0', '0', '1', '1'],
      `회원 탈퇴(user_id=101) 일괄 삭제 검증 실패: ${res.stdout}`,
    );
    console.log('[verify] Lotto SQLite 스키마 · WAL · 회원 탈퇴 일괄 삭제 검증 통과');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function verifyP720SqliteSchema() {
  const schemaPath = path.join(PHP_DIR, '720pgc', 'api', 'schema.sql');
  const schemaSql = await fs.readFile(schemaPath, 'utf8');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'p720-sqlite-test-'));
  const dbPath = path.join(tmpDir, 'p720.sqlite');

  const testSql = [
    'PRAGMA journal_mode = WAL;',
    schemaSql,
    "INSERT INTO draws (round, draw_date, win_group, d0, d1, d2, d3, d4, d5, b0, b1, b2, b3, b4, b5) VALUES (344, '2026-12-03', 2, 9, 8, 0, 3, 1, 7, 0, 2, 3, 9, 8, 6);",
    "INSERT INTO app_meta (meta_key, meta_value, updated_at) VALUES ('draws_source', 'dhlottery', '2026-12-06T00:00:00Z');",
    "INSERT INTO user_configs (user_id, active_preset, weights_json, custom_presets_json, personal_input_json, purchase_plan_json, updated_at) VALUES (101, 'balanced', '{}', '[]', '{}', '{}', '2026-12-06T00:00:00Z');",
    "INSERT INTO user_configs (user_id, active_preset, weights_json, custom_presets_json, personal_input_json, purchase_plan_json, updated_at) VALUES (202, 'balanced', '{}', '[]', '{}', '{}', '2026-12-06T00:00:00Z');",
    "INSERT INTO saved_tickets (user_id, id, sort_order, created_at, target_round, preset_name, tickets_json) VALUES (101, 'p720-set-1', 0, '2026-12-06T00:00:00Z', 345, 'balanced', '[]');",
    "INSERT INTO saved_tickets (user_id, id, sort_order, created_at, target_round, preset_name, tickets_json) VALUES (202, 'p720-set-1', 0, '2026-12-06T00:00:00Z', 345, 'balanced', '[]');",
    "INSERT INTO manual_pick_history (user_id, id, sort_order, created_at, target_round, games_a_json, games_b_json) VALUES (101, 'p720-pick-1', 0, '2026-12-06T00:00:00Z', 345, '[]', '[]');",
    'DELETE FROM "saved_tickets" WHERE user_id = 101;',
    'DELETE FROM "manual_pick_history" WHERE user_id = 101;',
    'DELETE FROM "user_configs" WHERE user_id = 101;',
    'SELECT COUNT(*) FROM saved_tickets WHERE user_id = 101;',
    'SELECT COUNT(*) FROM saved_tickets WHERE user_id = 202;',
    'SELECT COUNT(*) FROM manual_pick_history WHERE user_id = 101;',
    'SELECT COUNT(*) FROM user_configs WHERE user_id = 101;',
    'SELECT COUNT(*) FROM user_configs WHERE user_id = 202;',
    'SELECT COUNT(*) FROM draws;',
  ].join('\n');

  try {
    const res = spawnSync('sqlite3', [dbPath], { input: testSql, encoding: 'utf8' });
    if (res.error) throw res.error;
    if (res.status !== 0) {
      throw new Error(res.stderr || `sqlite3 exited ${res.status}`);
    }
    const lines = (res.stdout || '')
      .trim()
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    assert.equal(lines[0], 'wal', `p720 WAL 모드 활성화 실패: ${res.stdout}`);
    assert.deepEqual(
      lines.slice(-6),
      ['0', '1', '0', '0', '1', '1'],
      `p720 회원 탈퇴(user_id=101) 일괄 삭제 검증 실패: ${res.stdout}`,
    );
    console.log('[verify] 720PGC SQLite 스키마 · WAL · 회원 탈퇴 일괄 삭제 검증 통과');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function verifyReleasePackage(dir, label, expectedFiles, baseAssetSubstr) {
  for (const rel of expectedFiles) {
    const full = path.join(dir, rel);
    const st = await fs.stat(full);
    assert.ok(st.isFile(), `${label}/${rel} 파일이 누락되었습니다.`);
  }

  const indexHtml = await fs.readFile(path.join(dir, 'index.html'), 'utf8');
  assert.ok(
    indexHtml.includes(baseAssetSubstr),
    `${label}/index.html에 Vite base "${baseAssetSubstr}" 경로가 반영되어 있어야 합니다.`,
  );

  const releaseFiles = await walkFiles(dir);
  for (const f of releaseFiles) {
    const base = path.basename(f);
    assert.notEqual(base, 'config.php', `${label}/에 config.php가 포함되면 안 됩니다.`);
    assert.equal(
      /\.(sqlite|sqlite3|db|log)$/i.test(base),
      false,
      `${label}/에 DB/로그 파일(${base})이 포함되면 안 됩니다.`,
    );
  }
  console.log(`[verify] ${label}/ 클린 빌드 검증 통과 (${releaseFiles.length}개 파일)`);
}

async function verifyReleaseBuild() {
  await execFileAsync(process.execPath, [path.join(ROOT_DIR, 'scripts', 'build-release.mjs')]);

  await verifyReleasePackage(
    RELEASE_LOTTO_DIR,
    'release/lotto',
    [
      'index.html',
      'api/index.php',
      'api/.htaccess',
      'api/schema.sql',
      'api/lib/.htaccess',
      'api/lib/LottoDb.php',
      'api/lib/DhlotteryClient.php',
      'api/lib/EntropyService.php',
      'api/lib/LottoService.php',
      'api/seed/.htaccess',
    ],
    '/lotto/assets/',
  );

  await verifyReleasePackage(
    RELEASE_P720_DIR,
    'release/720pgc',
    [
      'index.html',
      'favicon.svg',
      'icon-192.png',
      'icon-512.png',
      'manifest.webmanifest',
      'sw.js',
      'api/index.php',
      'api/.htaccess',
      'api/schema.sql',
      'api/lib/.htaccess',
      'api/lib/P720Db.php',
      'api/lib/Pt720Client.php',
      'api/lib/EntropyService.php',
      'api/lib/P720Service.php',
      'api/seed/.htaccess',
      'api/seed/p720_draws.json',
    ],
    '/720pgc/assets/',
  );
}

async function verifyNodeMiddlewareSyntax() {
  const mjsFiles = [
    path.join(ROOT_DIR, 'server', 'authMockService.mjs'),
    path.join(ROOT_DIR, 'server', 'lottoService.mjs'),
    path.join(ROOT_DIR, 'server', 'p720Service.mjs'),
    path.join(ROOT_DIR, 'server', 'entropyService.mjs'),
    path.join(ROOT_DIR, 'server', 'apiMiddleware.mjs'),
    path.join(ROOT_DIR, 'scripts', 'sync-p720-draws.mjs'),
    path.join(ROOT_DIR, 'scripts', 'build-release.mjs'),
    path.join(ROOT_DIR, 'scripts', 'deploy-ftp.mjs'),
  ];
  for (const f of mjsFiles) {
    await execFileAsync(process.execPath, ['--check', f]);
  }
  console.log(`[verify] Node ESM 미들웨어/빌드 스크립트 문법 검사 통과 (${mjsFiles.length}개 파일)`);
}

async function main() {
  await verifyPhpFiles();
  await verifyNodeMiddlewareSyntax();
  await verifyLottoSqliteSchema();
  await verifyP720SqliteSchema();
  await verifyReleaseBuild();
  console.log('[verify] 모든 Lotto + 720PGC PHP · SQLite · 빌드 검증을 통과했습니다.');
}

main().catch((err) => {
  console.error('[verify] 검증 실패:', err);
  process.exit(1);
});
