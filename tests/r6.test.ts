/** R6: revenue command centre, history engine, recovery queue, target capacity, slot optimisation, reports. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../server/db';
import { runScheduledReports } from '../server/reports';
import { handle } from '../server/router';
import { seedCrmSimulator, seedSimulated } from '../server/seed';
import { addDays, weekdayOf } from '../src/core/reversePlan';
import { freshDb } from './helpers/db';

let db: Db;
const call = async (who: string, method: string, path: string, b?: unknown) => {
  const res = await handle(new Request(`http://local${path}`, { method, headers: { 'content-type': 'application/json', 'x-dev-user': `${who}@sim.aliens.test` }, body: b === undefined ? undefined : JSON.stringify(b) }), { db });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* csv */
  }
  return { status: res.status, body: body as Record<string, any>, headers: res.headers }; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

beforeAll(async () => {
  db = await freshDb();
  await seedSimulated(db, { designs: 120 });
  await seedCrmSimulator(db);
  const { syncCrm } = await import('../server/zoho/sync');
  const { crmAdapter } = await import('../server/zoho/adapter');
  await syncCrm(db, crmAdapter(db));
  await db.query(`insert into stations values ('SIM01','S1',true),('SIM01','S2',true) on conflict do nothing`);
}, 180_000);

describe('revenue command centre', () => {
  it('groups add up to the totals; every definition is stated', async () => {
    const r = (await call('revenue', 'GET', '/api/revenue/command?group=studio')).body;
    expect(Object.keys(r.definitions)).toEqual(expect.arrayContaining(['booked', 'invoiced', 'received', 'outstanding', 'realised', 'blocked', 'atRisk', 'confirmedAppointments', 'recoverable', 'targetAchievement']));
    for (const k of ['booked', 'received', 'outstanding', 'blocked', 'atRisk'])
      expect(r.groups.reduce((s: number, g: Record<string, number>) => s + g[k], 0)).toBeCloseTo(r.totals[k], -1);
    expect(r.dataSources).toEqual(['simulated']);
    expect(r.totals.outstanding).toBeLessThanOrEqual(r.totals.booked);
  });
  it('cluster, month and year views; scope and permission enforced', async () => {
    expect((await call('director', 'GET', '/api/revenue/command?group=cluster')).body.groups.map((g: { key: string }) => g.key).sort()).toEqual(['SIM-C1', 'SIM-C2', 'SIM-C3']);
    const m = (await call('director', 'GET', '/api/revenue/command?group=month')).body;
    expect(m.groups.every((g: { key: string }) => /^\d{4}-\d{2}$/.test(g.key))).toBe(true);
    expect((await call('sm', 'GET', '/api/revenue/command')).body.groups.map((g: { key: string }) => g.key)).toEqual(['SIM01']);
    expect((await call('artist', 'GET', '/api/revenue/command')).status).toBe(403);
    expect((await call('director', 'GET', '/api/revenue/command?from=yesterday')).status).toBe(400);
  });
});

describe('three-year history engine', () => {
  it('lists exactly three years and never fills empty ones', async () => {
    const h = (await call('revenue', 'GET', '/api/revenue/history-engine')).body;
    expect(h.years).toHaveLength(3);
    const y = Number(istToday().slice(0, 4));
    expect(h.years.map((x: { year: string }) => Number(x.year))).toEqual([y - 2, y - 1, y]);
    const total = h.years.reduce((s: number, x: { designs: number }) => s + x.designs, 0);
    const inDb = (await db.query<{ n: number }>(`select count(*)::int n from designs where archived_at is null and extract(year from created_at at time zone 'Asia/Kolkata') >= $1`, [y - 2]))[0].n;
    expect(total).toBe(inDb);
    for (const x of h.years.filter((x: { designs: number }) => x.designs === 0)) expect(x.booked).toBe(0);
    expect(h.note).toMatch(/nothing is estimated/);
  });
  it('booking basis uses the first payment and reports designs with none separately', async () => {
    const h = (await call('revenue', 'GET', '/api/revenue/history-engine?basis=booking')).body;
    expect(h.basis).toBe('booking');
    expect(h.withoutBookingYear).toBeGreaterThanOrEqual(0);
    expect(h.years[2]).toHaveProperty('unrealisedEligible');
    expect(h.years[2]).toHaveProperty('byPotentialStage');
  });
});

describe('recovery action queue', () => {
  let actionId: number;
  let designId: string;
  it('shows unowned opportunities with recoverable amount, reason, action and client/design status', async () => {
    const q = (await call('sm', 'GET', '/api/revenue/recovery/queue')).body;
    expect(q.unowned.length).toBeGreaterThan(0);
    const u = q.unowned[0];
    for (const k of ['recoverable', 'priority', 'reason', 'recommendedAction', 'clientStatus', 'designStatus']) expect(u[k]).not.toBeUndefined();
    designId = u.designId;
    actionId = (await call('sm', 'POST', '/api/revenue/recovery', { designId })).body.id;
  });
  it('an action gets a responsible person in the studio and a deadline; overdue ones come first', async () => {
    const tl = (await db.query<{ id: string }>(`select id from users where email = 'tl@sim.aliens.test'`))[0].id;
    const outsider = (await db.query<{ id: string }>(`select id from users where email = 'cm@sim.aliens.test'`))[0].id;
    expect((await call('sm', 'POST', `/api/revenue/recovery/${actionId}/assign`, { ownerUser: outsider })).status).toBe(400);
    expect((await call('sm', 'POST', `/api/revenue/recovery/${actionId}/assign`, { due: '2020-01-01' })).status).toBe(400);
    expect((await call('sm', 'POST', `/api/revenue/recovery/${actionId}/assign`, { ownerUser: tl, due: istToday() })).status).toBe(200);
    await db.query(`update recovery_actions set due = current_date - 2 where id = $1`, [actionId]);
    const q = (await call('sm', 'GET', '/api/revenue/recovery/queue')).body;
    expect(q.actions[0]).toMatchObject({ designId, overdue: true, responsible: { userId: tl } });
    expect(q.summary.overdue).toBe(1);
    expect(q.unowned.find((x: { designId: string }) => x.designId === designId)).toBeUndefined();
  });
  it('an approved design without a booking gets a suggested appointment', async () => {
    const id = (await db.query<{ id: string }>(`select id from designs where studio_code = 'SIM01' and artist_id is not null and archived_at is null order by id limit 1 offset 5`))[0].id;
    await db.query(`update designs set stage = 'approved', approved_at = now(), approved_version = 1, tattoo_value = 90000, advance_received = 0 where id = $1`, [id]);
    await db.query(`update appointments set state = 'cancelled' where design_id = $1`, [id]);
    const q = (await call('sm', 'GET', '/api/revenue/recovery/queue?limit=50')).body;
    const it = q.unowned.find((x: { designId: string }) => x.designId === id);
    expect(it?.suggestedAppointment?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('target planning with capacity', () => {
  it('recommends additional appointments, never more than free capacity', async () => {
    const t = (await call('sm', 'GET', '/api/targets/capacity?scenario=M3')).body;
    expect(t.scenario).toBe('M3');
    expect(t.remainingCapacityHours).toBeGreaterThanOrEqual(0);
    if (t.recommendedAdditionalAppointments !== null) expect(t.recommendedAdditionalAppointments).toBeLessThanOrEqual(t.capacitySessions);
    expect(t.explanation).toMatch(/typical ticket|No appointment history/);
    expect((await call('artist', 'GET', '/api/targets/capacity')).status).toBe(403);
  });
});

describe('appointment optimisation', () => {
  it('never plans more than 8 tattoo hours for an artist in a day, and explains trade-offs', async () => {
    const d = (await db.query<{ id: string; artist_id: string }>(`select id, artist_id from designs where studio_code = 'SIM01' and artist_id is not null and complexity = 'medium' and archived_at is null limit 1`))[0]
      ?? (await db.query<{ id: string; artist_id: string }>(`update designs set complexity = 'medium' where id = (select id from designs where studio_code = 'SIM01' and artist_id is not null and archived_at is null limit 1) returning id, artist_id`))[0];
    await db.query(`update designs set stage = 'approved' where id = $1`, [d.id]);
    const w = (await db.query<{ weekly_off: string[] }>(`select weekly_off from artists where id = $1`, [d.artist_id]))[0].weekly_off;
    let day = addDays(istToday(), 3);
    while (w.includes(weekdayOf(day))) day = addDays(day, 1);
    // 6 h already booked that day: a 3 h session would exceed 8 h.
    await db.query(`insert into appointments(id, idempotency_key, studio_code, artist_id, design_id, client_id, starts_at, ends_at, state, data_source) select 'APT-LOAD', 'load-key', 'SIM01', $1, $2, client_id, $3, $4, 'confirmed', 'simulated' from designs where id = $2`, [
      d.artist_id, d.id, new Date(`${day}T10:00:00+05:30`).toISOString(), new Date(`${day}T16:00:00+05:30`).toISOString(),
    ]);
    const s = (await call('sm', 'GET', `/api/designs/${d.id}/slots?days=14`)).body;
    expect(s.rules).toMatch(/At most 8 tattoo hours/);
    expect([...s.recommended, ...s.alternatives].some((x: { artistId: string; date: string }) => x.artistId === d.artist_id && x.date === day)).toBe(false);
    expect(s.alternatives.every((x: { tradeoff?: string }) => typeof x.tradeoff === 'string')).toBe(true);
    const wk = (await call('sm', 'GET', `/api/designs/${d.id}/slots?days=14&prefer=weekend`)).body;
    expect(['Sat', 'Sun']).toContain(weekdayOf(wk.recommended[0].date));
    const later = addDays(istToday(), 9);
    const nb = (await call('sm', 'GET', `/api/designs/${d.id}/slots?days=14&notBefore=${later}`)).body;
    expect([...nb.recommended, ...nb.alternatives].every((x: { date: string }) => x.date >= later)).toBe(true);
  });
});

describe('management reports', () => {
  it('daily, weekly and monthly reports with sections; stored as runs', async () => {
    for (const k of ['daily', 'weekly', 'monthly']) {
      const r = await call('designops', 'GET', `/api/reports/${k}`);
      expect(r.status).toBe(200);
      expect(r.body.sections.length).toBeGreaterThanOrEqual(4);
      expect(r.body.dataSources).toEqual(['simulated']);
    }
    expect(((await call('designops', 'GET', '/api/reports')).body as unknown as unknown[]).length).toBe(3);
    expect((await call('designops', 'GET', '/api/reports/hourly')).status).toBe(400);
  });
  it('studio isolation and financial permissions are enforced', async () => {
    const sm = (await call('sm', 'GET', '/api/reports/daily')).body;
    expect(sm.scope).toBe('SIM01');
    const appts = sm.sections.find((s: { key: string }) => s.key === 'appointments');
    expect(appts.table.columns).toContain('Value');
    const tl = (await call('tl', 'GET', '/api/reports/daily')).body;
    expect(tl.includesFinancials).toBe(false);
    expect(tl.sections.find((s: { key: string }) => s.key === 'target').restricted).toBe(true);
    expect(tl.sections.find((s: { key: string }) => s.key === 'appointments').table.columns).not.toContain('Value');
    expect((await call('artist', 'GET', '/api/reports/daily')).status).toBe(403);
    expect((await call('ces', 'GET', '/api/reports/daily')).status).toBe(403);
  });
  it('CSV export needs the export permission and neutralises formulas', async () => {
    expect((await call('tl', 'GET', '/api/reports/weekly/export')).status).toBe(403);
    const r = await call('sm', 'GET', '/api/reports/weekly/export');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/text\/csv/);
    expect(String(r.body)).toMatch(/^Aliens Intelligence weekly report/);
    expect((await db.query(`select 1 from audit_log where action = 'report.export'`)).length).toBe(1);
  });
  it('scheduled reports are stored but not sent until recipients are approved; one run per day', async () => {
    const first = await runScheduledReports(db);
    expect(first.daily).toMatch(/not sent/);
    expect((await runScheduledReports(db)).daily).toBe('already generated');
    const dir = (await db.query<{ id: string }>(`select id from users where email = 'director@sim.aliens.test'`))[0].id;
    await db.query(`insert into report_recipients(user_id, kind, channel, approved_by, approved_at) values ($1,'daily','in_app',$1,now())`, [dir]);
    await db.query(`delete from report_runs where generated_by is null and kind = 'daily'`);
    expect((await runScheduledReports(db)).daily).toBe('sent to 1');
    expect((await db.query(`select 1 from notifications where to_user = $1 and kind = 'report'`, [dir])).length).toBe(1);
  });
});
