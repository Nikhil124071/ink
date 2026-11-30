/**
 * API security and registry tests (directive §7, §40). Runs the real router against an
 * in-memory PostgreSQL seeded with simulated data and one test persona per role.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connectPglite, migrate, type Db } from '../server/db';
import { handle } from '../server/router';
import { seedSimulated } from '../server/seed';

let db: Db;
beforeAll(async () => {
  db = await connectPglite();
  await migrate(db, { stubSupabaseAuth: true });
  await seedSimulated(db, { designs: 150 });
}, 120_000);

afterEach(() => {
  delete process.env.APP_ENV;
});

async function call(who: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { 'content-type': 'application/json', ...headers };
  if (who) h['x-dev-user'] = `${who}@sim.aliens.test`;
  const res = await handle(new Request(`http://local${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), { db });
  return { status: res.status, body: await res.json() };
}

let n = 0;
const newDesign = (studioCode = 'SIM01', extra: Record<string, unknown> = {}) => ({
  studioCode,
  clientName: 'Sim Client Test',
  brief: 'Japanese koi sleeve with waves, black and grey.',
  category: 'Japanese',
  complexity: 'large',
  tattooValue: 62000,
  advanceReceived: 15000,
  requestKey: `test-key-${++n}-${Date.now()}`,
  ...extra,
});

describe('sign-in', () => {
  it('rejects calls with no sign-in', async () => {
    expect((await call(null, 'GET', '/api/designs')).status).toBe(401);
  });
  it('rejects people not registered as users', async () => {
    const r = await call('stranger', 'GET', '/api/designs');
    expect(r.status).toBe(403);
  });
  it('ignores the development persona header in production', async () => {
    process.env.APP_ENV = 'production';
    expect((await call('director', 'GET', '/api/designs')).status).toBe(401);
  });
  it('blocks revoked users immediately', async () => {
    await db.query(`update users set active = false where email = 'tl@sim.aliens.test'`);
    expect((await call('tl', 'GET', '/api/designs')).status).toBe(403);
    await db.query(`update users set active = true where email = 'tl@sim.aliens.test'`);
  });
});

describe('studio isolation', () => {
  it('studio manager lists only their studio', async () => {
    const r = await call('sm', 'GET', '/api/designs?limit=500');
    expect(r.status).toBe(200);
    expect(r.body.length).toBeGreaterThan(0);
    expect(r.body.every((d: { studioCode: string }) => d.studioCode === 'SIM01')).toBe(true);
  });
  it('studio manager cannot open another studio design (looks like not found)', async () => {
    const other = (await db.query<{ id: string }>(`select id from designs where studio_code = 'SIM02' limit 1`))[0].id;
    expect((await call('sm', 'GET', `/api/designs/${other}`)).status).toBe(404);
    expect((await call('sm', 'PATCH', `/api/designs/${other}`, { stage: 'cancelled', reason: 'x' })).status).toBe(404);
  });
  it('studio manager cannot create a design in another studio', async () => {
    expect((await call('sm', 'POST', '/api/designs', newDesign('SIM02'))).status).toBe(403);
  });
  it('cluster manager sees only their cluster', async () => {
    const r = await call('cm', 'GET', '/api/designs?limit=500');
    const studios = new Set(r.body.map((d: { studioCode: string }) => d.studioCode));
    expect([...studios].every((s) => ['SIM01', 'SIM04', 'SIM07', 'SIM10', 'SIM13'].includes(s as string))).toBe(true);
  });
});

describe('artist restrictions', () => {
  let mine: string;
  let theirs: string;
  beforeAll(async () => {
    // Give each test artist one design through the normal assignment API.
    mine = (await call('sm', 'POST', '/api/designs', newDesign())).body.design.id;
    theirs = (await call('sm', 'POST', '/api/designs', newDesign())).body.design.id;
    expect((await call('sm', 'POST', `/api/designs/${mine}/assign`, { artistId: 'SIM-A001', reason: 'Test setup' })).status).toBe(200);
    expect((await call('sm', 'POST', `/api/designs/${theirs}/assign`, { artistId: 'SIM-A002', reason: 'Test setup' })).status).toBe(200);
  });
  it('artist sees only designs assigned to them', async () => {
    const r = await call('artist', 'GET', '/api/designs?limit=500');
    expect(r.body.map((d: { id: string }) => d.id)).toContain(mine);
    expect(r.body.every((d: { artistId: string }) => d.artistId === 'SIM-A001')).toBe(true);
  });
  it("artist cannot open or change another artist's design", async () => {
    expect((await call('artist', 'GET', `/api/designs/${theirs}`)).status).toBe(404);
    expect((await call('artist', 'PATCH', `/api/designs/${theirs}`, { stage: 'briefing' })).status).toBe(404);
  });
  it('artist can move their own design forward', async () => {
    const r = await call('artist', 'PATCH', `/api/designs/${mine}`, { stage: 'in_progress' });
    expect(r.status).toBe(200);
    expect(r.body.stage).toBe('in_progress');
  });
  it('artist never receives financial fields', async () => {
    const r = await call('artist', 'GET', `/api/designs/${mine}`);
    expect(r.body.tattooValue).toBeUndefined();
    expect(r.body.balance).toBeUndefined();
    const s = await call('artist', 'GET', '/api/summary');
    expect(s.body.pendingRevenue).toBeUndefined();
  });
  it('artist cannot assign, create or archive', async () => {
    expect((await call('artist', 'POST', `/api/designs/${mine}/assign`, { artistId: 'SIM-A003', reason: 'x' })).status).toBe(403);
    expect((await call('artist', 'POST', '/api/designs', newDesign())).status).toBe(403);
    expect((await call('artist', 'DELETE', `/api/designs/${mine}`, { reason: 'x' })).status).toBe(403);
  });
});

describe('role limits', () => {
  it('CES can raise a request but not assign it', async () => {
    const r = await call('ces', 'POST', '/api/designs', newDesign('SIM02'));
    expect(r.status).toBe(201);
    expect((await call('ces', 'POST', `/api/designs/${r.body.design.id}/assign`, { artistId: 'SIM-A011' })).status).toBe(403);
  });
  it('revenue director can view everything but not create or assign', async () => {
    expect((await call('revenue', 'GET', '/api/summary')).body.pendingRevenue).toBeGreaterThan(0);
    expect((await call('revenue', 'POST', '/api/designs', newDesign())).status).toBe(403);
  });
  it('team leader cannot see money or assign', async () => {
    const d = (await call('tl', 'GET', '/api/designs')).body[0];
    expect(d.tattooValue).toBeUndefined();
    expect((await call('tl', 'GET', `/api/designs/${d.id}/recommendations`)).status).toBe(403);
  });
});

describe('design registry', () => {
  it('creates a design with ID, history and audit, visible on other screens', async () => {
    const r = await call('ces', 'POST', '/api/designs', newDesign());
    expect(r.status).toBe(201);
    const d = r.body.design;
    expect(d.id).toMatch(/^DS-\d+$/);
    expect(d.stage).toBe('request_raised');
    expect(d.stageHistory).toHaveLength(1);
    expect(d.dataSource).toBe('simulated');
    const seenBySm = await call('sm', 'GET', '/api/designs?unassigned=1&limit=500');
    expect(seenBySm.body.map((x: { id: string }) => x.id)).toContain(d.id);
    const a = await db.query(`select action, result from audit_log where target = $1`, [d.id]);
    expect(a).toEqual([{ action: 'design.create', result: 'ok' }]);
  });
  it('does not create a duplicate when the same request is sent twice', async () => {
    const body = newDesign();
    const one = await call('sm', 'POST', '/api/designs', body);
    const two = await call('sm', 'POST', '/api/designs', body);
    expect(one.status).toBe(201);
    expect(two.status).toBe(200);
    expect(two.body.design.id).toBe(one.body.design.id);
  });
  it('validates input', async () => {
    expect((await call('sm', 'POST', '/api/designs', newDesign('SIM01', { brief: 'short' }))).status).toBe(400);
    expect((await call('sm', 'POST', '/api/designs', newDesign('SIM01', { advanceReceived: 99999 }))).status).toBe(400);
  });
  it('recommends artists with reasons and requires a reason to override', async () => {
    const d = (await call('sm', 'POST', '/api/designs', newDesign())).body.design;
    const recs = await call('sm', 'GET', `/api/designs/${d.id}/recommendations`);
    expect(recs.body.recommendations.length).toBeGreaterThan(0);
    const top = recs.body.recommendations.find((x: { eligible: boolean }) => x.eligible);
    const other = recs.body.recommendations.find((x: { artistId: string }) => x.artistId !== top.artistId);
    expect((await call('sm', 'POST', `/api/designs/${d.id}/assign`, { artistId: other.artistId })).status).toBe(400);
    const ok = await call('sm', 'POST', `/api/designs/${d.id}/assign`, { artistId: top.artistId });
    expect(ok.status).toBe(200);
    expect(ok.body.stage).toBe('artist_assigned');
    expect(ok.body.assignmentHistory[0].kind).toBe('assigned');
  });
  it('refuses impossible stage jumps', async () => {
    const d = (await call('sm', 'POST', '/api/designs', newDesign())).body.design;
    expect((await call('sm', 'PATCH', `/api/designs/${d.id}`, { stage: 'tattoo_completed' })).status).toBe(400);
  });
  it('archives instead of deleting, with a reason', async () => {
    const d = (await call('sm', 'POST', '/api/designs', newDesign())).body.design;
    expect((await call('sm', 'DELETE', `/api/designs/${d.id}`, {})).status).toBe(400);
    expect((await call('sm', 'DELETE', `/api/designs/${d.id}`, { reason: 'Duplicate request' })).status).toBe(200);
    const list = await call('sm', 'GET', '/api/designs?limit=500');
    expect(list.body.map((x: { id: string }) => x.id)).not.toContain(d.id);
    expect((await db.query(`select count(*)::int n from designs where id = $1`, [d.id]))[0]).toEqual({ n: 1 });
  });
  it('summarises only what the caller may see', async () => {
    const all = (await call('director', 'GET', '/api/summary')).body;
    const sm = (await call('sm', 'GET', '/api/summary')).body;
    expect(all.activeDesigns).toBeGreaterThan(sm.activeDesigns);
    expect(sm.byStudio.map((s: { studioCode: string }) => s.studioCode)).toEqual(['SIM01']);
    expect(all.dataSource).toEqual(['simulated']);
  });
});
