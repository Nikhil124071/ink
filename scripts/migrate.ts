/**
 * Applies db/migrations to the database in DATABASE_URL. Each file runs once, in order,
 * inside a transaction, and is recorded in schema_migrations. Safe to run repeatedly.
 *   DATABASE_URL=... npm run db:migrate
 */
import { connectPostgres, migrate } from '../server/db';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL first.');
  process.exit(1);
}
const db = await connectPostgres(url);
const applied = await migrate(db);
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
process.exit(0);
