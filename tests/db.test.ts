/**
 * Runs db/migrations against an in-memory PostgreSQL (PGlite) and checks the rules
 * the database itself must enforce: no double-booking, studio isolation.
 */
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { readdirSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

const dir = new URL('../db/migrations/', import.meta.url);
let db: PGlite;

beforeAll(async () => {
  db = new PGlite({ extensions: { btree_gist } });
  // Supabase provides auth.jwt(); stub it with a Bengaluru studio manager.
  await db.exec(`create schema auth; create function auth.jwt() returns jsonb language sql as $$ select '{"email":"sm@example.com"}'::jsonb $$;`);
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) await db.exec(readFileSync(new URL(f, dir), 'utf8'));
  await db.exec(`
    insert into clusters values ('south','South','test');
    insert into studios(code,name,cluster_id,data_source) values ('BLR','Bengaluru','south','test'),('BOM','Mumbai',null,'test');
    insert into users(email,name,role,studio_codes) values ('sm@example.com','SM','studio_manager','{BLR}');
    insert into clients(id,display_name,data_source) values ('C1','Test client','test');
    insert into artists(id,name,studio_code,level,data_source) values ('A1','Test artist','BLR','senior','test');
    insert into designs(id,studio_code,client_id,category,complexity,data_source) values ('D1','BLR','C1','Japanese','large','test');
    insert into appointments(id,idempotency_key,studio_code,artist_id,design_id,client_id,starts_at,ends_at,state,data_source)
      values ('P1','k1','BLR','A1','D1','C1','2026-12-01 05:00+00','2026-12-01 09:00+00','confirmed','test');`);
}, 60_000);

const appt = (id: string, state: string) =>
  db.exec(`insert into appointments(id,idempotency_key,studio_code,artist_id,design_id,client_id,starts_at,ends_at,state,data_source)
    values ('${id}','k-${id}','BLR','A1','D1','C1','2026-12-01 08:00+00','2026-12-01 10:00+00','${state}','test')`);

describe('database schema', () => {
  it('creates the expected tables', async () => {
    const r = await db.query<{ n: number }>(`select count(*)::int n from information_schema.tables where table_schema='public'`);
    expect(r.rows[0].n).toBeGreaterThanOrEqual(30);
  });
  it('blocks double-booking an artist', async () => {
    await expect(appt('P2', 'confirmed')).rejects.toThrow(/no_artist_overlap/);
  });
  it('allows an overlapping proposal (not yet a booking)', async () => {
    await expect(appt('P3', 'proposed')).resolves.toBeDefined();
  });
  it('rejects duplicate idempotency keys', async () => {
    await expect(db.exec(`insert into appointments(id,idempotency_key,studio_code,artist_id,design_id,client_id,starts_at,ends_at,data_source)
      values ('P4','k1','BLR','A1','D1','C1','2026-12-02 05:00+00','2026-12-02 06:00+00','test')`)).rejects.toThrow(/idempotency_key/);
  });
  it('limits a studio manager to their own studio', async () => {
    const r = await db.query<{ code: string; v: boolean }>(`select code, can_see_studio(code) v from studios order by code`);
    expect(r.rows).toEqual([{ code: 'BLR', v: true }, { code: 'BOM', v: false }]);
  });
});
