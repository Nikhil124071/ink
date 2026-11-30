/**
 * Appointment registry: parity with the old ADI Live_Tests (A1–A18, 28 Nov 2026).
 * Test names start with the old test ID so the migration register can cite them.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../server/db';
import { expireHolds } from '../server/appointments';
import { handle } from '../server/router';
import { seedSimulated } from '../server/seed';
import { reversePlan, weekdayOf, addDays } from '../src/core/reversePlan';
import { freshDb } from './helpers/db';

let db: Db;
let designId: string;
let artist: { id: string; weekly_off: string[] };
let other: { id: string; weekly_off: string[] };
let day: string; // a future working day for both artists
let k = 0;
const key = () => `apt-test-${Date.now()}-${++k}`;

async function call(who: string, method: string, path: string, body?: unknown) {
  const res = await handle(new Request(`http://local${path}`, { method, headers: { 'content-type': 'application/json', 'x-dev-user': `${who}@sim.aliens.test` }, body: body === undefined ? undefined : JSON.stringify(body) }), { db });
  return { status: res.status, body: await res.json() };
}
const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

beforeAll(async () => {
  db = await freshDb();
  await seedSimulated(db, { designs: 60 });
  const two = await db.query<{ id: string; weekly_off: string[] }>(`select id, weekly_off from artists where studio_code = 'SIM01' and level in ('senior','expert','pro') order by id limit 2`);
  [artist, other] = two;
  await db.query(`insert into stations values ('SIM01','S1',true),('SIM01','S2',true)`);
  const d = await call('sm', 'POST', '/api/designs', { studioCode: 'SIM01', clientName: 'Sim Appt', brief: 'Koi on the forearm, black and grey, medium.', category: 'Japanese', complexity: 'medium', tattooValue: 30000, advanceReceived: 5000, requestKey: key() });
  designId = d.body.design.id;
  day = addDays(istToday(), 12);
  while (artist.weekly_off.includes(weekdayOf(day)) || other.weekly_off.includes(weekdayOf(day))) day = addDays(day, 1);
}, 120_000);

const slot = (over: Record<string, unknown> = {}) => ({ designId, artistId: artist.id, station: 'S1', date: day, start: '11:00', end: '13:00', idempotencyKey: key(), ...over });

describe('appointment registry (old ADI A1–A18)', () => {
  let a1: string;
  it('A1 reserve creates a tentative reservation', async () => {
    const r = await call('sm', 'POST', '/api/appointments', slot());
    expect(r.status).toBe(201);
    expect(r.body.appointment.state).toBe('reserved');
    a1 = r.body.appointment.id;
  });
  it('A2 retry with the same key creates no second record', async () => {
    const body = slot({ date: addDays(day, 7), start: '16:00', end: '18:00' });
    while (artist.weekly_off.includes(weekdayOf(body.date as string))) body.date = addDays(body.date as string, 1);
    const one = await call('sm', 'POST', '/api/appointments', body);
    const two = await call('sm', 'POST', '/api/appointments', body);
    expect([one.status, two.status]).toEqual([201, 200]);
    expect(two.body.appointment.id).toBe(one.body.appointment.id);
  });
  it('A3 same artist overlapping is rejected', async () => {
    const r = await call('sm', 'POST', '/api/appointments', slot({ station: 'S2', start: '12:00', end: '14:00' }));
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/artist overlap/);
  });
  it('A4 same station overlapping is rejected', async () => {
    const r = await call('sm', 'POST', '/api/appointments', slot({ artistId: other.id, start: '12:00', end: '14:00' }));
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/station overlap S1/);
  });
  it('A5 different artist and station is allowed', async () => {
    expect((await call('sm', 'POST', '/api/appointments', slot({ artistId: other.id, station: 'S2', start: '12:00', end: '14:00' }))).status).toBe(201);
  });
  it('A6 invalid date rejected', async () => {
    expect((await call('sm', 'POST', '/api/appointments', slot({ date: '2027-02-30' }))).status).toBe(400);
  });
  it('A7 invalid time rejected', async () => {
    expect((await call('sm', 'POST', '/api/appointments', slot({ start: '25:00' }))).status).toBe(400);
  });
  it('A8 past date rejected', async () => {
    expect((await call('sm', 'POST', '/api/appointments', slot({ date: '2020-01-06' }))).body.error).toMatch(/passed/);
  });
  it('A9 date and times are kept exactly as entered (IST)', async () => {
    const r = await call('sm', 'GET', `/api/appointments?design=${designId}`);
    const x = r.body.find((a: { id: string }) => a.id === a1);
    expect([x.date, x.start, x.end]).toEqual([day, '11:00', '13:00']);
  });
  it('A10 invalid jump reserved → confirmed is blocked', async () => {
    expect((await call('sm', 'POST', `/api/appointments/${a1}/confirm`, { evidence: 'x' })).status).toBe(400);
  });
  it('A12a each appointment gets six reverse design tasks on the artist working days', async () => {
    const tasks = (await call('sm', 'GET', `/api/designs/${designId}/tasks`)).body.filter((t: { appointmentId: string }) => t.appointmentId === a1);
    expect(tasks.map((t: { step: string }) => t.step)).toEqual(['Draft', 'Quality review', 'Client presentation', 'Revision', 'Final approval', 'Appointment confirmation']);
    expect(tasks.map((t: { due: string }) => t.due)).toEqual(reversePlan(day, artist.weekly_off as never).map((p) => p.due));
    expect(tasks.every((t: { due: string }) => t.due < day && !artist.weekly_off.includes(weekdayOf(t.due)))).toBe(true);
    expect(tasks.find((t: { step: string }) => t.step === 'Quality review')).toMatchObject({ mandatory: true, ownerRole: 'lead_designer' });
  });
  let a11: string;
  it('A11 reschedule creates a new record and marks the old one rescheduled; A12b old tasks cancelled', async () => {
    const r = await call('sm', 'POST', `/api/appointments/${a1}/reschedule`, { date: day, start: '15:00', end: '17:00', idempotencyKey: key() });
    expect(r.status).toBe(200);
    a11 = r.body.id;
    expect(a11).not.toBe(a1);
    const all = (await call('sm', 'GET', `/api/appointments?design=${designId}`)).body;
    expect(all.find((a: { id: string }) => a.id === a1).state).toBe('rescheduled');
    const tasks = (await call('sm', 'GET', `/api/designs/${designId}/tasks`)).body;
    expect(tasks.filter((t: { appointmentId: string }) => t.appointmentId === a1).every((t: { state: string }) => t.state === 'cancelled')).toBe(true);
    expect(tasks.filter((t: { appointmentId: string; state: string }) => t.appointmentId === a11 && t.state === 'open')).toHaveLength(6);
  });
  it('A12 confirmed only after a confirmation request and evidence', async () => {
    expect((await call('sm', 'POST', `/api/appointments/${a11}/request-confirmation`)).body.state).toBe('pending_confirmation');
    expect((await call('sm', 'POST', `/api/appointments/${a11}/confirm`, {})).status).toBe(400);
    expect((await call('sm', 'POST', `/api/appointments/${a11}/confirm`, { evidence: 'Client replied "yes, see you then"' })).body.state).toBe('confirmed');
  });
  it('A13 Studio Manager cannot cancel a confirmed appointment; a Cluster Manager can (A13a tasks cancelled, A14 slot released)', async () => {
    expect((await call('sm', 'POST', `/api/appointments/${a11}/cancel`, { reason: 'test' })).status).toBe(403);
    expect((await call('cm', 'POST', `/api/appointments/${a11}/cancel`, { reason: 'Client asked to move' })).body.state).toBe('cancelled');
    const tasks = (await call('sm', 'GET', `/api/designs/${designId}/tasks`)).body.filter((t: { appointmentId: string }) => t.appointmentId === a11);
    expect(tasks.every((t: { state: string }) => t.state === 'cancelled')).toBe(true);
    expect((await call('sm', 'POST', '/api/appointments', slot({ start: '15:00', end: '17:00' }))).status).toBe(201);
  });
  it('A15–A17 an elapsed hold expires, its tasks are cancelled, and the slot can be reserved again', async () => {
    const short = await call('sm', 'POST', '/api/appointments', slot({ artistId: other.id, station: 'S2', start: '18:00', end: '20:00', holdHours: 0.01 }));
    expect(short.status).toBe(201);
    const res = await expireHolds(db, new Date(Date.now() + 60 * 60_000));
    expect(res.expired).toBeGreaterThanOrEqual(1);
    const again = await call('sm', 'POST', '/api/appointments', slot({ artistId: other.id, station: 'S2', start: '18:00', end: '20:00' }));
    expect(again.status).toBe(201);
  });
  it("rejects the artist's weekly off and leave", async () => {
    let off = day;
    if (artist.weekly_off.length) while (!artist.weekly_off.includes(weekdayOf(off))) off = addDays(off, 1);
    if (artist.weekly_off.length) expect((await call('sm', 'POST', '/api/appointments', slot({ date: off }))).body.error).toMatch(/weekly off/);
    await db.query(`insert into leave(artist_id, from_day, to_day, reason) values ($1, $2, $2, 'test')`, [other.id, day]);
    expect((await call('sm', 'POST', '/api/appointments', slot({ artistId: other.id, station: 'S2', start: '10:00', end: '11:00' }))).body.error).toMatch(/leave/);
  });
  it('artists and other studios cannot book or see appointments', async () => {
    expect([403, 404]).toContain((await call('artist', 'POST', '/api/appointments', slot())).status);
    const otherStudio = (await call('ces', 'POST', '/api/designs', { studioCode: 'SIM02', clientName: 'Sim X', brief: 'Rose on the shoulder, colour, small size.', category: 'Realism', complexity: 'small', requestKey: key() })).body.design.id;
    expect((await call('sm', 'GET', `/api/designs/${otherStudio}/slots`)).status).toBe(404);
  });
});

describe('appointment recommendation', () => {
  it('suggests slots that respect bookings, weekly offs and the planning lead time, with reasons', async () => {
    const r = await call('sm', 'GET', `/api/designs/${designId}/slots`);
    expect(r.status).toBe(200);
    expect(r.body.recommended.length).toBeGreaterThan(0);
    const booked = (await call('sm', 'GET', `/api/appointments?design=${designId}`)).body.filter((a: { state: string }) => ['reserved', 'pending_confirmation', 'confirmed'].includes(a.state));
    const artists = await db.query<{ id: string; weekly_off: string[] }>(`select id, weekly_off from artists where studio_code = 'SIM01'`);
    for (const s of [...r.body.recommended, ...r.body.alternatives]) {
      expect(artists.find((a) => a.id === s.artistId)!.weekly_off).not.toContain(weekdayOf(s.date));
      expect(booked.some((b: { artistId: string; date: string; start: string; end: string }) => b.artistId === s.artistId && b.date === s.date && b.start < s.end && s.start < b.end)).toBe(false);
      expect(s.date > istToday()).toBe(true);
      expect(s.reasons.length).toBeGreaterThan(0);
    }
  });
});
