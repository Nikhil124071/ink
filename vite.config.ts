import { defineConfig, type Plugin, type ViteDevServer, type PreviewServer } from 'vite';
import react from '@vitejs/plugin-react';
import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Local API: serves /api/* with the same router Vercel uses, on an in-memory PostgreSQL
 * seeded with SIMULATED data. Lets every screen be built and tested without accounts.
 * Production never uses this (Vercel runs api/ directly with DATABASE_URL).
 */
function localApi(): Plugin {
  const attach = (server: ViteDevServer | PreviewServer, load: () => Promise<{ handle: (r: Request) => Promise<Response> }>) => {
    server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
      if (!req.url?.startsWith('/api/') || req.url.startsWith('/api/assist')) return next();
      try {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
        const request = new Request(`http://localhost${req.url}`, {
          method: req.method,
          headers,
          body: ['GET', 'HEAD'].includes(req.method ?? 'GET') ? undefined : Buffer.concat(chunks),
        });
        const { handle } = await load();
        const response = await handle(request);
        res.statusCode = response.status;
        response.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch (e) {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: (e as Error).message }));
      }
    });
  };
  return {
    name: 'aliens-local-api',
    configureServer(server) {
      attach(server, () => server.ssrLoadModule('/server/router.ts') as never);
    },
    async configurePreviewServer(server) {
      // Preview (built app) gets the same API, loaded once through a Vite SSR loader.
      const { createServer } = await import('vite');
      const loader = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
      attach(server, () => loader.ssrLoadModule('/server/router.ts') as never);
    },
  };
}

// BASE_PATH is set when building for GitHub Pages (served at /<repo>/).
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), localApi()],
});
