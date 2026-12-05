import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { handleApiRequest } from './server/apiMiddleware.mjs';

function lottoApiPlugin() {
  return {
    name: 'lotto-api-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const handled = await handleApiRequest(req, res);
        if (!handled) {
          next();
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), lottoApiPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
});
