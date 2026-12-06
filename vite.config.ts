import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { handleApiRequest } from './server/apiMiddleware.mjs';

function lottoApiPlugin() {
  return {
    name: 'lotto-api-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.method === 'GET' && (req.url === '/' || req.url === '')) {
          res.statusCode = 302;
          res.setHeader('Location', '/lotto/');
          res.end();
          return;
        }
        const handled = await handleApiRequest(req, res);
        if (!handled) {
          next();
        }
      });
    },
  };
}

export default defineConfig({
  base: '/lotto/',
  plugins: [react(), lottoApiPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
});
