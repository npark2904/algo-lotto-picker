import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { handleApiRequest } from './server/apiMiddleware.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_720_DIR = path.resolve(__dirname, 'public-720pgc');

const MIME_BY_EXT = {
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

// 휴대폰 실기기 확인용(DEV_NO_HMR=1). 개발 서버 클라이언트는 연결이 끊겼다가 돌아오면
// (다른 앱에 갔다 오면 끊긴다) 페이지를 새로고침한다. 그 새로고침 호출만 끈다.
// 개발 서버에서만 동작하고 운영 빌드에는 영향이 없다.
function devNoAutoReloadPlugin() {
  return {
    name: 'dev-no-auto-reload',
    apply: 'serve',
    transform(code, id) {
      if (!id.replace(/\\/g, '/').endsWith('vite/dist/client/client.mjs')) return null;
      return { code: code.split('location.reload()').join('void 0'), map: null };
    },
  };
}

function dualAppMiddlewarePlugin() {
  return {
    name: 'dual-lotto-p720-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
        const pathname = urlObj.pathname;

        if (req.method === 'GET' && (pathname === '/' || pathname === '')) {
          res.statusCode = 302;
          res.setHeader('Location', '/lotto/');
          res.end();
          return;
        }

        if (req.method === 'GET' && pathname === '/720pgc') {
          res.statusCode = 302;
          res.setHeader('Location', '/720pgc/');
          res.end();
          return;
        }

        const handled = await handleApiRequest(req, res);
        if (handled) return;

        // Serve public-720pgc static files under /720pgc/*
        if (req.method === 'GET' && pathname.startsWith('/720pgc/')) {
          const rel = pathname.slice('/720pgc/'.length);
          if (rel && !rel.includes('..') && !rel.startsWith('src/') && !rel.startsWith('@')) {
            const candidate = path.join(PUBLIC_720_DIR, rel);
            try {
              const stat = await fs.stat(candidate);
              if (stat.isFile()) {
                const ext = path.extname(candidate).toLowerCase();
                const content = await fs.readFile(candidate);
                res.statusCode = 200;
                res.setHeader('Content-Type', MIME_BY_EXT[ext] || 'application/octet-stream');
                res.end(content);
                return;
              }
            } catch {
              // fall through
            }
          }
        }

        // Serve 720pgc.html for /720pgc/ or /720pgc/index.html in dev mode
        if (
          req.method === 'GET' &&
          (pathname === '/720pgc/' || pathname === '/720pgc/index.html')
        ) {
          try {
            const htmlPath = path.resolve(__dirname, '720pgc.html');
            const rawHtml = await fs.readFile(htmlPath, 'utf8');
            const transformed = (await server.transformIndexHtml(req.url || '/720pgc/', rawHtml)).replaceAll(
              '"/lotto/720pgc/',
              '"/720pgc/',
            );
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(transformed);
            return;
          } catch (err) {
            next(err);
            return;
          }
        }

        next();
      });
    },
  };
}

function normalize720EntryHtmlPlugin(outDir) {
  return {
    name: 'normalize-720pgc-entry-html',
    async closeBundle() {
      const srcHtml = path.resolve(__dirname, outDir, '720pgc.html');
      const destHtml = path.resolve(__dirname, outDir, 'index.html');
      try {
        await fs.access(srcHtml);
        await fs.rename(srcHtml, destHtml);
      } catch {
        // ignore if not building 720pgc target
      }
    },
  };
}

export default defineConfig(() => {
  const target = process.env.APP_TARGET === '720pgc' ? '720pgc' : 'lotto';
  const is720 = target === '720pgc';
  const outDir = is720
    ? 'dist/720pgc'
    : process.env.APP_TARGET === 'lotto'
      ? 'dist/lotto'
      : 'dist';

  return {
    base: is720 ? '/720pgc/' : '/lotto/',
    publicDir: is720 ? 'public-720pgc' : 'public',
    plugins: [
      react(),
      dualAppMiddlewarePlugin(),
      ...(process.env.DEV_NO_HMR === '1' ? [devNoAutoReloadPlugin()] : []),
      ...(is720 ? [normalize720EntryHtmlPlugin(outDir)] : []),
    ],
    build: {
      outDir,
      emptyOutDir: true,
      rollupOptions: is720
        ? {
            input: {
              index: path.resolve(__dirname, '720pgc.html'),
            },
          }
        : undefined,
    },
    optimizeDeps: {
      entries: ['index.html', '720pgc.html'],
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
    },
  };
});
