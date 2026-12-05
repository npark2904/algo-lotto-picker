import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { handleApiRequest } from './apiMiddleware.mjs';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const PORT = Number(process.env.LOTTO_PORT || 4545);
const HOST = '127.0.0.1';
const APP_URL = `http://${HOST}:${PORT}`;

const args = new Set(process.argv.slice(2));
const OPEN_APP = args.has('--open-app');
const AUTO_EXIT = args.has('--auto-exit');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

let lastHeartbeatAt = 0;
let clientEverConnected = false;

function markHeartbeat() {
  clientEverConnected = true;
  lastHeartbeatAt = Date.now();
}

async function findBrowserExecutable() {
  const candidates = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
  ];

  for (const exe of candidates) {
    try {
      await fs.access(exe);
      return exe;
    } catch {
      // try next
    }
  }
  return null;
}

async function getPrimaryWorkArea() {
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        'Add-Type -AssemblyName System.Windows.Forms; $w = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea; Write-Output $w.X $w.Y $w.Width $w.Height',
      ],
      { timeout: 2500, windowsHide: true },
    );
    const parts = stdout.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      return { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
    }
  } catch {
    // Fallback to typical 1536x824 logical work area (1920x1080 @ 125% DPI)
  }
  return { x: 0, y: 0, width: 1536, height: 824 };
}

async function clearCachedWindowPlacement(profileDir) {
  const prefPath = path.join(profileDir, 'Default', 'Preferences');
  try {
    const raw = await fs.readFile(prefPath, 'utf8');
    const json = JSON.parse(raw);
    if (json?.browser) {
      delete json.browser.window_placement;
      delete json.browser.window_placement_popup;
      await fs.writeFile(prefPath, JSON.stringify(json), 'utf8');
    }
  } catch {
    // Preferences file does not exist yet
  }
}

async function launchAppWindow(url) {
  const browserPath = await findBrowserExecutable();
  if (browserPath) {
    const area = await getPrimaryWorkArea();
    const winW = Math.min(1160, Math.max(920, Math.round(area.width * 0.78)));
    const winH = Math.min(area.height, Math.min(920, Math.max(740, Math.round(area.height * 0.88) + 100)));
    const posX = area.x + Math.max(0, Math.round((area.width - winW) / 2));
    const posY = area.y + Math.max(0, Math.round((area.height - winH) / 2));

    const appProfileDir = path.join(ROOT_DIR, 'data', '.app-profile');
    await fs.mkdir(appProfileDir, { recursive: true });
    await clearCachedWindowPlacement(appProfileDir);

    const child = spawn(
      browserPath,
      [
        `--app=${url}`,
        `--user-data-dir=${appProfileDir}`,
        `--window-size=${winW},${winH}`,
        `--window-position=${posX},${posY}`,
        '--no-first-run',
        '--no-default-browser-check',
      ],
      {
        detached: true,
        stdio: 'ignore',
      },
    );
    child.unref();
    return;
  }
  // Fallback to default shell opener
  const opener = spawn('cmd', ['/c', 'start', '', url], {
    detached: true,
    stdio: 'ignore',
  });
  opener.unref();
}

async function checkExistingServer() {
  try {
    const res = await fetch(`${APP_URL}/api/health`, { signal: AbortSignal.timeout(1200) });
    if (res.ok) {
      const json = await res.json();
      return json?.app === 'LottoPGC';
    }
  } catch {
    return false;
  }
  return false;
}

async function serveStatic(req, res) {
  const rawPath = (req.url || '/').split('?')[0];
  let relPath = rawPath === '/' ? 'index.html' : rawPath.replace(/^\/+/, '');
  relPath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(DIST_DIR, relPath);

  try {
    const stat = await fs.stat(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
    }
  } catch {
    filePath = path.join(DIST_DIR, 'index.html');
  }

  try {
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('dist/index.html not found. Run "npm.cmd run build" first.');
  }
}

async function main() {
  if (await checkExistingServer()) {
    console.log(`LottoPGC server already running at ${APP_URL}`);
    if (OPEN_APP) {
      await launchAppWindow(APP_URL);
    }
    return;
  }

  const server = http.createServer(async (req, res) => {
    const handled = await handleApiRequest(req, res, { onHeartbeat: markHeartbeat });
    if (handled) return;
    await serveStatic(req, res);
  });

  server.listen(PORT, HOST, async () => {
    console.log(`LottoPGC server listening at ${APP_URL}`);
    if (OPEN_APP) {
      await launchAppWindow(APP_URL);
    }
  });

  if (AUTO_EXIT) {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      if (!clientEverConnected && now - startedAt > 45000) {
        clearInterval(timer);
        server.close(() => process.exit(0));
      } else if (clientEverConnected && now - lastHeartbeatAt > 12000) {
        clearInterval(timer);
        server.close(() => process.exit(0));
      }
    }, 3000);
    timer.unref();
  }
}

main();
