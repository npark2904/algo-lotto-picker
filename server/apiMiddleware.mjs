import { fetchNistPhysicalEntropy } from './entropyService.mjs';
import {
  readDrawsCache,
  readUserState,
  syncDraws,
  writeUserState,
} from './lottoService.mjs';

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

/**
 * Shared Node HTTP / Connect middleware for /api/* routes.
 * Returns true if the request was handled, false otherwise.
 */
export async function handleApiRequest(req, res, options = {}) {
  const urlPath = (req.url || '').split('?')[0];
  if (!urlPath.startsWith('/api/')) {
    return false;
  }

  try {
    if (req.method === 'GET' && urlPath === '/api/health') {
      sendJson(res, 200, { ok: true, app: 'LottoPGC' });
      return true;
    }

    if (req.method === 'GET' && urlPath === '/api/entropy') {
      const entropy = await fetchNistPhysicalEntropy();
      sendJson(res, 200, entropy);
      return true;
    }

    if (req.method === 'GET' && urlPath === '/api/draws') {
      const data = await readDrawsCache();
      sendJson(res, 200, data);
      return true;
    }

    if (req.method === 'POST' && urlPath === '/api/sync') {
      const data = await syncDraws();
      sendJson(res, 200, data);
      return true;
    }

    if (req.method === 'GET' && urlPath === '/api/user-state') {
      const state = await readUserState();
      sendJson(res, 200, state);
      return true;
    }

    if (req.method === 'PUT' && urlPath === '/api/user-state') {
      const body = await readBody(req);
      const saved = await writeUserState(body);
      sendJson(res, 200, saved);
      return true;
    }

    if (req.method === 'POST' && urlPath === '/api/heartbeat') {
      if (typeof options.onHeartbeat === 'function') {
        options.onHeartbeat();
      }
      sendJson(res, 200, { ok: true });
      return true;
    }

    sendJson(res, 404, { error: `Unknown API route: ${urlPath}` });
    return true;
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Internal server error',
    });
    return true;
  }
}
