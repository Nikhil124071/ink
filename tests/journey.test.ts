/**
 * The complete ADI journey (directive §4), end to end through the real API:
 * CES request → registry → recommendation → assignment → in progress → version upload →
 * quality gate → share → client changes → revision → re-share → client approval →
 * appointment recommendation → reserve → confirm → completion → feedback → aftercare.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../server/db';
import { handle } from '../server/router';
import { seedSimulated } from '../server/seed';
import { freshDb } from './helpers/db';

let db: Db;
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex').toString('base64');
const PDF = Buffer.from('%PDF-1.4\n%test\n').toString('base64');

async function call(who: string | null, method: string, path: string, body?: unknown) {
  const h: Record<string, string> = { 'content-type': 'application/json', origin: 'https://app.test' };
  if (who) h['x-dev-user'] = `${who}@sim.aliens.test`;
  const res = await handle(new Request(`http://local${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), { db });
  const ct = res.headers.get('content-type') ?? '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()), headers: res.headers };
}
const tokenOf = (link: string) => link.split('/c/')[1];
const allChecks = (ok = true) => Object.fromEntries(QUALITY.map((c, i) => [c, ok || i !== 4]));
let QUALITY: string[] = [];

beforeAll(async () => {
  db = await freshDb();
  await seedSimulated(db, { designs: 40 });
}, 120_000);

describe('complete design journey', () => {
  let id: string;
  let link1: string;
  let link2: string;

  it('CES raises the request; the brief check reports gaps', async () => {
    const r = await call('ces', 'POST', '/api/designs', { studioCode: 'SIM01', clientName: 'Sim Journey', brief: 'Koi fish with waves, black and grey, on the forearm, medium size', category: 'Japanese', complexity: 'medium', tattooValue: 30000, advanceReceived: 10000, requestKey: `journey-${Date.now()}` });
    expect(r.status).toBe(201);
    id = r.body.design.id;
    expect(r.body.design.briefScore).toBe(100);
    const weak = await call('ces', 'POST', '/api/designs', { studioCode: 'SIM01', clientName: 'Sim Weak', brief: 'Something nice for me', category: 'Minimal', complexity: 'small', requestKey: `weak-${Date.now()}` });
    expect(weak.body.design.briefGaps.length).toBeGreaterThan(0);
    QUALITY = (await call('sm', 'GET', '/api/quality-checks')).body;
    expect(QUALITY).toHaveLength(12);
  });

  it('Studio Manager assigns the recommended artist (Sim Artist 001 for this journey)', async () => {
    const r = await call('sm', 'POST', `/api/designs/${id}/assign`, { artistId: 'SIM-A001', reason: 'Journey test: assign the test persona' });
    expect(r.status).toBe(200);
    expect((await call('artist', 'PATCH', `/api/designs/${id}`, { stage: 'in_progress' })).body.stage).toBe('in_progress');
  });

  it('artist uploads version 1; wrong file types are refused', async () => {
    expect((await call('artist', 'POST', `/api/designs/${id}/versions`, { filename: 'v1.png', mime: 'image/png', dataBase64: PDF })).status).toBe(400);
    expect((await call('artist', 'POST', `/api/designs/${id}/versions`, { filename: 'v1.exe', mime: 'application/x-msdownload', dataBase64: PNG })).status).toBe(400);
    const r = await call('artist', 'POST', `/api/designs/${id}/versions`, { filename: 'koi v1.png', mime: 'image/png', dataBase64: PNG });
    expect(r.status).toBe(201);
    expect(r.body[0]).toMatchObject({ version: 1, qualityStatus: 'pending' });
  });

  it('files are private: the studio can open them, another artist cannot', async () => {
    const fileId = (await call('sm', 'GET', `/api/designs/${id}/versions`)).body[0].fileId;
    const ok = await call('sm', 'GET', `/api/files/${fileId}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/png');
    expect(ok.headers.get('cache-control')).toContain('no-store');
    expect((await call('artist2', 'GET', `/api/files/${fileId}`)).status).toBe(404);
  });

  it('sharing is blocked until the quality review passes; artists cannot review their own work', async () => {
    expect((await call('artist', 'POST', `/api/designs/${id}/share`, { version: 1 })).status).toBe(400);
    expect((await call('artist', 'POST', `/api/designs/${id}/quality`, { version: 1, checks: allChecks() })).status).toBe(403);
    const failed = await call('sm', 'POST', `/api/designs/${id}/quality`, { version: 1, checks: allChecks(false), note: 'Proportions off' });
    expect(failed.body.status).toBe('failed');
    expect((await call('artist', 'POST', `/api/designs/${id}/share`, { version: 1 })).status).toBe(400);
    expect((await call('sm', 'POST', `/api/designs/${id}/quality`, { version: 1, checks: allChecks() })).body.status).toBe('passed');
    const s = await call('artist', 'POST', `/api/designs/${id}/share`, { version: 1 });
    expect(s.status).toBe(200);
    link1 = s.body.link;
    expect(link1.startsWith('https://app.test/c/')).toBe(true);
  });

  it('the client sees only their design: no prices, no internal notes, no other records', async () => {
    const v = await call(null, 'GET', `/api/client/${tokenOf(link1)}`);
    expect(v.status).toBe(200);
    expect(v.body.status).toBe('awaiting_decision');
    expect(JSON.stringify(v.body)).not.toMatch(/tattooValue|advance|balance|score|quality|artistId|studioCode|SIM-A/);
    expect((await call(null, 'GET', `/api/client/${tokenOf(link1)}/file`)).status).toBe(200);
    expect((await call(null, 'GET', '/api/client/not-a-real-token-but-long-enough-xxxxxxxxxxxxxxxxx')).status).toBe(404);
  });

  it('client requests changes (a note is required); the link is single-use', async () => {
    expect((await call(null, 'POST', `/api/client/${tokenOf(link1)}/decision`, { decision: 'changes' })).status).toBe(400);
    const r = await call(null, 'POST', `/api/client/${tokenOf(link1)}/decision`, { decision: 'changes', note: 'Make the waves bigger' });
    expect(r.body.status).toBe('changes_requested');
    expect((await call(null, 'POST', `/api/client/${tokenOf(link1)}/decision`, { decision: 'approve' })).status).toBe(409);
    expect((await call('sm', 'GET', `/api/designs/${id}`)).body.stage).toBe('revision');
  });

  it('revision: version 2 is reviewed and shared; the old link stops working', async () => {
    await call('artist', 'POST', `/api/designs/${id}/versions`, { filename: 'koi v2.pdf', mime: 'application/pdf', dataBase64: PDF });
    await call('sm', 'POST', `/api/designs/${id}/quality`, { version: 2, checks: allChecks() });
    const s = await call('artist', 'POST', `/api/designs/${id}/share`, { version: 2 });
    link2 = s.body.link;
    // The used link keeps showing what the client decided, and can never act again.
    expect((await call(null, 'GET', `/api/client/${tokenOf(link1)}`)).body.status).toBe('changes_requested');
    expect((await call(null, 'POST', `/api/client/${tokenOf(link1)}/decision`, { decision: 'approve' })).status).toBe(409);
  });

  it('two taps on Approve at once record one approval of version 2', async () => {
    const both = await Promise.all([1, 2].map(() => call(null, 'POST', `/api/client/${tokenOf(link2)}/decision`, { decision: 'approve' })));
    expect(both.map((b) => b.status).sort()).toEqual([200, 409]);
    const d = (await call('sm', 'GET', `/api/designs/${id}`)).body;
    expect(d).toMatchObject({ stage: 'approved', approvalStatus: 'approved', approvedVersion: 2 });
    expect(d.approvedAt).toBeTruthy();
  });

  let apt: string;
  it('appointment: recommended slot → reserve → request → confirm (design moves to appointment confirmed)', async () => {
    const slots = (await call('sm', 'GET', `/api/designs/${id}/slots`)).body;
    const pick = slots.recommended.find((s: { artistId: string }) => s.artistId === 'SIM-A001') ?? slots.recommended[0];
    const r = await call('sm', 'POST', '/api/appointments', { designId: id, artistId: pick.artistId, station: pick.station ?? undefined, date: pick.date, start: pick.start, end: pick.end, idempotencyKey: `j-${Date.now()}` });
    expect(r.status).toBe(201);
    apt = r.body.appointment.id;
    await call('sm', 'POST', `/api/appointments/${apt}/request-confirmation`);
    expect((await call('sm', 'POST', `/api/appointments/${apt}/confirm`, { evidence: 'Client confirmed in chat' })).body.state).toBe('confirmed');
    expect((await call('sm', 'GET', `/api/designs/${id}`)).body.stage).toBe('appointment_confirmed');
    // The design was already approved: only the confirmation step is left open, nothing overdue.
    const open = (await call('sm', 'GET', `/api/designs/${id}/tasks`)).body.filter((t: { state: string; appointmentId: string }) => t.appointmentId === apt && t.state === 'open');
    expect(open.map((t: { step: string }) => t.step)).toEqual(['Appointment confirmation']);
  });

  it('completion: tattoo completed, planning tasks closed, aftercare Day 0/7/45/60 scheduled', async () => {
    expect((await call('sm', 'POST', `/api/appointments/${apt}/complete`)).body.state).toBe('completed');
    expect((await call('sm', 'GET', `/api/designs/${id}`)).body.stage).toBe('tattoo_completed');
    const ac = (await call('sm', 'GET', '/api/aftercare')).body.filter((c: { designId: string }) => c.designId === id);
    expect(ac.map((c: { day: number }) => c.day)).toEqual([0, 7, 45, 60]);
  });

  it('feedback: stars and NPS stored separately, once; the artist cannot see them', async () => {
    expect((await call(null, 'GET', `/api/client/${tokenOf(link2)}`)).body.canGiveFeedback).toBe(true);
    expect((await call(null, 'POST', `/api/client/${tokenOf(link2)}/feedback`, { stars: 5, nps: 9 })).status).toBe(200);
    expect((await call(null, 'POST', `/api/client/${tokenOf(link2)}/feedback`, { stars: 1 })).status).toBe(409);
    const f = await db.query<{ kind: string; score: number }>(`select kind, score from feedback where design_id = $1 order by kind`, [id]);
    expect(f).toEqual([{ kind: 'nps', score: 9 }, { kind: 'stars', score: 5 }]);
    expect(JSON.stringify((await call('artist', 'GET', `/api/designs/${id}`)).body)).not.toMatch(/stars|nps/i);
  });

  it('an aftercare concern goes to a person (Studio Manager escalation)', async () => {
    const c = (await call('sm', 'GET', '/api/aftercare')).body.find((x: { designId: string; day: number }) => x.designId === id && x.day === 7);
    expect((await call('sm', 'PATCH', `/api/aftercare/${c.id}`, { status: 'concern', note: 'Still red and itchy (synthetic)' })).status).toBe(200);
    const e = await db.query<{ owner_role: string; note: string }>(`select owner_role, note from escalations where design_id = $1`, [id]);
    expect(e).toContainEqual({ owner_role: 'studio_manager', note: 'Aftercare concern' });
  });

  it('the history shows every stage in order', async () => {
    const h = (await call('sm', 'GET', `/api/designs/${id}`)).body.stageHistory.map((s: { to_stage: string }) => s.to_stage);
    expect(h).toEqual(['request_raised', 'artist_assigned', 'in_progress', 'first_draft_shared', 'revision', 'first_draft_shared', 'approved', 'appointment_confirmed', 'tattoo_completed']);
  });
});
