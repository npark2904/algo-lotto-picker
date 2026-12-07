import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const AUTH_STORE_FILE = path.join(DATA_DIR, 'dev_auth_state.json');

const SESSION_COOKIE_NAME = 'DOTHOME_AUTH_SID';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;
const LOCKOUT_SEC = 900;
const MAX_LOGIN_FAILURES = 5;

const WEAK_PASSWORDS = new Set([
  '12345678',
  '123456789',
  '1234567890',
  '00000000',
  '11111111',
  'password',
  'password1',
  'qwerty12',
  'qwerty123',
  'aaaaaaaa',
  'asdf1234',
]);

function nowUtcIso(offsetSec = 0) {
  return new Date(Date.now() + offsetSec * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function normalizeEmail(raw) {
  return String(raw ?? '').trim().toLowerCase();
}

function validateEmail(email) {
  if (!email || email.length > 254) {
    return '올바른 이메일 주소를 입력해 주세요.';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return '이메일 주소 형식이 올바르지 않습니다.';
  }
  return null;
}

function validatePassword(password, email) {
  if (typeof password !== 'string' || password === '') {
    return '비밀번호를 입력해 주세요.';
  }
  if (password.includes('\0')) {
    return '비밀번호에 사용할 수 없는 문자가 포함되어 있습니다.';
  }
  if (password.trim() === '') {
    return '공백만으로 이루어진 비밀번호는 사용할 수 없습니다.';
  }
  if (password.length < 8) {
    return '비밀번호는 최소 8자 이상이어야 합니다. (영문 대/소문자, 숫자, 특수문자 사용 가능)';
  }
  if (password.length > 128) {
    return '비밀번호는 128자 이하로 입력해 주세요.';
  }

  const lower = password.toLowerCase();
  const normEmail = normalizeEmail(email);
  const localPart = normEmail.includes('@') ? normEmail.split('@')[0] : '';
  if (normEmail && lower === normEmail) {
    return '이메일 주소와 동일한 비밀번호는 사용할 수 없습니다.';
  }
  if (localPart.length >= 4 && lower === localPart) {
    return '이메일 아이디와 동일한 비밀번호는 사용할 수 없습니다.';
  }
  if (WEAK_PASSWORDS.has(lower)) {
    return '너무 단순하거나 잘 알려진 비밀번호입니다. 다른 비밀번호를 입력해 주세요.';
  }
  return null;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string' || !stored.includes(':')) {
    return false;
  }
  const [salt, expectedHex] = stored.split(':');
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function parseCookies(req) {
  const header = req.headers?.cookie || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map[k] = decodeURIComponent(v);
  }
  return map;
}

function makeEmptyStore() {
  return {
    nextUserId: 1,
    users: [],
    sessions: {},
    resets: [],
    attempts: {},
  };
}

async function loadStore() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(AUTH_STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...makeEmptyStore(),
      ...parsed,
      users: Array.isArray(parsed?.users) ? parsed.users : [],
      sessions: parsed?.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
      resets: Array.isArray(parsed?.resets) ? parsed.resets : [],
      attempts: parsed?.attempts && typeof parsed.attempts === 'object' ? parsed.attempts : {},
    };
  } catch {
    const empty = makeEmptyStore();
    await saveStore(empty);
    return empty;
  }
}

async function saveStore(store) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(AUTH_STORE_FILE, JSON.stringify(store, null, 2), 'utf8');
}

function ensureSession(req, res, store) {
  const cookies = parseCookies(req);
  let sid = cookies[SESSION_COOKIE_NAME];
  const now = Date.now();
  let sess = sid ? store.sessions[sid] : null;

  if (!sess || (sess.expiresAt && sess.expiresAt < now)) {
    if (sid && store.sessions[sid]) {
      delete store.sessions[sid];
    }
    sid = crypto.randomBytes(24).toString('hex');
    sess = {
      userId: null,
      csrfToken: crypto.randomBytes(24).toString('hex'),
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
    };
    store.sessions[sid] = sess;
  } else if (!sess.csrfToken) {
    sess.csrfToken = crypto.randomBytes(24).toString('hex');
  }

  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(sid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(
      SESSION_TTL_MS / 1000,
    )}`,
  );

  return { sid, sess };
}

function rotateSession(res, store, oldSid, userId, persistent = true) {
  if (oldSid && store.sessions[oldSid]) {
    delete store.sessions[oldSid];
  }
  const newSid = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  const sess = {
    userId,
    csrfToken: crypto.randomBytes(24).toString('hex'),
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    persistent,
  };
  store.sessions[newSid] = sess;
  const maxAgePart = persistent ? `; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}` : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(newSid)}; Path=/; HttpOnly; SameSite=Lax${maxAgePart}`,
  );
  return { sid: newSid, sess };
}

function formatUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    email: u.email,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt ?? null,
    isPremium: Boolean(u.isPremium),
  };
}

function isDevAdminEmail(email) {
  if (!email) return false;
  const raw = process.env.DEV_ADMIN_EMAILS;
  const list = (raw !== undefined ? raw : 'npark2904@gmail.com')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(String(email).trim().toLowerCase());
}

function buildMePayload(store, sess) {
  const userRow = sess.userId ? store.users.find((u) => u.id === sess.userId) || null : null;
  if (sess.userId && !userRow) {
    sess.userId = null;
  }
  const payload = {
    authRequired: true,
    authenticated: userRow !== null,
    isAdmin: userRow !== null ? isDevAdminEmail(userRow.email) : false,
    user: formatUser(userRow),
    csrfToken: sess.csrfToken,
    appName: '공용 계정 센터 (Dev Mock)',
    passwordPolicy: {
      minLength: 8,
      maxLength: 128,
    },
  };
  if (userRow !== null) {
    payload.registeredApps = [
      {
        id: 'lotto',
        label: '로또 알고리즘 분석기',
        connected: true,
      },
      {
        id: 'p720',
        label: '720PGC (연금복권 720+)',
        connected: true,
      },
    ];
  }
  return payload;
}

function requireDevAdmin(store, sess) {
  const userRow = sess.userId ? store.users.find((u) => u.id === sess.userId) || null : null;
  if (!userRow) {
    return {
      ok: false,
      status: 401,
      body: {
        error: '관리자 페이지 접근을 위해 로그인이 필요합니다.',
        authRequired: true,
        authenticated: false,
        isAdmin: false,
      },
    };
  }
  if (!isDevAdminEmail(userRow.email)) {
    return {
      ok: false,
      status: 403,
      body: {
        error: '관리자 권한이 없는 계정입니다.',
        authRequired: true,
        authenticated: true,
        isAdmin: false,
        adminConfigured: true,
      },
    };
  }
  return { ok: true, user: userRow };
}

function buildDevAdminOverview(store, appsStats = []) {
  const now = Date.now();
  const c24 = now - 86400 * 1000;
  const c7 = now - 7 * 86400 * 1000;
  const c30 = now - 30 * 86400 * 1000;

  let new24 = 0;
  let new7 = 0;
  let new30 = 0;
  let act24 = 0;
  let act7 = 0;
  let act30 = 0;
  let neverLogin = 0;
  for (const u of store.users) {
    const ct = u.createdAt ? Date.parse(u.createdAt) : 0;
    const lt = u.lastLoginAt ? Date.parse(u.lastLoginAt) : 0;
    if (ct >= c24) new24 += 1;
    if (ct >= c7) new7 += 1;
    if (ct >= c30) new30 += 1;
    if (!u.lastLoginAt) neverLogin += 1;
    else {
      if (lt >= c24) act24 += 1;
      if (lt >= c7) act7 += 1;
      if (lt >= c30) act30 += 1;
    }
  }

  let lockedCount = 0;
  for (const att of Object.values(store.attempts || {})) {
    if (att?.lockedUntil && att.lockedUntil > now) lockedCount += 1;
  }

  const resets24h = (store.resets || []).filter((r) => {
    const t = r.expiresAt ? r.expiresAt - 15 * 60 * 1000 : 0;
    return t >= c24;
  }).length;

  const dailySeries = [];
  const todayUtc = new Date();
  todayUtc.setUTCHours(0, 0, 0, 0);
  for (let i = 13; i >= 0; i -= 1) {
    const day = new Date(todayUtc.getTime() - i * 86400 * 1000).toISOString().slice(0, 10);
    dailySeries.push({
      date: day,
      signups: store.users.filter((u) => String(u.createdAt || '').slice(0, 10) === day).length,
      logins: store.users.filter((u) => String(u.lastLoginAt || '').slice(0, 10) === day).length,
    });
  }

  return {
    generatedAt: nowUtcIso(),
    summary: {
      totalUsers: store.users.length,
      newUsers24h: new24,
      newUsers7d: new7,
      newUsers30d: new30,
      activeUsers24h: act24,
      activeUsers7d: act7,
      activeUsers30d: act30,
      neverLoggedInCount: neverLogin,
      resetRequests24h: resets24h,
      resetRequestsTotal: (store.resets || []).length,
      lockedScopesCount: lockedCount,
    },
    dailySeries,
    appStats: appsStats,
  };
}

function buildDevAdminUsers(store, urlObj, userAppRowsMap = {}) {
  const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
  const sort = (urlObj.searchParams.get('sort') || 'created_desc').trim();
  const page = Math.max(1, Number(urlObj.searchParams.get('page')) || 1);
  const limit = Math.max(1, Math.min(100, Number(urlObj.searchParams.get('limit')) || 20));

  let list = store.users.filter((u) => !q || String(u.email).toLowerCase().includes(q));
  list = [...list].sort((a, b) => {
    if (sort === 'created_asc') return String(a.createdAt).localeCompare(String(b.createdAt)) || a.id - b.id;
    if (sort === 'login_desc') {
      if (!a.lastLoginAt && !b.lastLoginAt) return b.id - a.id;
      if (!a.lastLoginAt) return 1;
      if (!b.lastLoginAt) return -1;
      return String(b.lastLoginAt).localeCompare(String(a.lastLoginAt)) || b.id - a.id;
    }
    if (sort === 'id_desc') return b.id - a.id;
    if (sort === 'id_asc') return a.id - b.id;
    return String(b.createdAt).localeCompare(String(a.createdAt)) || b.id - a.id;
  });

  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * limit;
  const now = Date.now();

  const items = list.slice(offset, offset + limit).map((u) => {
    const att = store.attempts?.[`login:${u.email}`];
    const isLocked = Boolean(att?.lockedUntil && att.lockedUntil > now);
    const retryAfterSec = isLocked ? Math.max(0, Math.ceil((att.lockedUntil - now) / 1000)) : 0;
    const resetCount = (store.resets || []).filter((r) => r.userId === u.id).length;
    return {
      id: u.id,
      email: u.email,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt || u.createdAt,
      lastLoginAt: u.lastLoginAt ?? null,
      resetCount,
      isLocked,
      retryAfterSec,
      isAdmin: isDevAdminEmail(u.email),
      isPremium: Boolean(u.isPremium),
      appUsage: userAppRowsMap[u.id] || [],
    };
  });

  return {
    items,
    query: { q, sort },
    pagination: { page: safePage, limit, total, totalPages },
  };
}

function buildDevAdminUsage(store, appsStats = []) {
  const now = Date.now();
  const c7 = now - 7 * 86400 * 1000;
  const c30 = now - 30 * 86400 * 1000;
  const totalUsers = store.users.length;
  let active7d = 0;
  let active30d = 0;
  let repeatLoginCount = 0;
  let neverLoggedInCount = 0;

  for (const u of store.users) {
    if (!u.lastLoginAt) {
      neverLoggedInCount += 1;
      continue;
    }
    const lt = Date.parse(u.lastLoginAt);
    const ct = u.createdAt ? Date.parse(u.createdAt) : 0;
    if (lt >= c7) active7d += 1;
    if (lt >= c30) active30d += 1;
    if (u.lastLoginAt > u.createdAt && lt >= ct) repeatLoginCount += 1;
  }

  const recentActiveUsers = [...store.users]
    .filter((u) => Boolean(u.lastLoginAt))
    .sort((a, b) => String(b.lastLoginAt).localeCompare(String(a.lastLoginAt)) || b.id - a.id)
    .slice(0, 10)
    .map(formatUser);

  return {
    generatedAt: nowUtcIso(),
    engagement: {
      totalUsers,
      active7dCount: active7d,
      active30dCount: active30d,
      active7dRate: totalUsers > 0 ? Math.round((active7d / totalUsers) * 1000) / 10 : 0,
      active30dRate: totalUsers > 0 ? Math.round((active30d / totalUsers) * 1000) / 10 : 0,
      repeatLoginCount,
      neverLoggedInCount,
    },
    apps: appsStats,
    recentActiveUsers,
    eventTracking: {
      tableExists: false,
      events24h: 0,
    },
  };
}

function timingSafeCsrfCheck(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string' || !expected || !provided) {
    return false;
  }
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function getDevAuthenticatedUser(req) {
  const store = await loadStore();
  const cookies = parseCookies(req);
  const sid = cookies[SESSION_COOKIE_NAME];
  if (!sid) return null;
  const sess = store.sessions[sid];
  if (!sess || !sess.userId || (sess.expiresAt && sess.expiresAt < Date.now())) {
    return null;
  }
  const user = store.users.find((u) => u.id === sess.userId) || null;
  return user ? { user: formatUser(user), csrfToken: sess.csrfToken } : null;
}

export async function handleDevAuthRequest(req, res, options = {}) {
  const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
  const action = (urlObj.searchParams.get('action') || '').trim();
  const method = (req.method || 'GET').toUpperCase();

  const sendJson = (status, data) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(data));
  };

  const store = await loadStore();
  const { sid, sess } = ensureSession(req, res, store);

  if (method === 'GET' && (action === 'health' || action === '')) {
    await saveStore(store);
    sendJson(200, { ok: true, service: 'dothome-auth-dev-mock', argon2id: false });
    return;
  }

  if (method === 'GET' && action === 'me') {
    const payload = buildMePayload(store, sess);
    await saveStore(store);
    sendJson(200, payload);
    return;
  }

  if (
    method === 'GET' &&
    (action === 'admin_overview' ||
      action === 'admin_users' ||
      action === 'admin_usage' ||
      action === 'admin_ticket_stats')
  ) {
    const check = requireDevAdmin(store, sess);
    await saveStore(store);
    if (!check.ok) {
      sendJson(check.status, check.body);
      return;
    }
    const adminCtx =
      typeof options.getDevAdminData === 'function' ? await options.getDevAdminData() : null;
    if (action === 'admin_overview') {
      sendJson(200, buildDevAdminOverview(store, adminCtx?.appsStats || []));
      return;
    }
    if (action === 'admin_users') {
      sendJson(200, buildDevAdminUsers(store, urlObj, adminCtx?.userAppRowsMap || {}));
      return;
    }
    if (action === 'admin_usage') {
      sendJson(200, buildDevAdminUsage(store, adminCtx?.appsStats || []));
      return;
    }
    const selectedUserId = Number(urlObj.searchParams.get('userId')) || 0;
    const statsPayload =
      typeof options.getDevTicketStats === 'function'
        ? await options.getDevTicketStats({
            users: store.users.map((u) => ({
              ...formatUser(u),
              isAdmin: isDevAdminEmail(u.email),
            })),
            selectedUserId,
          })
        : null;
    sendJson(200, statsPayload || { generatedAt: nowUtcIso(), overall: {}, users: [], selectedUser: null });
    return;
  }

  if (method !== 'POST') {
    await saveStore(store);
    sendJson(405, { error: '허용되지 않은 HTTP 메서드입니다.' });
    return;
  }

  const body = await options.readBody(req);

  if (action === 'register') {
    const email = normalizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    const passwordConfirm = typeof body.passwordConfirm === 'string' ? body.passwordConfirm : '';

    const emailErr = validateEmail(email);
    if (emailErr) {
      await saveStore(store);
      sendJson(400, { error: emailErr });
      return;
    }
    const pwErr = validatePassword(password, email);
    if (pwErr) {
      await saveStore(store);
      sendJson(400, { error: pwErr });
      return;
    }
    if (password !== passwordConfirm) {
      await saveStore(store);
      sendJson(400, { error: '비밀번호와 비밀번호 확인이 일치하지 않습니다.' });
      return;
    }
    if (store.users.some((u) => u.email === email)) {
      await saveStore(store);
      sendJson(409, {
        error: '이미 가입된 이메일 주소입니다. 로그인하거나 비밀번호 찾기를 이용해 주세요.',
      });
      return;
    }

    const now = nowUtcIso();
    const newUser = {
      id: store.nextUserId++,
      email,
      passwordHash: hashPassword(password),
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    };
    store.users.push(newUser);
    const rotated = rotateSession(res, store, sid, newUser.id);
    const payload = buildMePayload(store, rotated.sess);
    await saveStore(store);
    sendJson(201, payload);
    return;
  }

  if (action === 'login') {
    const email = normalizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password) {
      await saveStore(store);
      sendJson(400, { error: '이메일과 비밀번호를 모두 입력해 주세요.' });
      return;
    }

    const attemptKey = `login:${email}`;
    const att = store.attempts[attemptKey];
    const nowMs = Date.now();
    if (att && att.lockedUntil && att.lockedUntil > nowMs) {
      const mins = Math.max(1, Math.ceil((att.lockedUntil - nowMs) / 60000));
      await saveStore(store);
      sendJson(429, { error: `로그인 시도가 너무 많습니다. 약 ${mins}분 후에 다시 시도해 주세요.` });
      return;
    }

    const user = store.users.find((u) => u.email === email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      const count = (att?.count || 0) + 1;
      const lockedUntil = count >= MAX_LOGIN_FAILURES ? nowMs + LOCKOUT_SEC * 1000 : null;
      store.attempts[attemptKey] = { count, lockedUntil };
      await saveStore(store);
      if (lockedUntil) {
        sendJson(429, {
          error: '로그인 실패 횟수를 초과했습니다. 약 15분 후에 다시 시도해 주세요.',
        });
        return;
      }
      sendJson(401, { error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
      return;
    }

    delete store.attempts[attemptKey];
    user.lastLoginAt = nowUtcIso();
    const persistent = body.rememberMe !== false;
    const rotated = rotateSession(res, store, sid, user.id, persistent);
    const payload = buildMePayload(store, rotated.sess);
    await saveStore(store);
    sendJson(200, payload);
    return;
  }

  if (action === 'password_reset_request') {
    const email = normalizeEmail(body.email);
    const emailErr = validateEmail(email);
    if (emailErr) {
      await saveStore(store);
      sendJson(400, { error: emailErr });
      return;
    }
    const user = store.users.find((u) => u.email === email);
    if (user) {
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      for (const r of store.resets) {
        if (r.userId === user.id && !r.usedAt) {
          r.usedAt = nowUtcIso();
        }
      }
      store.resets.push({
        userId: user.id,
        email: user.email,
        code,
        expiresAt: Date.now() + 15 * 60 * 1000,
        usedAt: null,
        attempts: 0,
      });
      console.info(`[dothome-auth-dev-mock] 비밀번호 초기화 6자리 코드 (${email}): ${code}`);
    }
    await saveStore(store);
    sendJson(200, {
      ok: true,
      message:
        '입력하신 이메일이 등록되어 있다면 6자리 인증 코드를 발송했습니다. 메일함(스팸함 포함)을 확인해 주세요.',
    });
    return;
  }

  if (action === 'password_reset_confirm') {
    const email = normalizeEmail(body.email);
    const code = String(body.code ?? '').trim();
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const newPasswordConfirm =
      typeof body.newPasswordConfirm === 'string' ? body.newPasswordConfirm : '';

    const emailErr = validateEmail(email);
    if (emailErr) {
      await saveStore(store);
      sendJson(400, { error: emailErr });
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      await saveStore(store);
      sendJson(400, { error: '6자리 숫자 인증 코드를 정확히 입력해 주세요.' });
      return;
    }
    const pwErr = validatePassword(newPassword, email);
    if (pwErr) {
      await saveStore(store);
      sendJson(400, { error: pwErr });
      return;
    }
    if (newPassword !== newPasswordConfirm) {
      await saveStore(store);
      sendJson(400, { error: '새 비밀번호와 비밀번호 확인이 일치하지 않습니다.' });
      return;
    }

    const user = store.users.find((u) => u.email === email);
    const activeReset = user
      ? [...store.resets].reverse().find((r) => r.userId === user.id && !r.usedAt)
      : null;

    if (!user || !activeReset || activeReset.expiresAt < Date.now()) {
      await saveStore(store);
      sendJson(400, { error: '인증 코드가 올바르지 않거나 만료되었습니다. 새 코드를 요청해 주세요.' });
      return;
    }
    if (activeReset.code !== code) {
      activeReset.attempts += 1;
      if (activeReset.attempts >= 5) {
        activeReset.usedAt = nowUtcIso();
      }
      await saveStore(store);
      sendJson(400, { error: '인증 코드가 올바르지 않습니다.' });
      return;
    }

    user.passwordHash = hashPassword(newPassword);
    user.updatedAt = nowUtcIso();
    activeReset.usedAt = nowUtcIso();
    delete store.attempts[`login:${email}`];
    await saveStore(store);
    sendJson(200, {
      ok: true,
      message: '비밀번호가 성공적으로 변경되었습니다. 새 비밀번호로 로그인해 주세요.',
    });
    return;
  }

  // CSRF-protected endpoints
  const csrfProvided = String(req.headers['x-csrf-token'] || body.csrfToken || '');
  if (!timingSafeCsrfCheck(sess.csrfToken, csrfProvided)) {
    await saveStore(store);
    sendJson(403, {
      error: '보안 토큰(CSRF)이 만료되었거나 올바르지 않습니다. 페이지를 새로고침해 주세요.',
    });
    return;
  }

  if (action === 'logout') {
    const rotated = rotateSession(res, store, sid, null);
    const payload = buildMePayload(store, rotated.sess);
    await saveStore(store);
    sendJson(200, payload);
    return;
  }

  const currentUser = sess.userId ? store.users.find((u) => u.id === sess.userId) || null : null;
  if (!currentUser) {
    await saveStore(store);
    sendJson(401, { error: '로그인이 필요합니다.', authRequired: true });
    return;
  }

  if (action === 'password_change') {
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const newPasswordConfirm =
      typeof body.newPasswordConfirm === 'string' ? body.newPasswordConfirm : '';

    if (!currentPassword || !newPassword) {
      await saveStore(store);
      sendJson(400, { error: '현재 비밀번호와 새 비밀번호를 모두 입력해 주세요.' });
      return;
    }
    if (!verifyPassword(currentPassword, currentUser.passwordHash)) {
      await saveStore(store);
      sendJson(400, { error: '현재 비밀번호가 일치하지 않습니다.' });
      return;
    }
    const pwErr = validatePassword(newPassword, currentUser.email);
    if (pwErr) {
      await saveStore(store);
      sendJson(400, { error: pwErr });
      return;
    }
    if (newPassword !== newPasswordConfirm) {
      await saveStore(store);
      sendJson(400, { error: '새 비밀번호와 비밀번호 확인이 일치하지 않습니다.' });
      return;
    }

    currentUser.passwordHash = hashPassword(newPassword);
    currentUser.updatedAt = nowUtcIso();
    const rotated = rotateSession(res, store, sid, currentUser.id);
    const payload = {
      ...buildMePayload(store, rotated.sess),
      ok: true,
      message: '비밀번호가 안전하게 변경되었습니다.',
    };
    await saveStore(store);
    sendJson(200, payload);
    return;
  }

  if (action === 'delete_account') {
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const confirmText = String(body.confirmText ?? '').trim();

    if (!currentPassword) {
      await saveStore(store);
      sendJson(400, { error: '본인 확인을 위해 현재 비밀번호를 입력해 주세요.' });
      return;
    }
    if (confirmText !== '탈퇴' && confirmText.toUpperCase() !== 'DELETE') {
      await saveStore(store);
      sendJson(400, { error: '확인 문구로 "탈퇴" 또는 "DELETE"를 입력해 주세요.' });
      return;
    }
    if (!verifyPassword(currentPassword, currentUser.passwordHash)) {
      await saveStore(store);
      sendJson(400, { error: '현재 비밀번호가 일치하지 않습니다.' });
      return;
    }

    const deletedUserId = currentUser.id;
    if (typeof options.onDeleteUserData === 'function') {
      await options.onDeleteUserData(deletedUserId);
    }

    store.users = store.users.filter((u) => u.id !== deletedUserId);
    store.resets = store.resets.filter((r) => r.userId !== deletedUserId);
    delete store.attempts[`login:${currentUser.email}`];

    const rotated = rotateSession(res, store, sid, null);
    const payload = {
      ...buildMePayload(store, rotated.sess),
      ok: true,
      deleted: true,
      cleanedApps: ['lotto'],
      message: '계정과 저장된 모든 개인 데이터가 영구 삭제되었습니다.',
    };
    await saveStore(store);
    sendJson(200, payload);
    return;
  }

  if (action === 'admin_set_premium') {
    const check = requireDevAdmin(store, sess);
    if (!check.ok) {
      await saveStore(store);
      sendJson(check.status, check.body);
      return;
    }
    const targetId = Number(body.userId) || 0;
    const targetUser = store.users.find((u) => u.id === targetId);
    if (!targetUser) {
      await saveStore(store);
      sendJson(404, { error: '대상 회원을 찾을 수 없습니다.' });
      return;
    }
    targetUser.isPremium = Boolean(body.isPremium);
    targetUser.updatedAt = nowUtcIso();
    await saveStore(store);
    sendJson(200, {
      ok: true,
      userId: targetUser.id,
      email: targetUser.email,
      isPremium: targetUser.isPremium,
    });
    return;
  }

  await saveStore(store);
  sendJson(404, { error: `알 수 없는 인증 요청입니다: ${action}` });
}
