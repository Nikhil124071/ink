/** Alerts and escalations, notification delivery, artist availability / schedules / skills / scorecards, health. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../server/db';
import { dispatch, queueAlert, webhookTransport } from '../server/notify';
import { handle } from '../server/router';
import { seedSimulated } from '../server/seed';
import { addDays, weekdayOf } from '../src/core/reversePlan';
import { freshDb } from './helpers/db';

let db: Db;
const call = async (who: string, method: string, path: string, body?: unknown) => {
  const res = await handle(new Request(`http://local${path}`, { method, headers: { 'content-type': 'application/json', 'x-dev-user': `${who}@sim.aliens.test` }, body: body === undefined ? undefined : JSON.stringify(body) }), { db });
  return { status: res.status, body: await res.json() };
};
let escId: number;
let designId: string;

beforeAll(async () => {
  db = await freshDb();
  await seedSimulated(db, { designs: 60 });
  designId = (await db.query<{ id: string }>(`select id from designs where studio_code = 'SIM01' and artist_id = 'SIM-A001' limit 1`))[0]?.id
    ?? (await db.query<{ id: string }>(`update designs set artist_id = 'SIM-A001' where id = (select id from designs where studio_code = 'SIM01' limit 1) returning id`))[0].id;
  escId = (await db.query<{ id: number }>(
    `insert into escalations(design_id, studio_code, issue, level, owner_role, response_due, resolution_due, data_source) values ($1,'SIM01','delayed_artist_response',0,'team_leader', now() - interval '1 hour', now() + interval '3 hours','simulated') returning id`,
    [designId],
  ))[0].id;
  await queueAlert(db, { designId, studioCode: 'SIM01', kind: 'reply_breach', roles: ['artist', 'studio_manager', 'design_ops_manager'], message: `${designId}: client waiting 2.5 working hours.`, dedupe: `t:${designId}`, escalationId: escId });
}, 120_000);

describe('escalations', () => {
  it('studio sees its escalation, flagged overdue; another studio cannot', async () => {
    const list = (await call('sm', 'GET', '/api/escalations?status=open')).body;
    expect(list.find((e: { id: number }) => e.id === escId)).toMatchObject({ responseOverdue: true, label: 'Delayed artist responses', escalationOwner: 'studio_manager' });
    await db.query(`update users set studio_codes = '{SIM02}' where email = 'tl@sim.aliens.test'`);
    expect((await call('tl', 'GET', '/api/escalations')).body.find((e: { id: number }) => e.id === escId)).toBeUndefined();
    expect((await call('tl', 'POST', `/api/escalations/${escId}/ack`)).status).toBe(404);
    await db.query(`update users set studio_codes = '{SIM01}' where email = 'tl@sim.aliens.test'`);
  });
  it('artists cannot acknowledge or resolve', async () => {
    expect([403, 404]).toContain((await call('artist', 'POST', `/api/escalations/${escId}/ack`)).status);
  });
  it('acknowledge → resolve (root cause required) → reopen (reason required)', async () => {
    expect((await call('sm', 'POST', `/api/escalations/${escId}/ack`)).status).toBe(200);
    expect((await call('sm', 'POST', `/api/escalations/${escId}/resolve`, { rootCause: 'because' })).status).toBe(400);
    expect((await call('sm', 'POST', `/api/escalations/${escId}/resolve`, { rootCause: 'Artist on tattoo / unavailable', note: 'Replied after session' })).status).toBe(200);
    expect((await call('sm', 'POST', `/api/escalations/${escId}/reopen`, {})).status).toBe(400);
    expect((await call('sm', 'POST', `/api/escalations/${escId}/reopen`, { note: 'Client chased again' })).status).toBe(200);
    const audit = await db.query<{ action: string }>(`select action from audit_log where target = $1 and action like 'escalation.%' order by id`, [designId]);
    expect(audit.map((a) => a.action)).toEqual(['escalation.ack', 'escalation.resolve', 'escalation.reopen']);
  });
});

describe('alerts and delivery', () => {
  it('each role sees only its own alerts', async () => {
    expect((await call('sm', 'GET', '/api/alerts')).body.map((a: { designId: string }) => a.designId)).toEqual([designId]);
    expect((await call('artist', 'GET', '/api/alerts')).body).toHaveLength(1);
    expect((await call('artist2', 'GET', '/api/alerts')).body).toHaveLength(0);
    expect((await call('ces', 'GET', '/api/alerts')).body).toHaveLength(0);
  });
  it('delivers through the studio webhook; failures retry with back-off, then stop', async () => {
    const posts: string[] = [];
    let fail = true;
    const transport = async (_s: string | null, text: string) => {
      if (fail) throw new Error('Chat webhook 503');
      posts.push(text);
      return 'sent' as const;
    };
    const t0 = new Date();
    expect((await dispatch(db, transport, t0)).failed).toBe(3);
    expect((await dispatch(db, transport, t0)).due).toBe(0); // backing off: nothing due yet
    fail = false;
    const later = new Date(t0.getTime() + 2 * 60_000);
    expect((await dispatch(db, transport, later)).sent).toBe(3);
    expect(posts.some((p) => p.startsWith('*Studio Manager:*'))).toBe(true);
    expect(posts.join(' ')).not.toMatch(/@|\+91|gmail/); // no contact details in alerts
  });
  it('gives up after 5 attempts and marks the alert failed', async () => {
    await queueAlert(db, { designId, studioCode: 'SIM01', kind: 'test', roles: ['studio_manager'], message: 'x', dedupe: 'giveup' });
    const broken = async () => {
      throw new Error('down');
    };
    let t = Date.now();
    for (let i = 0; i < 6; i++) await dispatch(db, broken, new Date((t += 2 * 3_600_000)));
    expect((await db.query<{ status: string; attempts: number }>(`select status, attempts from notifications where dedupe_key = 'giveup:studio_manager'`))[0]).toEqual({ status: 'failed', attempts: 5 });
  });
  it('queueing the same alert twice notifies once', async () => {
    await queueAlert(db, { designId, studioCode: 'SIM01', kind: 'reply_breach', roles: ['artist'], message: 'dup', dedupe: `t:${designId}` });
    expect((await db.query<{ n: number }>(`select count(*)::int n from notifications where dedupe_key = $1`, [`t:${designId}:artist`]))[0].n).toBe(1);
  });
  it('refuses a webhook that is not a Google Chat incoming webhook', async () => {
    const t = webhookTransport({ CHAT_WEBHOOKS: JSON.stringify({ SIM01: 'https://evil.example.com/hook' }) } as NodeJS.ProcessEnv);
    await expect(t('SIM01', 'x')).rejects.toThrow(/not a Google Chat/);
    expect(await webhookTransport({} as NodeJS.ProcessEnv)('SIM01', 'x')).toBe('skipped');
  });
});

describe('artist availability, schedules and skills', () => {
  it('board shows the next 7 days with week-offs, leave, bookings and a workload class', async () => {
    const a = (await call('sm', 'GET', '/api/artists')).body;
    expect(a.every((x: { studioCode: string }) => x.studioCode === 'SIM01')).toBe(true);
    const one = a.find((x: { id: string }) => x.id === 'SIM-A001');
    expect(one.days).toHaveLength(7);
    for (const d of one.days) expect(one.weeklyOff.includes(weekdayOf(d.day)) ? d.state === 'week_off' : true).toBe(true);
    expect(['normal', 'approaching', 'overloaded', 'intervention']).toContain(one.workload);
  });
  it('schedules are per artist and configurable by managers only; bookings follow them', async () => {
    expect((await call('artist', 'PUT', '/api/artists/SIM-A001/schedule', { weeklyOff: ['Mon'] })).status).toBe(403);
    expect((await call('sm', 'PUT', '/api/artists/SIM-A001/schedule', { weeklyOff: ['Wed', 'Thu'], shiftStart: '12:00', shiftEnd: '21:00' })).status).toBe(200);
    const one = (await call('sm', 'GET', '/api/artists')).body.find((x: { id: string }) => x.id === 'SIM-A001');
    expect(one.weeklyOff).toEqual(['Wed', 'Thu']);
    expect(one.shift).toEqual({ start: '12:00', end: '21:00' });
    let wed = addDays(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10), 10);
    while (weekdayOf(wed) !== 'Wed') wed = addDays(wed, 1);
    const r = await call('sm', 'POST', '/api/appointments', { designId, artistId: 'SIM-A001', date: wed, start: '12:00', end: '14:00', idempotencyKey: `wk-${Date.now()}` });
    expect(r.body.error).toMatch(/weekly off/);
  });
  it('leave shows on the board', async () => {
    const day = addDays(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10), 1);
    await db.query(`insert into leave(artist_id, from_day, to_day, reason) values ('SIM-A002', $1, $1, 'test')`, [day]);
    const two = (await call('sm', 'GET', '/api/artists')).body.find((x: { id: string }) => x.id === 'SIM-A002');
    expect(two.days.find((d: { day: string }) => d.day === day).state).toBe('leave');
  });
  it('only artistry leaders validate skills', async () => {
    expect((await call('sm', 'PUT', '/api/artists/SIM-A001/skills', { skills: { Japanese: 4 } })).status).toBe(403);
    expect((await call('designops', 'PUT', '/api/artists/SIM-A001/skills', { skills: { Japanese: 4, 'Cover-up': 3 } })).status).toBe(400); // evidence required
    expect((await call('designops', 'PUT', '/api/artists/SIM-A001/skills', { skills: { Unicorns: 4 }, evidence: 'Portfolio review 2026-11' })).status).toBe(400); // not in catalogue
    expect((await call('designops', 'PUT', '/api/artists/SIM-A001/skills', { skills: { Japanese: 4, 'Cover-up': 3 }, evidence: 'Portfolio review 2026-11 (simulated)' })).status).toBe(200);
    const one = (await call('sm', 'GET', '/api/artists')).body.find((x: { id: string }) => x.id === 'SIM-A001');
    expect(one.skills).toContainEqual({ skill: 'Japanese', level: 4, validated: true });
  });
  it('scorecard: own and managers only; star average hidden from the artist', async () => {
    await db.query(`insert into feedback(design_id, kind, score) values ($1,'stars',4) on conflict do nothing`, [designId]);
    const own = (await call('artist', 'GET', '/api/artists/SIM-A001/scorecard')).body;
    expect(own.averageStars).toBeUndefined();
    expect(own.sample).toMatch(/early signals/);
    expect((await call('sm', 'GET', '/api/artists/SIM-A001/scorecard')).body.averageStars).toBe(4);
    expect((await call('artist2', 'GET', '/api/artists/SIM-A001/scorecard')).status).toBe(404);
  });
  it('artists can set their own status (e.g. on a tattoo)', async () => {
    expect((await call('artist', 'POST', '/api/artists/SIM-A001/status', { status: 'tattooing', minutes: 120 })).status).toBe(200);
    expect((await call('artist', 'POST', '/api/artists/SIM-A002/status', { status: 'tattooing' })).status).toBe(404);
  });
});

describe('health', () => {
  it('administrators see system health; others do not', async () => {
    const h = (await call('admin', 'GET', '/api/admin/health')).body;
    expect(h.database.migrations.length).toBeGreaterThanOrEqual(7);
    expect(h.crm.mode).toBe('simulator');
    expect(h.ai.realClientDataApproved).toBe(false);
    expect((await call('sm', 'GET', '/api/admin/health')).status).toBe(403);
  });
});

describe('quality and NPS', () => {
  it('NPS = promoters − detractors; confidential to Cluster Manager and above', async () => {
    const ids = (await db.query<{ id: string }>(`select id from designs where studio_code = 'SIM01' order by id limit 4`)).map((r) => r.id);
    await db.query(`delete from feedback where kind = 'nps'`);
    for (const [i, score] of [10, 9, 7, 3].entries()) await db.query(`insert into feedback(design_id, kind, score) values ($1,'nps',$2)`, [ids[i], score]);
    const q = (await call('director', 'GET', '/api/quality/summary')).body;
    expect(q.nps).toBe(25); // (2 promoters − 1 detractor) / 4
    expect((await call('sm', 'GET', '/api/quality/summary')).status).toBe(403);
    expect((await call('artist', 'GET', '/api/quality/summary')).status).toBe(403);
    expect((await call('cm', 'GET', '/api/quality/summary')).status).toBe(200);
  });
});
