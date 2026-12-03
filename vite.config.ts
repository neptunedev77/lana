import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin, type ViteDevServer } from 'vite';

/**
 * Serves api/<name>.ts at /api/<name> during `npm run dev`, the way Vercel runs them in production:
 * each file exports GET/POST handlers that take a Web Request and return a Response.
 * With no Upstash env vars set, the handlers use an in-memory store.
 */
function devApi(): Plugin {
  return {
    name: 'lana-dev-api',
    apply: 'serve',
    configureServer(server: ViteDevServer) {
      // Relaxes per-IP limits: locally every request shares one address. Tests keep the real limits.
      if (!process.env.VITEST) process.env.LANA_DEV = '1';
      server.middlewares.use('/api', async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const name = url.pathname.replace(/^\/+|\/+$/g, '');
        if (!/^[a-z]+$/.test(name)) return next();
        try {
          const mod = (await server.ssrLoadModule(`/api/${name}.ts`)) as Record<string, (r: Request) => Promise<Response>>;
          const handler = mod[req.method ?? 'GET'];
          if (!handler) {
            res.statusCode = 405;
            return res.end();
          }
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
          const request = new Request(`http://${req.headers.host ?? 'localhost'}/api/${name}${url.search}`, {
            method: req.method,
            headers,
            body: chunks.length && req.method !== 'GET' ? Buffer.concat(chunks) : undefined,
          });
          const response = await handler(request);
          res.statusCode = response.status;
          response.headers.forEach((v, k) => {
            if (k !== 'set-cookie') res.setHeader(k, v);
          });
          const setCookies = response.headers.getSetCookie();
          if (setCookies.length) res.setHeader('set-cookie', setCookies);
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (e) {
          if ((e as { code?: string }).code === 'ERR_LOAD_URL') return next();
          server.config.logger.error(`[api/${name}] ${(e as Error).stack ?? e}`);
          res.statusCode = 500;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ error: 'server', message: 'Something went wrong' }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [devApi()],
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    // The game, plus the owner-only stats page at /admin.
    // eras.html: a preview-only page of era designs to pick from (removed once one is chosen).
    rollupOptions: { input: { main: 'index.html', admin: 'admin.html', eras: 'eras.html' } },
  },
  server: { host: true },
});
