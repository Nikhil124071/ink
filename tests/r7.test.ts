/** R7: search, saved filters, notification centre, executive overview. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../server/db';
import { queueAlert } from '../server/notify';
import { handle } from '../server/router';
import { seedCrmSimulator, seedSimulated } from '../server/seed';
import { freshDb } from './helpers/db';

let db: Db;
const call = async (who: string, method: string, path: string, b?: unknown) => {
  const res = await handle(new Request(`http://local${path}`, { method, headers: { 'content-type': 'application/json', 'x-dev-user': `${who}@sim.aliens.test` }, body: b === undefined ? undefined : JSON.stringify(b) }), { db });
  return { status: res.status, body: await res.json() };
};
let own: string;
let other: string;

beforeAll(async () => {
  db = await freshDb();
  await seedSimulated(db, { designs: 60 });
  await seedCrmSimulator(db);
  own = (await db.query<{ id: string }>(`update designs set artist_id = 'SIM-A001', client_name = 'Zebra Own' where id = (select id from designs where studio_code = 'SIM01' order by id limit 1) returning id`))[0].id;
  other = (await db.query<{ id: string }>(`update designs set client_name = 'Zebra Other' where id = (select id from designs where studio_code = 'SIM02' order by id limit 1) returning id`))[0].id;
}, 120_000);

describe('global search', () => {
  it('finds designs, artists and appointments within the caller scope only', async () => {
    const dir = (await call('director', 'GET', '/api/search?q=zebra')).body;
    expect(dir.results.map((r: { id: string }) => r.id)).toEqual(expect.arrayContaining([own, other]));
    const sm = (await call('sm', 'GET', '/api/search?q=zebra')).body;
    expect(sm.results.map((r: { id: string }) => r.id)).toEqual([own]);
    const art = (await call('artist', 'GET', '/api/search?q=zebra')).body;
    expect(art.results.map((r: { id: string }) => r.id)).toEqual([own]);
    expect((await call('artist2', 'GET', '/api/search?q=zebra')).body.results).toEqual([]);
    expect((await call('artist', 'GET', '/api/search?q=Sim Artist')).body.results.filter((r: { kind: string }) => r.kind === 'artist')).toEqual([]);
    expect((await call('sm', 'GET', '/api/search?q=Sim Artist 00')).body.results.some((r: { kind: string }) => r.kind === 'artist')).toBe(true);
  });
  it('rejects very short queries and treats wildcards literally', async () => {
    expect((await call('sm', 'GET', '/api/search?q=z')).status).toBe(400);
    expect((await call('director', 'GET', '/api/search?q=%25%25')).body.results).toEqual([]);
  });
});

describe('saved filters', () => {
  it('are personal: saved, listed, replaced by name, deleted only by their owner', async () => {
    const r = await call('sm', 'POST', '/api/filters', { screen: 'actions', name: 'Urgent replies', params: { category: 'reply_waiting' } });
    expect(r.status).toBe(201);
    await call('sm', 'POST', '/api/filters', { screen: 'actions', name: 'Urgent replies', params: { category: 'deadline' } });
    const list = (await call('sm', 'GET', '/api/filters?screen=actions')).body;
    expect(list).toHaveLength(1);
    expect(list[0].params).toEqual({ category: 'deadline' });
    expect((await call('tl', 'GET', '/api/filters?screen=actions')).body).toEqual([]);
    expect((await call('tl', 'DELETE', `/api/filters/${r.body.id}`)).status).toBe(404);
    expect((await call('sm', 'POST', '/api/filters', { screen: 'Actions!', name: 'x', params: {} })).status).toBe(400);
    expect((await call('sm', 'DELETE', `/api/filters/${r.body.id}`)).status).toBe(200);
  });
});

describe('notification centre', () => {
  it('shows my role alerts and personal notices; marking read is per person', async () => {
    await queueAlert(db, { designId: own, studioCode: 'SIM01', kind: 'reply_breach', roles: ['studio_manager', 'artist'], message: 'Client waiting', dedupe: 'nc-1' });
    const sm = (await call('sm', 'GET', '/api/notifications')).body;
    expect(sm.unread).toBeGreaterThanOrEqual(1);
    const id = sm.items[0].id;
    expect((await call('artist2', 'POST', `/api/notifications/${id}/read`)).status).toBe(404);
    expect((await call('sm', 'POST', `/api/notifications/${id}/read`)).status).toBe(200);
    expect((await call('sm', 'GET', '/api/notifications')).body.unread).toBe(sm.unread - 1);
    expect((await call('sm', 'POST', '/api/notifications/read-all')).status).toBe(200);
    expect((await call('sm', 'GET', '/api/notifications')).body.unread).toBe(0);
    expect((await call('artist', 'GET', '/api/notifications')).body.unread).toBeGreaterThanOrEqual(1); // the artist's copy is untouched
  });
});

describe('executive overview', () => {
  it('summarises business, operations, client experience, design, workforce and decisions', async () => {
    const e = (await call('director', 'GET', '/api/executive')).body;
    for (const k of ['business', 'operations', 'clientExperience', 'designPerformance', 'workforce', 'decisions']) expect(e).toHaveProperty(k);
    expect(e.business.booked).toBeGreaterThan(0);
    expect(e.dataSources).toEqual(['simulated']);
    expect(e.decisions.every((d: { text: string; link: string }) => d.text && d.link)).toBe(true);
  });
  it('is leadership only; roles without financials get no money', async () => {
    expect((await call('sm', 'GET', '/api/executive')).status).toBe(403);
    expect((await call('artist', 'GET', '/api/executive')).status).toBe(403);
    expect((await call('designops', 'GET', '/api/executive')).body.business).not.toBeNull();
    const cm = (await call('cm', 'GET', '/api/executive')).body;
    expect(cm.workforce.artists).toBe(50); // cluster SIM-C1 = 5 studios x 10 simulated artists
  });
});
