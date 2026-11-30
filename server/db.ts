/**
 * Database access. One small interface, two engines:
 *   - production / staging: PostgreSQL (Supabase) through DATABASE_URL, using `postgres`
 *   - development and tests: PGlite, an in-process PostgreSQL, seeded with simulated data
 * Server-side only: DATABASE_URL never reaches the browser.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  kind: 'postgres' | 'pglite';
  /** Releases connections (tests and scripts). */
  close?: () => Promise<void>;
}

const MIGRATIONS_DIR = fileURLToPath(new URL('../db/migrations/', import.meta.url));

/** Applies db/migrations/*.sql in order, once each, recorded in schema_migrations. */
/** `files` is used where there is no file system (the in-browser demo); otherwise db/migrations is read. */
export async function migrate(db: Db, opts: { stubSupabaseAuth?: boolean; files?: { name: string; sql: string }[] } = {}) {
  if (opts.stubSupabaseAuth) {
    await db.query(`create schema if not exists auth`);
    await db.query(`create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('app.jwt', true), ''), '{}')::jsonb $$`);
  }
  await db.query(`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`);
  const done = new Set((await db.query<{ name: string }>(`select name from schema_migrations`)).map((r) => r.name));
  const applied: string[] = [];
  const files = opts.files ?? readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).map((name) => ({ name, sql: readFileSync(MIGRATIONS_DIR + name, 'utf8') }));
  for (const { name, sql } of [...files].sort((a, b) => a.name.localeCompare(b.name))) {
    if (done.has(name)) continue;
    await db.tx(async (t) => {
      await t.query(sql);
      await t.query(`insert into schema_migrations(name) values ($1)`, [name]);
    });
    applied.push(name);
  }
  return applied;
}

export async function connectPostgres(url: string): Promise<Db> {
  const { default: postgres } = await import('postgres');
  // JSON/JSONB parameters: our code passes JSON text (JSON.stringify); send it as-is. The
  // driver's default would JSON-encode it again and store a quoted string instead of an object.
  const jsonText = (x: unknown) => (typeof x === 'string' ? x : JSON.stringify(x));
  const sql = postgres(url, {
    max: 5,
    idle_timeout: 20,
    prepare: false,
    ssl: url.includes('localhost') ? false : 'require',
    types: {
      json: { to: 114, from: [114], serialize: jsonText, parse: (x: string) => JSON.parse(x) },
      jsonb: { to: 3802, from: [3802], serialize: jsonText, parse: (x: string) => JSON.parse(x) },
    },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Conn = { unsafe: (q: string, p?: any[]) => Promise<any>; begin?: (fn: (t: any) => Promise<any>) => Promise<any> };
  const wrap = (s: Conn): Db => ({
    kind: 'postgres',
    async query(text, params = []) {
      // Multi-statement migrations have no params: run them as a simple query.
      const r = params.length ? await s.unsafe(text, params) : await s.unsafe(text);
      return r as never;
    },
    async tx(fn) {
      if (s.begin) return (await s.begin((t: Conn) => fn(wrap(t)))) as never;
      return fn(wrap(s));
    },
  });
  return Object.assign(wrap(sql as unknown as Conn), { close: () => sql.end({ timeout: 5 }) });
}

export async function connectPglite(dataDir?: string, opts: { relaxedDurability?: boolean } = {}): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { btree_gist } = await import('@electric-sql/pglite/contrib/btree_gist');
  const pg = new PGlite({ dataDir, extensions: { btree_gist }, relaxedDurability: opts.relaxedDurability });
  type Q = { query: typeof pg.query; exec: typeof pg.exec };
  const wrap = (c: Q): Db => ({
    kind: 'pglite',
    async query(text, params = []) {
      if (!params.length && text.includes(';')) {
        const res = await c.exec(text);
        return (res.at(-1)?.rows ?? []) as never;
      }
      return (await c.query(text, params)).rows as never;
    },
    async tx(fn) {
      if (c === pg) return pg.transaction((t) => fn(wrap(t as unknown as Q)));
      return fn(wrap(c));
    },
  });
  return wrap(pg);
}

let shared: Promise<Db> | null = null;

/**
 * The app's database. DATABASE_URL set → PostgreSQL. Otherwise, outside production, an
 * in-memory PGlite seeded with simulated data so every screen can be developed and tested.
 */
export function getDb(): Promise<Db> {
  shared ??= (async () => {
    const url = process.env.DATABASE_URL;
    if (url) return connectPostgres(url);
    if (isProduction()) throw Object.assign(new Error('Database is not configured (DATABASE_URL).'), { status: 503 });
    const db = await connectPglite();
    await migrate(db, { stubSupabaseAuth: true });
    const { seedSimulated, seedCrmSimulator } = await import('./seed');
    await seedSimulated(db);
    await seedCrmSimulator(db);
    const { SimulatorAdapter } = await import('./zoho/adapter');
    const { syncCrm } = await import('./zoho/sync');
    await syncCrm(db, new SimulatorAdapter(db));
    return db;
  })();
  shared.catch(() => (shared = null));
  return shared;
}

export const isProduction = () => process.env.VERCEL_ENV === 'production' || process.env.APP_ENV === 'production';
