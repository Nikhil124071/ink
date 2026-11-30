/**
 * Checks that need a real PostgreSQL server (run when TEST_DATABASE_URL is set; CI sets it):
 * concurrency, row-level security as a non-superuser, backup and restore, database outage.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { connectPostgres, type Db } from '../server/db';
import { handle } from '../server/router';
import { seedSimulated } from '../server/seed';
import { freshDb, usingPostgres } from './helpers/db';

const run = usingPostgres() ? describe : describe.skip;
let db: Db & { url?: string };

const call = async (who: string, method: string, path: string, body?: unknown, d: Db = db) => {
  const res = await handle(new Request(`http://local${path}`, { method, headers: { 'content-type': 'application/json', 'x-dev-user': `${who}@sim.aliens.test` }, body: body === undefined ? undefined : JSON.stringify(body) }), { db: d });
  return { status: res.status, body: await res.json() };
};
let k = 0;
const design = () => ({ studioCode: 'SIM01', clientName: 'Sim PG', brief: 'Mandala on the forearm, fine line, medium size.', category: 'Mandala', complexity: 'medium', tattooValue: 20000, advanceReceived: 5000, requestKey: `pg-${Date.now()}-${++k}` });

run('real PostgreSQL', () => {
  beforeAll(async () => {
    db = await freshDb();
    await seedSimulated(db, { designs: 60 });
  }, 120_000);

  it('two managers assigning the same design at once: exactly one wins', async () => {
    const d = (await call('sm', 'POST', '/api/designs', design())).body.design;
    const recs = (await call('sm', 'GET', `/api/designs/${d.id}/recommendations`)).body.recommendations;
    const [a, b] = recs.filter((r: { eligible: boolean }) => r.eligible);
    const results = await Promise.all([
      call('sm', 'POST', `/api/designs/${d.id}/assign`, { artistId: a.artistId, reason: 'race A' }),
      call('designops', 'POST', `/api/designs/${d.id}/assign`, { artistId: b.artistId, reason: 'race B' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const n = await db.query<{ n: number }>(`select count(*)::int n from allocations where design_id = $1`, [d.id]);
    expect(n[0].n).toBe(1);
  });

  it('ten identical design requests at once create one design', async () => {
    const body = design();
    const rs = await Promise.all(Array.from({ length: 10 }, () => call('ces', 'POST', '/api/designs', body)));
    const ids = new Set(rs.filter((r) => r.status < 300).map((r) => r.body.design.id));
    expect(ids.size).toBe(1);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 201]);
  });

  it('five reservations of the same slot at once: exactly one wins, four get a clear conflict', async () => {
    const d = (await call('sm', 'POST', '/api/designs', design())).body.design;
    const a = (await db.query<{ id: string; weekly_off: string[] }>(`select id, weekly_off from artists where studio_code = 'SIM01' order by id limit 1`))[0];
    const { addDays, weekdayOf } = await import('../src/core/reversePlan');
    let day = addDays(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10), 20);
    while (a.weekly_off.includes(weekdayOf(day))) day = addDays(day, 1);
    const rs = await Promise.all(
      Array.from({ length: 5 }, (_, i) => call('sm', 'POST', '/api/appointments', { designId: d.id, artistId: a.id, date: day, start: '11:00', end: '13:00', idempotencyKey: `race-${Date.now()}-${i}` })),
    );
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
  });

  it('JSON columns store objects, not double-encoded strings (audit, quality, CRM)', async () => {
    await call('sm', 'POST', '/api/designs', design());
    const r = await db.query<{ t: string }>(`select distinct jsonb_typeof(detail) as t from audit_log where detail is not null`);
    expect(r.map((x) => x.t)).toEqual(['object']);
  });

  it('row-level security: a non-superuser database role sees only its studio', async () => {
    await db.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'app_reader') then create role app_reader nologin; end if; end $$`);
    await db.query(`grant usage on schema public, auth to app_reader; grant select on all tables in schema public to app_reader; grant execute on all functions in schema auth, public to app_reader`);
    const rows = await db.tx(async (t) => {
      await t.query(`set local role app_reader`);
      await t.query(`select set_config('app.jwt', '{"email":"sm@sim.aliens.test"}', true)`);
      return t.query<{ studio_code: string }>(`select distinct studio_code from designs`);
    });
    expect(rows.map((r) => r.studio_code)).toEqual(['SIM01']);
    const none = await db.tx(async (t) => {
      await t.query(`set local role app_reader`);
      await t.query(`select set_config('app.jwt', '{"email":"stranger@example.com"}', true)`);
      return t.query(`select id from designs`);
    });
    expect(none).toHaveLength(0);
  });

  it('backup and restore: pg_dump then pg_restore reproduces every row', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aliens-backup-'));
    const file = join(dir, 'backup.dump');
    const bin = process.env.PG_BIN ?? '/usr/lib/postgresql/16/bin';
    execFileSync(`${bin}/pg_dump`, ['--format=custom', `--file=${file}`, db.url!]);
    const target = (await freshDb()) as Db & { url: string };
    // Restore into an empty database (drop the fresh schema first).
    await target.query(`drop schema public cascade; create schema public; drop schema auth cascade`);
    execFileSync(`${bin}/pg_restore`, ['--no-owner', `--dbname=${target.url}`, file]);
    const count = async (d: Db, t: string) => (await d.query<{ n: number }>(`select count(*)::int n from ${t}`))[0].n;
    for (const t of ['designs', 'artists', 'allocations', 'stage_history', 'audit_log', 'schema_migrations'])
      expect(await count(target, t)).toBe(await count(db, t));
  }, 60_000);

  it('database outage: the API answers with an error, it does not crash or hang', async () => {
    const dead = await connectPostgres('postgres://aliens@localhost:1/none');
    const r = await call('sm', 'GET', '/api/designs', undefined, dead);
    expect(r.status).toBe(500);
    expect(r.body.error).toBe('Something went wrong on the server.');
  }, 30_000);
});
