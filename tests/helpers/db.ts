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
  const name = `t_${randomBytes(6).toString('hex')}`;
  await admin.query(`create database ${name}`);
  const url = base.replace(/\/[^/?]*(\?|$)/, `/${name}$1`);
  const db = await connectPostgres(url);
  await migrate(db, { stubSupabaseAuth: true });
  return Object.assign(db, { url });
}
