/**
 * A fresh, migrated test database per suite.
 *   TEST_DATABASE_URL set   → a new database on that real PostgreSQL server (CI and local)
 *   otherwise               → in-memory PGlite
 */
import { randomBytes } from 'node:crypto';
import { connectPglite, connectPostgres, migrate, type Db } from '../../server/db';

export const usingPostgres = () => !!process.env.TEST_DATABASE_URL;

export async function freshDb(): Promise<Db & { url?: string }> {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) {
    const db = await connectPglite();
    await migrate(db, { stubSupabaseAuth: true });
    return db;
  }
  const admin = await connectPostgres(base);
  // Sweep test databases left by earlier runs (older than 20 minutes), so they never pile up.
  const old = await admin.query<{ datname: string }>(`select datname from pg_database where datname ~ '^t_[0-9]+_'`);
  for (const o of old) if (Date.now() - Number(o.datname.split('_')[1]) * 1000 > 20 * 60_000) await admin.query(`drop database if exists ${o.datname} with (force)`).catch(() => {});
  const name = `t_${Math.floor(Date.now() / 1000)}_${randomBytes(4).toString('hex')}`;
  await admin.query(`create database ${name}`);
  const url = base.replace(/\/[^/?]*(\?|$)/, `/${name}$1`);
  const db = await connectPostgres(url);
  await migrate(db, { stubSupabaseAuth: true });
  await admin.close?.();
  return Object.assign(db, { url });
}
