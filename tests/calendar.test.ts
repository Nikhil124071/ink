/**
 * Calendar synchronisation: parity with the old ADI calendar tests C1–C16 (run LC-570D28,
 * 28 Nov 2026). Uses the simulated test calendar; test names start with the old test ID.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../server/db';
import { expireHolds } from '../server/appointments';
import { calendarConfig, googleCalendar, reconcileCalendar, simCalendar, syncAppointment, syncPending } from '../server/calendar';
import { handle } from '../server/router';
import { seedSimulated } from '../server/seed';
import { addDays, weekdayOf } from '../src/core/reversePlan';
import { freshDb } from './helpers/db';

let db: Db;
let designId: string;
let artist: { id: string; name: string; weekly_off: string[] };
let other: { id: string; name: string; weekly_off: string[] };
let day: string;
let k = 0;
const key = () => `cal-${Date.now()}-${++k}`;
const CAL = calendarConfig().testCalendarId;
const call = async (who: string, method: string, path: string, body?: unknown) => {
  const res = await handle(new Request(`http://local${path}`, { method, headers: { 'content-type': 'application/json', 'x-dev-user': `${who}@sim.aliens.test` }, body: body === undefined ? undefined : JSON.stringify(body) }), { db });
  return { status: res.status, body: await res.json() };
};
const events = (apptId?: string) =>
  db.query<{ event_id: string; summary: string; starts_at: string; ends_at: string; status: string; appointment_ref: string | null; calendar_id: string }>(
    `select * from sim_calendar_events ${apptId ? 'where appointment_ref = $1' : ''} order by starts_at`,
    apptId ? [apptId] : [],
  );
const link = async (id: string) => (await db.query<{ external_id: string | null; synced_state: string; calendar_id: string }>(`select external_id, synced_state, calendar_id from calendar_links where appointment_id = $1`, [id]))[0];
const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

beforeAll(async () => {
  db = await freshDb();
  await seedSimulated(db, { designs: 40 });
  [artist, other] = await db.query<{ id: string; name: string; weekly_off: string[] }>(`select id, name, weekly_off from artists where studio_code = 'SIM01' and level in ('senior','expert','pro') order by id limit 2`);
  await db.query(`insert into stations values ('SIM01','S1',true) on conflict do nothing`);
  designId = (await call('sm', 'POST', '/api/designs', { studioCode: 'SIM01', clientName: 'Sim Cal', brief: 'Koi on the forearm, black and grey, medium.', category: 'Japanese', complexity: 'medium', tattooValue: 12000, requestKey: key() })).body.design.id;
  day = addDays(istToday(), 15);
  while (artist.weekly_off.includes(weekdayOf(day)) || other.weekly_off.includes(weekdayOf(day))) day = addDays(day, 1);
}, 120_000);

const slot = (over: Record<string, unknown> = {}) => ({ designId, artistId: artist.id, station: 'S1', date: day, start: '11:00', end: '13:00', idempotencyKey: key(), ...over });

describe('calendar sync (old ADI C1–C16)', () => {
  let apt: string;
  it('C1 tentative event created on the test calendar', async () => {
    const r = await call('sm', 'POST', '/api/appointments', slot());
    expect(r.status).toBe(201);
    apt = r.body.appointment.id;
    const ev = await events(apt);
    expect(ev).toHaveLength(1);
    expect(ev[0].status).toBe('tentative');
    expect(ev[0].summary).toContain('[Hold]');
    expect(ev[0].summary).not.toMatch(/Sim Cal/); // no client name on calendars
  });
  it('C2 exact start and end', async () => {
    const ev = (await events(apt))[0];
    expect(new Date(ev.starts_at).toISOString()).toBe(new Date(`${day}T11:00:00+05:30`).toISOString());
    expect(new Date(ev.ends_at).toISOString()).toBe(new Date(`${day}T13:00:00+05:30`).toISOString());
  });
  it('C3 sync status and external event id stored', async () => {
    const l = await link(apt);
    expect(l.synced_state).toBe('tentative');
    expect(l.external_id).toBe((await events(apt))[0].event_id);
  });
  it('C4 Zoho simulator event stored (never live Zoho)', async () => {
    const z = (await db.query<{ payload: { status: string } }>(`select payload from zoho_sim_records where module = 'Appointments' and external_id = $1`, [apt]))[0];
    expect(z.payload.status).toBe('Tentative');
  });
  it('C5 repeated sync creates no duplicate event (even if the link was lost)', async () => {
    const cal = simCalendar(db);
    expect((await syncAppointment(db, cal, apt)).op).toBe('none');
    await db.query(`update calendar_links set external_id = null, synced_hash = null where appointment_id = $1`, [apt]); // simulate a crash after create
    await syncAppointment(db, cal, apt);
    expect(await events(apt)).toHaveLength(1);
  });
  it('C6 external calendar conflict blocks the reservation', async () => {
    let d2 = addDays(day, 1);
    while (artist.weekly_off.includes(weekdayOf(d2))) d2 = addDays(d2, 1);
    await db.query(`insert into sim_calendar_events(calendar_id, event_id, summary, starts_at, ends_at) values ($1,'manual1','Manual busy (test)',$2,$3)`, [CAL, new Date(`${d2}T15:00:00+05:30`).toISOString(), new Date(`${d2}T16:00:00+05:30`).toISOString()]);
    const r = await call('sm', 'POST', '/api/appointments', slot({ date: d2, start: '14:30', end: '15:30', station: undefined }));
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Manual busy \(test\)/);
  });
  it('C7 confirmed event updated, not duplicated', async () => {
    await call('sm', 'POST', `/api/appointments/${apt}/request-confirmation`);
    await call('sm', 'POST', `/api/appointments/${apt}/confirm`, { evidence: 'Client replied yes (test)' });
    const ev = await events(apt);
    expect(ev).toHaveLength(1);
    expect(ev[0].status).toBe('confirmed');
    expect(ev[0].summary).not.toContain('[Hold]');
    expect((await link(apt)).synced_state).toBe('confirmed');
  });
  it('C8 reschedule removes the old event and creates the new one', async () => {
    const r = await call('cm', 'POST', `/api/appointments/${apt}/reschedule`, { date: day, start: '15:00', end: '17:00', idempotencyKey: key() });
    expect(r.status).toBe(200);
    expect(await events(apt)).toHaveLength(0);
    const nev = await events(r.body.id);
    expect(nev).toHaveLength(1);
    expect(new Date(nev[0].starts_at).toISOString()).toBe(new Date(`${day}T15:00:00+05:30`).toISOString());
    apt = r.body.id;
  });
  it('C9 reassignment moves the event to the new artist (own calendar when configured)', async () => {
    expect((await call('sm', 'POST', `/api/appointments/${apt}/reassign`, { artistId: other.id })).status).toBe(400); // reason required
    const r = await call('sm', 'POST', `/api/appointments/${apt}/reassign`, { artistId: other.id, reason: 'Original artist unwell (test)' });
    expect(r.status).toBe(200);
    const ev = await events(apt);
    expect(ev).toHaveLength(1);
    expect(ev[0].summary).toContain(other.name);
    // With operational calendars approved and a per-artist calendar, the event MOVES calendars.
    const cfg = { ...calendarConfig(), writeApproved: true };
    await db.query(`update artists set calendar_id = 'cal-other-test' where id = $1`, [other.id]);
    expect((await syncAppointment(db, simCalendar(db), apt, cfg)).op).toBe('move');
    expect((await events(apt)).map((e) => e.calendar_id)).toEqual(['cal-other-test']);
    await db.query(`update artists set calendar_id = null where id = $1`, [other.id]);
    await syncAppointment(db, simCalendar(db), apt);
    expect((await events(apt)).map((e) => e.calendar_id)).toEqual([CAL]);
  });
  it('C10 cancellation removes the event', async () => {
    const r = await call('cm', 'POST', `/api/appointments/${apt}/cancel`, { reason: 'Client cancelled (test)' });
    expect(r.status).toBe(200);
    expect(await events(apt)).toHaveLength(0);
    expect((await link(apt)).synced_state).toBe('removed');
  });
  it('C11 expiry releases the calendar event', async () => {
    const r = await call('sm', 'POST', '/api/appointments', slot({ start: '18:00', end: '19:00', holdHours: 0.01 }));
    const id = r.body.appointment.id;
    expect(await events(id)).toHaveLength(1);
    await expireHolds(db, new Date(Date.now() + 120_000));
    expect(await events(id)).toHaveLength(0);
  });
  it('C12 reconciliation detects an orphan event and a missing one', async () => {
    const live = await call('sm', 'POST', '/api/appointments', slot({ start: '19:00', end: '20:00' }));
    const liveId = live.body.appointment.id;
    await db.query(`insert into sim_calendar_events(calendar_id, event_id, summary, starts_at, ends_at, appointment_ref) values ($1,'orph1','ADI orphan',$2,$3,'APT-ORPHAN-TEST')`, [CAL, new Date(`${day}T10:00:00+05:30`).toISOString(), new Date(`${day}T10:30:00+05:30`).toISOString()]);
    await db.query(`delete from sim_calendar_events where appointment_ref = $1`, [liveId]); // someone deleted it by hand
    const r = await reconcileCalendar(db, simCalendar(db), { from: new Date().toISOString(), to: new Date(Date.now() + 60 * 86_400_000).toISOString() });
    expect(r.orphan).toEqual(['APT-ORPHAN-TEST']);
    expect(r.missing).toEqual([liveId]);
  });
  it('C13 reconciliation repairs it', async () => {
    const r = await call('designops', 'POST', '/api/calendar/reconcile', { repair: true });
    expect(r.status).toBe(200);
    expect(r.body.repaired).toBe(true);
  });
  it('C14 no drift after repair', async () => {
    const r = await reconcileCalendar(db, simCalendar(db), { from: new Date().toISOString(), to: new Date(Date.now() + 60 * 86_400_000).toISOString() });
    expect({ missing: r.missing, orphan: r.orphan }).toEqual({ missing: [], orphan: [] });
  });
  it('C15 completion reaches the Zoho simulator with the amount', async () => {
    const live = (await db.query<{ id: string }>(`select id from appointments where state = 'reserved' and design_id = $1 order by created_at desc limit 1`, [designId]))[0].id;
    await call('sm', 'POST', `/api/appointments/${live}/request-confirmation`);
    await call('sm', 'POST', `/api/appointments/${live}/confirm`, { evidence: 'Paid balance (test)' });
    expect((await call('sm', 'POST', `/api/appointments/${live}/complete`)).status).toBe(200);
    const z = (await db.query<{ payload: { status: string; amount: number } }>(`select payload from zoho_sim_records where module = 'Appointments' and external_id = $1`, [live]))[0];
    expect([z.payload.status, z.payload.amount]).toEqual(['Completed', 12000]);
  });
  it('C16 only the dedicated test calendar is used unless the owner approves', async () => {
    await db.query(`update artists set calendar_id = 'real-artist-calendar' where id = $1`, [artist.id]);
    const r = await call('sm', 'POST', '/api/appointments', slot({ start: '20:00', end: '21:00' }));
    expect((await events(r.body.appointment.id)).map((e) => e.calendar_id)).toEqual([CAL]);
    const used = await db.query<{ calendar_id: string }>(`select distinct calendar_id from calendar_sync_log where op <> 'conflict_check' and calendar_id <> 'cal-other-test'`);
    expect(used.map((u) => u.calendar_id)).toEqual([CAL]);
    await db.query(`update artists set calendar_id = null where id = $1`, [artist.id]);
  });
});

describe('calendar reliability', () => {
  it('failed writes are recorded and retried by the scheduled sync', async () => {
    const r = await call('sm', 'POST', '/api/appointments', slot({ start: '10:00', end: '10:45', station: undefined }));
    const id = r.body.appointment.id;
    await db.query(`update calendar_links set synced_hash = 'stale' where appointment_id = $1`, [id]);
    await db.query(`update appointments set updated_at = now() + interval '1 second' where id = $1`, [id]);
    const failing = { ...simCalendar(db), update: async () => { throw new Error('Calendar 503'); } };
    expect((await syncAppointment(db, failing, id)).op).toBe('error');
    expect((await db.query<{ attempts: number; last_error: string }>(`select attempts, last_error from calendar_links where appointment_id = $1`, [id]))[0]).toMatchObject({ attempts: 1, last_error: 'Calendar 503' });
    const out = await syncPending(db, simCalendar(db));
    expect(out.error).toBe(0);
    expect((await link(id)).external_id).toBeTruthy();
  });
  it('only administrators can run sync and reconcile', async () => {
    expect((await call('sm', 'POST', '/api/calendar/sync')).status).toBe(403);
    expect((await call('designops', 'POST', '/api/calendar/sync')).status).toBe(200);
  });
  it('the Google adapter tags events with the appointment id and pages through lists', async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body as string | undefined });
      if ((init?.method ?? 'GET') === 'POST') return new Response(JSON.stringify({ id: 'g1' }), { status: 200 });
      const page2 = url.includes('pageToken=p2');
      return new Response(JSON.stringify({ items: [{ id: page2 ? 'g3' : 'g2', summary: 'x', status: 'confirmed', start: { dateTime: '2026-12-01T05:30:00Z' }, end: { dateTime: '2026-12-01T06:30:00Z' }, extendedProperties: { private: { adiAppointmentId: 'APT-1' } } }], nextPageToken: page2 ? undefined : 'p2' }), { status: 200 });
    }) as typeof fetch;
    const g = googleCalendar(async () => 'test-token', fetcher);
    expect(await g.create('cal', { summary: 's', start: '2026-12-01T05:30:00.000Z', end: '2026-12-01T06:30:00.000Z', status: 'tentative', appointmentId: 'APT-1' })).toBe('g1');
    expect(JSON.parse(calls[0].body!).extendedProperties.private.adiAppointmentId).toBe('APT-1');
    expect((await g.list('cal', 'a', 'b')).map((e) => e.id)).toEqual(['g2', 'g3']);
  });
});
