/**
 * In-browser demo backend (GitHub Pages build only).
 *
 * Runs the real server code (server/router.ts) inside the page, on PGlite — a full PostgreSQL
 * compiled to WebAssembly — seeded with SIMULATED data and kept in this browser's own storage.
 * Requests the app makes to /api/... are answered here instead of by a server. Nothing leaves
 * the visitor's browser; there is no real business data in this mode.
 */
import { Buffer } from 'buffer';

type Handle = (req: Request) => Promise<Response>;
const STORE = 'idb://aliens-demo-v1';
let ready: Promise<Handle> | null = null;

export const isDemoBackend = () => import.meta.env.VITE_DEMO_BACKEND === 'true';

async function boot(onStep: (s: string) => void): Promise<Handle> {
  const g = globalThis as unknown as { Buffer?: unknown; process?: { env: Record<string, string> } };
  g.Buffer ??= Buffer;
  // APP_ORIGIN: client approval links point at this site (…/ink/c/<token>).
  g.process ??= { env: { APP_ENV: 'demo', CALENDAR_MODE: 'sim', ZOHO_MODE: 'simulator', AI_PROVIDERS: '', APP_ORIGIN: `${location.origin}${import.meta.env.BASE_URL}`.replace(/\/$/, '') } };
  onStep('Starting the demo database…');
  const { connectPglite, migrate } = await import('../../server/db');
  const files = Object.entries(import.meta.glob('../../db/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>).map(([path, sql]) => ({
    name: path.split('/').pop()!,
    sql,
  }));
  // Relaxed durability: browser storage is written in the background, not after every query.
  const db = await connectPglite(STORE, { relaxedDurability: true });
  await migrate(db, { stubSupabaseAuth: true, files });
  const seeded = (await db.query<{ n: number }>(`select count(*)::int n from studios`))[0].n > 0;
  if (!seeded) {
    onStep('Creating simulated studios, artists and designs (first visit only)…');
    const { seedSimulated, seedCrmSimulator } = await import('../../server/seed');
    await seedSimulated(db, { designs: 240 });
    await seedCrmSimulator(db);
    const { SimulatorAdapter } = await import('../../server/zoho/adapter');
    const { syncCrm } = await import('../../server/zoho/sync');
    await syncCrm(db, new SimulatorAdapter(db));
    await db.query(`insert into stations select code, s, true from studios, unnest(array['S1','S2','S3']) s on conflict do nothing`);
  }
  onStep('Checking what needs attention…');
  const { refreshActions } = await import('../../server/actions');
  await refreshActions(db).catch(() => undefined);
  const { handle } = await import('../../server/router');
  return (req) => handle(req, { db });
}

/** Routes the app's /api/ requests to the in-page backend. Call once, before the app renders. */
export function installDemoApi(onStep: (s: string) => void = () => undefined) {
  const base = `${import.meta.env.BASE_URL}api/`;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(raw, location.origin);
    const path = u.pathname;
    if (u.origin !== location.origin || !path.startsWith(base)) return realFetch(input, init);
    if (path.startsWith(`${base}assist`))
      return new Response(JSON.stringify({ error: 'AI reply drafts need the hosted server; they are not part of the browser demo.' }), { status: 503, headers: { 'content-type': 'application/json' } });
    ready ??= boot(onStep);
    const handle = await ready;
    const req = new Request(`http://demo${path.slice(import.meta.env.BASE_URL.length - 1)}${u.search}`, {
      method: init?.method ?? 'GET',
      headers: init?.headers,
      body: init?.body,
    });
    return handle(req);
  };
  ready = boot(onStep);
  return ready;
}

/** Deletes this browser's demo data; the next load seeds fresh simulated data. */
export async function resetDemoData() {
  await new Promise<void>((res) => {
    const r = indexedDB.deleteDatabase('/pglite/aliens-demo-v1');
    r.onsuccess = r.onerror = r.onblocked = () => res();
  });
  location.reload();
}
