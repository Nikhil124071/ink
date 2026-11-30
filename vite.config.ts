import { defineConfig, type Plugin, type ViteDevServer, type PreviewServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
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
// VITE_DEMO_BACKEND=true (GitHub Pages): the server code is bundled into the page and runs on an
// in-browser PostgreSQL. The few Node modules it imports are replaced by small browser stand-ins.
const demo = process.env.VITE_DEMO_BACKEND === 'true';
const shim = (f: string) => fileURLToPath(new URL(`./src/demo/shims/${f}`, import.meta.url));

export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), localApi()],
  resolve: demo ? { alias: { 'node:crypto': shim('crypto.ts'), 'node:fs': shim('fs.ts'), 'node:url': shim('url.ts'), postgres: shim('postgres.ts') } } : undefined,
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  build: { target: 'es2022' },
});
