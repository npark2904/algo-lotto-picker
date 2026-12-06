import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDevAuthenticatedUser, handleDevAuthRequest } from './authMockService.mjs';
import { fetchNistPhysicalEntropy } from './entropyService.mjs';
import {
  deleteUserStateForUser,
  readDrawsCache,
  readUserStateForUser,
  syncDraws,
  writeUserStateForUser,
} from './lottoService.mjs';
import {
  deleteP720UserStateForUser,
  readP720DrawsCache,
  readP720UserStateForUser,
  syncP720Draws,
  writeP720UserStateForUser,
} from './p720Service.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_AUTH_UI_DIR = path.resolve(__dirname, '..', '..', 'dothome-auth', 'src', 'html', 'auth');
const SHARED_AUTH_STATIC_FILES = {
  '/auth/auth-ui.js': { file: 'auth-ui.js', contentType: 'application/javascript; charset=utf-8' },
  '/auth/auth-ui.css': { file: 'auth-ui.css', contentType: 'text/css; charset=utf-8' },
};

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function verifyCsrf(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string' || !expected || !provided) {
    return false;
  }
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Shared Node Connect middleware for /auth/api.php and /lotto/api/index.php in Vite dev mode.
 * Returns true if the request was handled, false otherwise.
 */
export async function handleApiRequest(req, res) {
  const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
  const urlPath = urlObj.pathname;

  if ((req.method || 'GET').toUpperCase() === 'GET' && SHARED_AUTH_STATIC_FILES[urlPath]) {
    const entry = SHARED_AUTH_STATIC_FILES[urlPath];
    try {
      const content = await fs.readFile(path.join(SHARED_AUTH_UI_DIR, entry.file), 'utf8');
      res.statusCode = 200;
      res.setHeader('Content-Type', entry.contentType);
      res.setHeader('Cache-Control', 'no-store');
      res.end(content);
      return true;
    } catch {
      return false;
    }
  }

  if (urlPath === '/auth/api.php') {
    try {
      await handleDevAuthRequest(req, res, {
        readBody,
        onDeleteUserData: async (userId) => {
          await Promise.all([deleteUserStateForUser(userId), deleteP720UserStateForUser(userId)]);
        },
      });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Internal auth error',
      });
    }
    return true;
  }

  const isLottoApi = urlPath === '/lotto/api/index.php' || urlPath === '/lotto/api/';
  const isP720Api = urlPath === '/720pgc/api/index.php' || urlPath === '/720pgc/api/';
  if (!isLottoApi && !isP720Api) {
    return false;
  }

  const appName = isP720Api ? '720PGC' : 'LottoPGC';
  const readAppDraws = isP720Api ? readP720DrawsCache : readDrawsCache;
  const syncAppDraws = isP720Api ? syncP720Draws : syncDraws;
  const readAppUserState = isP720Api ? readP720UserStateForUser : readUserStateForUser;
  const writeAppUserState = isP720Api ? writeP720UserStateForUser : writeUserStateForUser;

  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'POST') {
    sendJson(res, 405, { error: 'GET/POST 메서드만 허용됩니다.' });
    return true;
  }

  const action = (urlObj.searchParams.get('action') || '').trim();

  try {
    if (method === 'GET' && (action === 'health' || action === '')) {
      sendJson(res, 200, { ok: true, app: appName });
      return true;
    }

    if (method === 'GET' && action === 'draws') {
      const data = await readAppDraws();
      sendJson(res, 200, data);
      return true;
    }

    if (method === 'POST' && action === 'sync') {
      const data = await syncAppDraws();
      sendJson(res, 200, data);
      return true;
    }

    if (method === 'GET' && action === 'entropy') {
      const auth = await getDevAuthenticatedUser(req);
      if (!auth) {
        sendJson(res, 401, {
          error: '로그인이 필요한 기능입니다.',
          authRequired: true,
          authenticated: false,
        });
        return true;
      }
      const entropy = await fetchNistPhysicalEntropy();
      sendJson(res, 200, entropy);
      return true;
    }

    if (method === 'GET' && action === 'user-state') {
      const auth = await getDevAuthenticatedUser(req);
      if (!auth) {
        sendJson(res, 401, {
          error: '로그인이 필요한 기능입니다.',
          authRequired: true,
          authenticated: false,
        });
        return true;
      }
      const state = await readAppUserState(auth.user.id);
      sendJson(res, 200, state);
      return true;
    }

    if (method === 'POST' && action === 'user-state') {
      const auth = await getDevAuthenticatedUser(req);
      if (!auth) {
        sendJson(res, 401, {
          error: '로그인이 필요한 기능입니다.',
          authRequired: true,
          authenticated: false,
        });
        return true;
      }
      const csrfProvided = String(req.headers['x-csrf-token'] || '');
      if (!verifyCsrf(auth.csrfToken, csrfProvided)) {
        sendJson(res, 403, {
          error: '보안 토큰(CSRF)이 만료되었거나 올바르지 않습니다. 페이지를 새로고침해 주세요.',
        });
        return true;
      }
      const body = await readBody(req);
      const saved = await writeAppUserState(auth.user.id, body);
      sendJson(res, 200, saved);
      return true;
    }

    sendJson(res, 404, { error: `Unknown API action: ${action}` });
    return true;
  } catch (err) {
    const status = typeof err?.statusCode === 'number' ? err.statusCode : 500;
    sendJson(res, status, {
      error: err instanceof Error ? err.message : 'Internal server error',
      ...(typeof err?.retryAfterSec === 'number' ? { retryAfterSec: err.retryAfterSec } : {}),
    });
    return true;
  }
}
