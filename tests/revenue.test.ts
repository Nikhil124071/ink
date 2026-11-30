/**
 * ARI: deterministic money, recovery, targets and the Zoho simulator boundary (§20–§23, §43).
 * Every figure is checked against hand-computable expectations; nothing is estimated.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../server/db';
import { handle } from '../server/router';
import { seedCrmSimulator, seedSimulated } from '../server/seed';
import { LiveAdapter, SimulatorAdapter } from '../server/zoho/adapter';
import { reconcile, syncCrm } from '../server/zoho/sync';
import { designMoney, monthPlan, recoveryCandidate, validateTargets } from '../src/core/revenue';
import { freshDb } from './helpers/db';

let db: Db;
const call = async (who: string, method: string, path: string, body?: unknown) => {
  const res = await handle(new Request(`http://local${path}`, { method, headers: { 'content-type': 'application/json', 'x-dev-user': `${who}@sim.aliens.test` }, body: body === undefined ? undefined : JSON.stringify(body) }), { db });
  return { status: res.status, body: await res.json() };
};

describe('money rules (pure)', () => {
  const base = { id: 'D', studioCode: 'S', booked: 50000, received: 15000, riskSignal: false, lastActivity: '2026-11-01T00:00:00Z', approvedNoAppointment: false };
  it('outstanding = booked − received; blocked only while in design; realised only once done', () => {
    expect(designMoney({ ...base, stage: 'in_progress' })).toMatchObject({ outstanding: 35000, blocked: 35000, realised: 0, atRisk: 0 });
    expect(designMoney({ ...base, stage: 'approved' })).toMatchObject({ outstanding: 35000, blocked: 0 });
    expect(designMoney({ ...base, stage: 'tattoo_completed', received: 50000 })).toMatchObject({ outstanding: 0, realised: 50000 });
    expect(designMoney({ ...base, stage: 'cancelled' })).toMatchObject({ booked: 0, outstanding: 0 });
  });
  it('recovery: approved without an appointment → offer a slot; probability falls with age', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    const fresh = recoveryCandidate({ ...base, stage: 'approved', approvedNoAppointment: true, lastActivity: '2026-11-28T00:00:00Z', clientName: 'X', overdue: false, waitingOn: 'studio_manager' }, now)!;
    const old = recoveryCandidate({ ...base, stage: 'approved', approvedNoAppointment: true, lastActivity: '2026-08-01T00:00:00Z', clientName: 'X', overdue: false, waitingOn: 'studio_manager' }, now)!;
    expect(fresh.action).toBe('Offer an appointment slot');
    expect(fresh.probability).toBe(0.85);
    expect(old.probability).toBeLessThan(fresh.probability);
    expect(old.ageBucket).toBe('90+ days');
  });
  it('M1–M5 plan: forecast from run-rate and confirmed bookings, gaps and required per day', () => {
    const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].map((day, i) => ({ day, targets: { M1: 100, M2: 120 }, actual: i < 2 ? 90 : 0, working: true }));
    const p = monthPlan(days, '2026-12-02', { '2026-12-04': 200 });
    expect(p.actual).toBe(180);
    expect(p.remainingWorkingDays).toBe(2);
    expect(p.forecast).toBe(180 + 90 + 200);
    expect(p.scenarios[0]).toMatchObject({ scenario: 'M1', monthTarget: 400, targetToDate: 200, gapToDate: 20, requiredPerDay: 110, forecastReaches: true });
    expect(p.scenarios[1]).toMatchObject({ scenario: 'M2', monthTarget: 480, forecastReaches: false }); // 470 < 480
    expect(p.highestReachable).toBe('M1');
  });
  it('target import validation mirrors the old Target_Log checks', () => {
    const v = validateTargets([{ studio: 'XXX', day: '2026-11-03', scenario: 'M9', target: -1 }], ['BLR'], '2026-12');
    expect(v.ok).toBe(false);
    expect(v.errors.join(' ')).toMatch(/Unknown studio.*outside 2026-12.*Unknown scenario.*Invalid target/);
  });
});

describe('Zoho simulator boundary', () => {
  beforeAll(async () => {
    db = await freshDb();
    await seedSimulated(db, { designs: 80 });
    await seedCrmSimulator(db);
  }, 120_000);

  it('live CRM cannot be reached: the live adapter refuses everything', () => {
    expect(() => new LiveAdapter().listModified()).toThrow(/not authorised/);
    expect(() => new LiveAdapter().upsert()).toThrow(/not authorised/);
  });
  it('sync applies simulator records idempotently with checkpoints; a re-run changes nothing', async () => {
    const sim = new SimulatorAdapter(db);
    const first = await syncCrm(db, sim, ['Potentials', 'Invoices', 'Payments'], 25);
    expect(first.Payments.status).toBe('ok');
    const paid = await db.query<{ n: number; s: string }>(`select count(*)::int n, sum(amount)::text s from payments`);
    const again = await syncCrm(db, sim);
    expect(again.Payments.applied).toBe(0);
    expect(await db.query(`select count(*)::int n, sum(amount)::text s from payments`)).toEqual(paid);
  });
  it('retries a transient CRM failure, and records a persistent one without losing the checkpoint', async () => {
    const sim = new SimulatorAdapter(db);
    sim.failNext = 2;
    expect((await syncCrm(db, sim, ['Payments'])).Payments.status).toBe('ok');
    sim.failNext = 10;
    const r = await syncCrm(db, sim, ['Payments']);
    expect(r.Payments.status).toBe('error');
    const cp = await db.query<{ status: string; last_modified: string | null }>(`select status, last_modified from sync_checkpoints where module = 'Payments'`);
    expect(cp[0].status).toBe('error');
    expect(cp[0].last_modified).toBeTruthy();
  });
  it('reconciliation finds a payment present in CRM but not yet synced, and clears after sync', async () => {
    const d = (await db.query<{ id: string }>(`select id from designs where data_source = 'simulated' order by id limit 1`))[0].id;
    await new SimulatorAdapter(db).upsert('Payments', `PAY-${d}-B`, { adi_design_id: d, kind: 'balance', amount: 1000, received_at: new Date().toISOString() }, 'k1');
    expect((await reconcile(db)).mismatched).toBeGreaterThanOrEqual(1);
    await syncCrm(db, new SimulatorAdapter(db), ['Payments']);
    expect((await reconcile(db)).mismatched).toBe(0);
  });
  it('write-back with the same idempotency key does not change the record twice', async () => {
    const sim = new SimulatorAdapter(db);
    await sim.upsert('Potentials', 'POT-X', { stage: 'Closed Won', amount: 1 }, 'same-key');
    const t1 = (await db.query<{ m: string }>(`select modified_at::text m from zoho_sim_records where external_id = 'POT-X'`))[0].m;
    await sim.upsert('Potentials', 'POT-X', { stage: 'Closed Won', amount: 1 }, 'same-key');
    expect((await db.query<{ m: string }>(`select modified_at::text m from zoho_sim_records where external_id = 'POT-X'`))[0].m).toBe(t1);
  });
});

describe('ARI API', () => {
  it('summary totals equal the ledger and registry exactly, labelled simulated', async () => {
    const r = (await call('director', 'GET', '/api/revenue/summary')).body;
    const booked = (await db.query<{ s: string }>(`select sum(tattoo_value)::text s from designs where archived_at is null and stage <> 'cancelled'`))[0].s;
    const received = (await db.query<{ s: string }>(`select sum(case when kind = 'refund' then -amount else amount end)::text s from payments`))[0].s;
    expect(r.totals.booked).toBe(Number(booked));
    expect(r.totals.received).toBe(Number(received));
    expect(r.totals.outstanding).toBeLessThanOrEqual(r.totals.booked);
    expect(r.dataSources).toEqual(['simulated']);
    expect(r.byStudio.reduce((s: number, x: { booked: number }) => s + x.booked, 0)).toBe(r.totals.booked);
  });
  it('money is hidden from artists and team leaders, and scoped for studio managers', async () => {
    expect((await call('artist', 'GET', '/api/revenue/summary')).status).toBe(403);
    expect((await call('tl', 'GET', '/api/revenue/recovery')).status).toBe(403);
    expect((await call('sm', 'GET', '/api/revenue/summary')).body.byStudio.map((s: { studioCode: string }) => s.studioCode)).toEqual(['SIM01']);
  });
  it('recovery list is ranked with reasons; one open action per design', async () => {
    const r = (await call('sm', 'GET', '/api/revenue/recovery')).body;
    expect(r.candidates.length).toBeGreaterThan(0);
    const c = r.candidates[0];
    expect(c).toMatchObject({ action: expect.any(String), reason: expect.any(String), quadrant: expect.any(String) });
    expect(r.candidates.every((x: { studioCode: string }) => x.studioCode === 'SIM01')).toBe(true);
    expect((await call('sm', 'POST', '/api/revenue/recovery', { designId: c.designId })).status).toBe(201);
    expect((await call('sm', 'POST', '/api/revenue/recovery', { designId: c.designId })).status).toBe(409);
  });
  it('target plan: M1–M5 for the month with actuals from payments; a bad import keeps the previous version', async () => {
    const p = (await call('director', 'GET', '/api/targets')).body;
    expect(p.hasTargets).toBe(true);
    expect(p.scenarios.map((s: { scenario: string }) => s.scenario)).toEqual(['M1', 'M2', 'M3', 'M4', 'M5']);
    expect(p.scenarios[4].monthTarget).toBeGreaterThan(p.scenarios[0].monthTarget);
    const bad = (await call('director', 'POST', '/api/targets/import', { month: p.month, rows: [{ studio: 'NOPE', day: `${p.month}-01`, scenario: 'M1', target: 5 }] })).body;
    expect(bad.status).toBe('rejected');
    expect((await call('director', 'GET', '/api/targets')).body.targetVersion.version).toBe(p.targetVersion.version);
    expect((await call('sm', 'POST', '/api/targets/import', { month: p.month, rows: [] })).status).toBe(403);
  });
  it('3-year history counts only existing records', async () => {
    const h = (await call('director', 'GET', '/api/revenue/history')).body;
    expect(h.years.length).toBeGreaterThan(0);
    expect(h.years.length).toBeLessThanOrEqual(3);
    expect(h.note).toMatch(/no figures are estimated/);
  });
  it('only operators can run CRM sync and reconciliation', async () => {
    expect((await call('sm', 'POST', '/api/crm/sync')).status).toBe(403);
    expect((await call('designops', 'POST', '/api/crm/sync')).body.mode).toBe('simulator');
  });
});
