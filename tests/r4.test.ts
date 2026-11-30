/** R4: Artist Intelligence, Action Centre, distributed rate limiting. */
import { beforeAll, describe, expect, it } from 'vitest';
import { capacitySignal, normalisedScorecard, redistribution, skillCoverage, staffingForecast, trainingRecommendations } from '../src/core/artistIntel';
import type { Db } from '../server/db';
import { rateLimit } from '../server/http';
import { refreshActions } from '../server/actions';
import { handle } from '../server/router';
import { seedCrmSimulator, seedSimulated } from '../server/seed';
import { freshDb } from './helpers/db';

// ── Pure core ───────────────────────────────────────────────────────────────

describe('skill coverage', () => {
  const rows = [
    { artistId: 'a1', studioCode: 'S1', skill: 'Japanese', level: 4, validated: true },
    { artistId: 'a2', studioCode: 'S1', skill: 'Japanese', level: 5, validated: false },
    { artistId: 'a3', studioCode: 'S2', skill: 'Realism', level: 3, validated: true },
  ];
  const c = skillCoverage(['Japanese', 'Realism', 'Mandala', 'Lettering'], rows, { Japanese: 20, Mandala: 3 });
  it('counts only validated levels; unverified claims are reported, never counted', () => {
    const j = c.find((x) => x.skill === 'Japanese')!;
    expect(j).toMatchObject({ verifiedArtists: 1, specialists: 1, unverifiedClaims: 1, status: 'thin' });
    expect(j.reason).toMatch(/1 unverified level/);
  });
  it('flags demand with no verified artist as a gap', () => {
    expect(c.find((x) => x.skill === 'Mandala')).toMatchObject({ status: 'gap', loadPerArtist: null });
    expect(c.find((x) => x.skill === 'Lettering')!.status).toBe('no_demand');
  });
});

describe('normalised scorecard', () => {
  it('weights by complexity and normalises productivity by available hours', () => {
    const r = normalisedScorecard({
      approvedDesigns: [
        { complexity: 'complex', onTime: true, firstDraft: false, revisions: 2 },
        { complexity: 'small', onTime: false, firstDraft: true, revisions: 0 },
      ],
      availableHours: 80, replyChecks: 10, replyBreaches: 1, stars: [5, 4], trainingCompleted: 1, trainingAssigned: 2,
    });
    const v = Object.fromEntries(r.lines.map((l) => [l.metric, l.value]));
    expect(v['On-time delivery']).toBe(88); // complex (weight 7) on time, small (weight 1) late → 7/8
    expect(v['First-draft approval']).toBe(13);
    expect(v['Productivity']).toBe(8); // 16 effort hours in 80 h → 8 per 40 h
    expect(v['Reply SLA compliance']).toBe(90);
    expect(r.sampleWarning).toMatch(/early signals/);
    expect(r.lines.every((l) => l.explanation.length > 10)).toBe(true);
  });
  it('gives no number rather than a fake zero when there is no data', () => {
    const r = normalisedScorecard({ approvedDesigns: [], availableHours: 0, replyChecks: 0, replyBreaches: 0, stars: [], trainingCompleted: 0, trainingAssigned: 0 });
    expect(r.lines.every((l) => l.value === null)).toBe(true);
  });
});

describe('capacity signals (operational, not medical)', () => {
  it('normal, approaching, overloaded, intervention', () => {
    expect(capacitySignal({ scheduledHours7: 60, tattooHours7: 20, pendingDesignHours: 10, consecutiveWorkDays: 3, deadlinesNext48h: 0 }).level).toBe('normal');
    expect(capacitySignal({ scheduledHours7: 60, tattooHours7: 40, pendingDesignHours: 12, consecutiveWorkDays: 3, deadlinesNext48h: 0 }).level).toBe('approaching');
    expect(capacitySignal({ scheduledHours7: 60, tattooHours7: 50, pendingDesignHours: 20, consecutiveWorkDays: 3, deadlinesNext48h: 0 }).level).toBe('overloaded');
    const x = capacitySignal({ scheduledHours7: 60, tattooHours7: 50, pendingDesignHours: 20, consecutiveWorkDays: 11, deadlinesNext48h: 3 });
    expect(x.level).toBe('intervention');
    expect(x.reasons.join(' ')).toMatch(/11 working days in a row/);
  });
  it('suggests moves to same-skill artists with spare hours, own studio first', () => {
    const moves = redistribution([
      { id: 'o', studioCode: 'S1', level: 'overloaded', spareHours: 0, crossStudio: false, skills: ['Japanese'], clusterId: 'C' },
      { id: 'x', studioCode: 'S2', level: 'normal', spareHours: 20, crossStudio: true, skills: ['Japanese'], clusterId: 'C' },
      { id: 'y', studioCode: 'S1', level: 'normal', spareHours: 6, crossStudio: false, skills: ['Japanese', 'Realism'], clusterId: 'C' },
      { id: 'z', studioCode: 'S1', level: 'normal', spareHours: 30, crossStudio: false, skills: ['Mandala'], clusterId: 'C' },
    ]);
    expect(moves).toEqual([expect.objectContaining({ from: 'o', to: 'y', crossStudio: false })]);
  });
});

describe('staffing forecast', () => {
  const flat = (h: number) => Array(12).fill(h);
  it('a gap covered by spare cluster capacity is a scheduling problem, not hiring', () => {
    const f = staffingForecast([
      { studioCode: 'A', clusterId: 'C', weeklyDemandHours: flat(60), weeklyCapacityHours: 40, artists: 4, missingSkills: [] },
      { studioCode: 'B', clusterId: 'C', weeklyDemandHours: flat(10), weeklyCapacityHours: 60, artists: 6, missingSkills: [] },
    ], [30]);
    expect(f.find((x) => x.studioCode === 'A')).toMatchObject({ kind: 'scheduling', artistsNeeded: 0 });
    expect(f.find((x) => x.studioCode === 'B')!.kind).toBe('none');
  });
  it('a gap beyond the cluster becomes a hiring estimate with reasons', () => {
    const f = staffingForecast([{ studioCode: 'A', clusterId: 'C', weeklyDemandHours: flat(100), weeklyCapacityHours: 40, artists: 4, missingSkills: ['Mandala'] }], [90]);
    expect(f[0].kind).toBe('hiring');
    expect(f[0].artistsNeeded).toBe(3); // 60 h/week gap ÷ 20 h per artist
    expect(f[0].reasons.join(' ')).toMatch(/Mandala/);
  });
  it('rising demand forecasts a larger gap at longer horizons', () => {
    const rising = Array.from({ length: 12 }, (_, i) => 30 + i * 2);
    const f = staffingForecast([{ studioCode: 'A', clusterId: 'C', weeklyDemandHours: rising, weeklyCapacityHours: 50, artists: 5, missingSkills: [] }]);
    const gaps = f.map((x) => x.gapHours);
    expect(gaps[3]).toBeGreaterThan(gaps[0]);
  });
});

describe('training recommendations need evidence', () => {
  it('recommends only from flags, verified gaps, repeated quality failures, revisions or SLA patterns', () => {
    const r = trainingRecommendations({
      artistId: 'a', studioGaps: ['Mandala', 'Lettering'], revisionsPerDesign: 2.5, replyBreaches: 1,
      skills: [{ skill: 'Mandala', level: 2, validated: true, trainingNeeded: false }, { skill: 'Lettering', level: 3, validated: false, trainingNeeded: false }],
      qualityFailures: [{ check: 'Placement fits', count: 3 }, { check: 'Line weight', count: 1 }],
    });
    expect(r.map((x) => x.topic)).toEqual(['Mandala development', 'Quality: Placement fits', 'Briefing and first-draft accuracy']);
    expect(r.every((x) => x.evidence)).toBe(true);
  });
});

// ── Database-backed ─────────────────────────────────────────────────────────

let db: Db;
const call = async (who: string, method: string, path: string, b?: unknown) => {
  const res = await handle(new Request(`http://local${path}`, { method, headers: { 'content-type': 'application/json', 'x-dev-user': `${who}@sim.aliens.test` }, body: b === undefined ? undefined : JSON.stringify(b) }), { db });
  return { status: res.status, body: await res.json() };
};
let waitingDesign: string;
let hvDesign: string;

beforeAll(async () => {
  db = await freshDb();
  await seedSimulated(db, { designs: 80 });
  await seedCrmSimulator(db);
  const ids = (await db.query<{ id: string }>(`select id from designs where studio_code = 'SIM01' order by id limit 3`)).map((r) => r.id);
  [waitingDesign, hvDesign] = ids;
  const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000).toISOString();
  await db.query(`update designs set artist_id = 'SIM-A001', stage = 'in_progress', archived_at = null, last_client_message_at = $2, last_artist_message_at = null, design_deadline = now() + interval '10 days' where id = $1`, [waitingDesign, threeDaysAgo]);
  await db.query(`update designs set artist_id = 'SIM-A002', stage = 'in_progress', archived_at = null, value_band = 'high_value', design_deadline = now() - interval '1 day', last_client_message_at = null where id = $1`, [hvDesign]);
}, 180_000);

describe('distributed rate limit', () => {
  it('two server instances share one counter in the database', async () => {
    const key = `test:${Date.now()}`;
    const now = new Date();
    for (let i = 0; i < 5; i++) await rateLimit(db, key, 5, now); // "instance A"
    await expect(rateLimit(db, key, 5, now)).rejects.toThrow(/Too many/); // "instance B" sees A's hits
    await expect(rateLimit(db, key, 5, new Date(now.getTime() + 61_000))).resolves.toBeUndefined(); // next minute
  });
  it('concurrent hits are counted atomically', async () => {
    const key = `burst:${Date.now()}`;
    const r = await Promise.allSettled(Array.from({ length: 12 }, () => rateLimit(db, key, 10)));
    expect(r.filter((x) => x.status === 'rejected').length).toBe(2);
  });
});

describe('Action Centre', () => {
  it('raises accountable actions with owner, deadline, evidence and impact', async () => {
    const r = await refreshActions(db);
    expect(r.created).toBeGreaterThan(0);
    const reply = (await db.query<Record<string, unknown>>(`select * from actions where design_id = $1 and category = 'reply_waiting'`, [waitingDesign]))[0];
    expect(reply).toMatchObject({ severity: 'high', owner_role: 'artist', status: 'open', data_source: 'simulated' });
    expect(reply.id).toMatch(/^ACT-\d{6}$/);
    expect((reply.evidence as string[]).length).toBeGreaterThan(0);
    const hv = (await db.query<Record<string, unknown>>(`select * from actions where design_id = $1 and category = 'high_value_risk'`, [hvDesign]))[0];
    expect(hv).toMatchObject({ severity: 'critical', owner_role: 'studio_manager' });
    expect(Number(hv.revenue_impact)).toBeGreaterThan(0);
  });
  it('is idempotent: refreshing again creates nothing new', async () => {
    const before = (await db.query<{ n: number }>(`select count(*)::int n from actions`))[0].n;
    const r = await refreshActions(db);
    expect(r.created).toBe(0);
    expect((await db.query<{ n: number }>(`select count(*)::int n from actions`))[0].n).toBe(before);
  });
  it('each role gets its own queue; artists never see revenue actions', async () => {
    const mine = (await call('artist', 'GET', '/api/actions')).body;
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((a: { category: string; revenueImpact: unknown }) => !['revenue_gap', 'recovery', 'high_value_risk'].includes(a.category) && a.revenueImpact === null)).toBe(true);
    expect(mine.some((a: { designId: string }) => a.designId === hvDesign)).toBe(false); // assigned to artist 002
    const sm = (await call('sm', 'GET', '/api/actions')).body;
    expect(sm.every((a: { studioCode: string }) => a.studioCode === 'SIM01')).toBe(true);
    expect(sm[0].severity).toBe('critical'); // prioritised
    const ces = (await call('ces', 'GET', '/api/actions')).body;
    expect(ces.every((a: { ownerRole: string }) => a.ownerRole === 'ces')).toBe(true);
  });
  it('closing requires a note; problems that clear auto-resolve with history', async () => {
    const id = (await db.query<{ id: string }>(`select id from actions where design_id = $1 and category = 'reply_waiting'`, [waitingDesign]))[0].id;
    expect((await call('artist', 'PATCH', `/api/actions/${id}`, { status: 'resolved' })).status).toBe(400);
    expect((await call('artist', 'PATCH', `/api/actions/${id}`, { status: 'dismissed', note: 'not mine really' })).status).toBe(403);
    expect((await call('artist2', 'PATCH', `/api/actions/${id}`, { status: 'in_progress' })).status).toBe(404);
    expect((await call('artist', 'PATCH', `/api/actions/${id}`, { status: 'in_progress' })).status).toBe(200);
    await db.query(`update designs set last_artist_message_at = now() where id = $1`, [waitingDesign]);
    const r = await refreshActions(db);
    expect(r.autoResolved).toBeGreaterThanOrEqual(1);
    const got = (await call('artist', 'GET', `/api/actions/${id}`)).body;
    expect(got.status).toBe('auto_resolved');
    expect(got.history.map((h: { event: string }) => h.event)).toEqual(['created', 'started', 'auto_resolved']);
  });
  it('a manually closed problem that persists reopens after 24 hours', async () => {
    const id = (await db.query<{ id: string }>(`select id from actions where design_id = $1 and category = 'high_value_risk'`, [hvDesign]))[0].id;
    expect((await call('sm', 'PATCH', `/api/actions/${id}`, { status: 'resolved', note: 'Called the client' })).status).toBe(200);
    await refreshActions(db);
    expect((await db.query<{ status: string }>(`select status from actions where id = $1`, [id]))[0].status).toBe('resolved');
    await refreshActions(db, new Date(Date.now() + 25 * 3_600_000));
    expect((await db.query<{ status: string }>(`select status from actions where id = $1`, [id]))[0].status).toBe('open');
  });
  it('managers can reassign within the studio only; stats measure accountability', async () => {
    const id = (await db.query<{ id: string }>(`select id from actions where studio_code = 'SIM01' and status = 'open' limit 1`))[0].id;
    const tl = (await db.query<{ id: string }>(`select id from users where email = 'tl@sim.aliens.test'`))[0].id;
    const ces2 = (await db.query<{ id: string }>(`select id from users where email = 'cm@sim.aliens.test'`))[0].id;
    expect((await call('sm', 'PATCH', `/api/actions/${id}`, { ownerUser: tl, note: 'TL to handle' })).status).toBe(200);
    expect((await call('sm', 'PATCH', `/api/actions/${id}`, { ownerUser: ces2 })).status).toBe(400);
    const s = (await call('sm', 'GET', '/api/actions/stats')).body;
    expect(s.open).toBeGreaterThan(0);
    expect(s.closedInPeriod).toBeGreaterThanOrEqual(1);
    expect((await call('artist', 'GET', '/api/actions/stats')).status).toBe(403);
  });
});

describe('skills and profiles', () => {
  it('coverage counts verified skills only; artists cannot see it', async () => {
    const before = (await call('designops', 'GET', '/api/skills/coverage?studio=SIM01')).body;
    expect(before.method).toMatch(/Verified/);
    const jp0 = before.coverage.find((c: { skill: string }) => c.skill === 'Japanese').verifiedArtists;
    await call('designops', 'PUT', '/api/artists/SIM-A003/skills', { skills: { Japanese: 4 }, evidence: 'Portfolio review (simulated)' });
    const after = (await call('designops', 'GET', '/api/skills/coverage?studio=SIM01')).body;
    expect(after.coverage.find((c: { skill: string }) => c.skill === 'Japanese').verifiedArtists).toBe(jp0 + 1);
    expect((await call('artist', 'GET', '/api/skills/coverage')).status).toBe(403);
  });
  it('the catalogue is configurable by artistry leaders only', async () => {
    expect((await call('sm', 'POST', '/api/skills/catalog', { skill: 'Biomechanical' })).status).toBe(403);
    expect((await call('designops', 'POST', '/api/skills/catalog', { skill: 'Biomechanical' })).status).toBe(201);
    expect((await call('sm', 'GET', '/api/skills/catalog')).body.map((s: { skill: string }) => s.skill)).toContain('Biomechanical');
  });
  it('profile: own artist sees it without private ratings; other artists cannot', async () => {
    const own = (await call('artist', 'GET', '/api/artists/SIM-A001/profile')).body;
    expect(own.scorecard.lines.map((l: { metric: string }) => l.metric)).not.toContain('Client rating');
    expect(own.capacity.note).toMatch(/not a health assessment/);
    expect(own.trainingRecommendations).toEqual([]);
    expect((await call('artist2', 'GET', '/api/artists/SIM-A001/profile')).status).toBe(404);
    const mgr = (await call('sm', 'GET', '/api/artists/SIM-A001/profile')).body;
    expect(mgr.scorecard.lines.map((l: { metric: string }) => l.metric)).toContain('Client rating');
  });
  it('managers correct inaccurate records with a reason; the correction is applied and audited', async () => {
    await db.query(`update designs set approved_at = now(), approved_version = 1, design_deadline = now() - interval '2 days' where id = $1`, [waitingDesign]);
    const before = (await call('sm', 'GET', '/api/artists/SIM-A001/profile')).body.scorecard.lines.find((l: { metric: string }) => l.metric === 'On-time delivery').value;
    expect(before).toBe(0);
    expect((await call('artist', 'POST', '/api/artists/SIM-A001/corrections', { designId: waitingDesign, metric: 'on_time', reason: 'Client asked to pause for a week' })).status).toBe(403);
    expect((await call('sm', 'POST', '/api/artists/SIM-A001/corrections', { designId: waitingDesign, metric: 'on_time', reason: 'short' })).status).toBe(400);
    expect((await call('sm', 'POST', '/api/artists/SIM-A001/corrections', { designId: waitingDesign, metric: 'on_time', reason: 'Client asked to pause for a week' })).status).toBe(201);
    const after = (await call('sm', 'GET', '/api/artists/SIM-A001/profile')).body;
    expect(after.scorecard.lines.find((l: { metric: string }) => l.metric === 'On-time delivery').value).toBe(100);
    expect(after.corrections).toHaveLength(1);
    expect((await db.query(`select 1 from audit_log where action = 'scorecard.correct'`)).length).toBe(1);
  });
});

describe('capacity, CES consultation routing and lobby', () => {
  it('matrix shows live state per artist and consultation capacity per studio', async () => {
    const m = (await call('ces', 'GET', '/api/capacity?studio=SIM01')).body;
    expect(m.studios[0].studioCode).toBe('SIM01');
    expect(m.artists[0]).toHaveProperty('nowLabel');
    expect(m.artists[0].forecast).toHaveLength(7);
    expect((await call('artist', 'GET', '/api/capacity')).status).toBe(403);
  });
  it('refuses a consultation for a full studio unless CES records why; never stores contact details', async () => {
    // Make every SIM01 artist busy so the studio is full.
    await db.query(`insert into artist_status(artist_id, status, starts_at, expected_end, source) select id, 'tattooing', now() - interval '1 minute', now() + interval '2 hours', 'test' from artists where studio_code = 'SIM01'`);
    const m = (await call('ces', 'GET', '/api/capacity?studio=SIM01&days=1')).body;
    if (m.studios[0].consultation.status === 'full') {
      const r = await call('ces', 'POST', '/api/lobby', { studio: 'SIM01', clientLabel: 'Priya', purpose: 'consultation' });
      expect(r.body.created).toBe(false);
      expect(r.body.warning).toMatch(/no free artist/);
      expect((await call('ces', 'POST', '/api/lobby', { studio: 'SIM01', clientLabel: 'Priya', purpose: 'consultation', overrideReason: 'Client booked this studio specifically' })).status).toBe(201);
    }
    expect((await call('ces', 'POST', '/api/lobby', { studio: 'SIM01', clientLabel: 'p@x.com', purpose: 'enquiry' })).status).toBe(400);
    expect((await call('ces', 'POST', '/api/lobby', { studio: 'SIM05', clientLabel: 'R', purpose: 'enquiry' })).status).toBe(403);
    const lobby = (await call('ces', 'GET', '/api/lobby')).body;
    expect(lobby.every((l: { studioCode: string }) => ['SIM01', 'SIM02'].includes(l.studioCode))).toBe(true);
  });
  it('redistribution and forecast are for managers; forecast separates hiring from scheduling', async () => {
    expect((await call('artist', 'GET', '/api/capacity/redistribution')).status).toBe(403);
    expect((await call('sm', 'GET', '/api/capacity/redistribution')).body.note).toMatch(/not a health assessment/i);
    const f = (await call('designops', 'GET', '/api/workforce/forecast')).body;
    expect(f.studios).toHaveLength(14);
    expect(f.studios[0].forecasts.map((x: { horizonDays: number }) => x.horizonDays)).toEqual([30, 60, 90, 180]);
    expect(f.dataSources).toEqual(['simulated']);
    expect((await call('sm', 'GET', '/api/workforce/forecast')).status).toBe(403);
  });
});

describe('training', () => {
  let id: number;
  it('a plan needs a reason, objectives and a future date; the baseline is captured', async () => {
    expect((await call('sm', 'POST', '/api/training', { artistId: 'SIM-A001', topic: 'Mandala', objectives: 'x', targetDate: '2020-01-01' })).status).toBe(400);
    expect((await call('artist', 'POST', '/api/training', { artistId: 'SIM-A001', topic: 'Mandala', reason: 'Studio gap in Mandala', objectives: 'Symmetry and spacing', targetDate: '2099-01-01' })).status).toBe(403);
    const r = await call('sm', 'POST', '/api/training', { artistId: 'SIM-A001', topic: 'Mandala symmetry', skill: 'Mandala', reason: 'Studio gap in Mandala (coverage report)', objectives: 'Symmetry, spacing, line weight', targetDate: '2099-01-01', trainerArtistId: 'SIM-A003' });
    expect(r.status).toBe(201);
    expect(r.body.baseline).toHaveProperty('On-time delivery');
    id = r.body.id;
  });
  it('steps are enforced: planned → in progress → assessed (score + follow-up) → reviewed (effectiveness)', async () => {
    expect((await call('sm', 'PATCH', `/api/training/${id}`, { status: 'reviewed' })).status).toBe(400);
    expect((await call('sm', 'PATCH', `/api/training/${id}`, { status: 'in_progress' })).status).toBe(200);
    expect((await call('sm', 'PATCH', `/api/training/${id}`, { status: 'assessed', assessmentScore: 80 })).status).toBe(400);
    expect((await call('sm', 'PATCH', `/api/training/${id}`, { status: 'assessed', assessmentScore: 80, followUpOn: '2099-02-01' })).status).toBe(200);
    expect((await call('sm', 'PATCH', `/api/training/${id}`, { status: 'reviewed' })).status).toBe(200);
    const t = (await call('artist', 'GET', '/api/training?artist=SIM-A001')).body.find((x: { id: number }) => x.id === id);
    expect(t.status).toBe('reviewed');
    expect(t.effectiveness).toBeTruthy();
    expect((await call('artist2', 'GET', '/api/training?artist=SIM-A001')).body).toEqual([]);
    expect((await call('sm', 'GET', '/api/training/summary')).body.reviewed).toBe(1);
  });
});
