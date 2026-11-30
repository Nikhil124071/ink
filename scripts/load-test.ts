/**
 * Scalability test (R8). Runs the real router in-process against a real PostgreSQL database and
 * measures. Usage:
 *   TEST_DATABASE_URL=postgres://... npx tsx scripts/load-test.ts > docs/performance-run.json
 * In-process means no network or TLS time: real deployed latency will be higher by the round trip.
 */
import { performance } from 'node:perf_hooks';
import { freshDb } from '../tests/helpers/db';
import { seedCrmSimulator, seedSimulated } from '../server/seed';
import { handle } from '../server/router';
import { refreshActions } from '../server/actions';
import { dispatch, queueAlert } from '../server/notify';
import { runChatSync, type ChatMsg, type FetchPage } from '../server/chat/sync';
import { assist } from '../server/ai/gateway';
import { syncCrm } from '../server/zoho/sync';
import { crmAdapter } from '../server/zoho/adapter';
import { addDays, weekdayOf } from '../src/core/reversePlan';
import type { Db } from '../server/db';

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0);
};
const time = async <T,>(f: () => Promise<T>) => {
  const t = performance.now();
  const r = await f();
  return { ms: Math.round(performance.now() - t), r };
};

async function main() {
  if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a real PostgreSQL server.');
  const out: Record<string, unknown> = { startedAt: new Date().toISOString(), node: process.version, rssStartMb: Math.round(process.memoryUsage().rss / 1e6) };
  const db = (await freshDb()) as Db;

  // ── Data at the directive's scale ──
  out.seed = (await time(async () => {
    await seedSimulated(db, { designs: 600 });
    await seedCrmSimulator(db);
    await syncCrm(db, crmAdapter(db));
    await db.query(`insert into stations select code, s, true from studios, unnest(array['S1','S2','S3','S4']) s on conflict do nothing`);
    // Hundreds of appointments spread over the next 30 days (non-overlapping per artist).
    const artists = await db.query<{ id: string; studio_code: string; weekly_off: string[] }>(`select id, studio_code, weekly_off from artists`);
    const designs = await db.query<{ id: string; studio_code: string; client_id: string; tattoo_value: string }>(`select id, studio_code, client_id, tattoo_value from designs`);
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    let n = 0;
    for (const [i, d] of designs.slice(0, 450).entries()) {
      const a = artists.filter((x) => x.studio_code === d.studio_code)[i % 10];
      let day = addDays(today, 1 + (i % 28));
      while (a.weekly_off.includes(weekdayOf(day))) day = addDays(day, 1);
      const h = 11 + (Math.floor(i / 10) % 3) * 3;
      const r = await db.query(
        `insert into appointments(id, idempotency_key, studio_code, artist_id, design_id, client_id, starts_at, ends_at, expected_revenue, state, data_source)
         values ($1,$1,$2,$3,$4,$5,$6,$7,$8,$9,'simulated') on conflict do nothing returning id`,
        [`APT-LOAD-${i}`, d.studio_code, a.id, d.id, d.client_id, new Date(`${day}T${String(h).padStart(2, '0')}:00:00+05:30`).toISOString(), new Date(`${day}T${String(h + 2).padStart(2, '0')}:00:00+05:30`).toISOString(), Number(d.tattoo_value), i % 3 === 0 ? 'confirmed' : 'reserved'],
      ).catch(() => []);
      n += r.length;
    }
    return { studios: 14, artists: artists.length, designs: designs.length, appointments: n };
  }));

  out.actionsRefresh = await time(() => refreshActions(db));
  out.actionsRefreshAgain = await time(() => refreshActions(db));

  // ── Many simultaneous users on the main screens ──
  // One distinct account per simulated user (copying a persona's role and scope), so the per-user
  // rate limit behaves as it would for real people.
  const personas = ['director', 'designops', 'revenue', 'cm', 'sm', 'tl', 'ces', 'artist'];
  const users = 24;
  for (let u = 0; u < users; u++)
    await db.query(`insert into users(email, name, role, studio_codes, cluster_ids) select $1, 'Sim Load ' || $2, role, studio_codes, cluster_ids from users where email = $3 on conflict do nothing`, [`load${u}@sim.aliens.test`, String(u), `${personas[u % personas.length]}@sim.aliens.test`]);
  const resetLimits = () => db.query(`delete from rate_limits`);
  const endpoints = [
    '/api/me', '/api/designs?limit=100', '/api/actions', '/api/summary', '/api/artists?days=7', '/api/capacity?days=7', '/api/revenue/command?group=studio',
    '/api/revenue/recovery/queue', '/api/targets/capacity', '/api/executive', '/api/reports/daily', '/api/search?q=Sim', '/api/notifications', '/api/skills/coverage',
  ];
  const lat: Record<string, number[]> = {};
  let errors = 0;
  let requests = 0;
  const rounds = 3;
  const wall = await time(async () => {
    await Promise.all(
      Array.from({ length: users }, async (_, u) => {
        const who = `load${u}`;
        for (let r = 0; r < rounds; r++)
          for (const e of endpoints) {
            const t = performance.now();
            const res = await handle(new Request(`http://load${e}`, { headers: { 'x-dev-user': `${who}@sim.aliens.test` } }), { db });
            await res.arrayBuffer();
            requests++;
            if (res.status >= 500 || res.status === 429) errors++;
            (lat[e] ??= []).push(performance.now() - t);
          }
      }),
    );
  });
  out.concurrentUsers = {
    users, requests, errors, errorRatePct: Math.round((errors / requests) * 1000) / 10, wallMs: wall.ms, throughputPerSec: Math.round(requests / (wall.ms / 1000)),
    endpoints: Object.fromEntries(Object.entries(lat).map(([k, v]) => [k, { p50: pct(v, 0.5), p95: pct(v, 0.95), max: pct(v, 1) }])),
  };

  await resetLimits();
  // ── Races ──
  const free = (await db.query<{ id: string }>(`select id from designs where artist_id is null and archived_at is null limit 1`))[0]
    ?? (await db.query<{ id: string }>(`update designs set artist_id = null, stage = 'request_raised' where id = (select id from designs limit 1) returning id`))[0];
  const cand = (await db.query<{ id: string }>(`select a.id from artists a join designs d on d.studio_code = a.studio_code where d.id = $1 and a.level in ('senior','expert','pro') limit 20`, [free.id])).map((r) => r.id);
  const assign = await time(() => Promise.all(cand.map((artistId) => handle(new Request(`http://load/api/designs/${free.id}/assign`, { method: 'POST', headers: { 'x-dev-user': 'designops@sim.aliens.test', 'content-type': 'application/json' }, body: JSON.stringify({ artistId, reason: 'Load test race' }) }), { db }).then((r) => r.status))));
  out.concurrentAssignment = { attempts: cand.length, ms: assign.ms, outcomes: assign.r.reduce<Record<number, number>>((m, s) => ((m[s] = (m[s] ?? 0) + 1), m), {}) };

  const target = (await db.query<{ id: string; studio_code: string }>(`select id, studio_code from designs where studio_code = 'SIM03' and archived_at is null limit 1`))[0];
  const arts = await db.query<{ id: string; weekly_off: string[] }>(`select id, weekly_off from artists where studio_code = 'SIM03' order by id limit 5`);
  let rday = addDays(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10), 40);
  while (arts.some((a) => a.weekly_off.includes(weekdayOf(rday)))) rday = addDays(rday, 1);
  const tries = arts.flatMap((a) => Array.from({ length: 10 }, (_, i) => ({ a: a.id, i })));
  const resv = await time(() => Promise.all(tries.map(({ a, i }) => handle(new Request('http://load/api/appointments', { method: 'POST', headers: { 'x-dev-user': 'designops@sim.aliens.test', 'content-type': 'application/json' }, body: JSON.stringify({ designId: target.id, artistId: a, date: rday, start: '12:00', end: '14:00', idempotencyKey: `race-${a}-${i}-${Date.now()}` }) }), { db }).then((r) => r.status))));
  out.concurrentReservations = { attempts: tries.length, freeSlots: arts.length, ms: resv.ms, outcomes: resv.r.reduce<Record<number, number>>((m, s) => ((m[s] = (m[s] ?? 0) + 1), m), {}) };

  // ── Chat monitoring: 300 registered spaces, 40 messages each, mocked API ──
  const spaces = await db.query<{ id: string }>(`select id from designs where archived_at is null and stage not in ('closed','cancelled') limit 300`);
  for (const [i, s] of spaces.entries()) await db.query(`update designs set chat_space = $2 where id = $1`, [s.id, `spaces/LOAD${i}`]);
  const msgs = (space: string): ChatMsg[] => Array.from({ length: 40 }, (_, k) => ({ name: `${space}/messages/${k}`, createTime: new Date(Date.now() - (40 - k) * 600_000).toISOString(), sender: { name: k % 2 ? 'users/staff' : 'users/client', type: 'HUMAN' } }));
  const fetchPage: FetchPage = async (space, { after, pageToken }) => {
    const all = msgs(space).filter((m) => !after || m.createTime > after);
    const start = Number(pageToken ?? 0);
    return { messages: all.slice(start, start + 25), nextPageToken: start + 25 < all.length ? String(start + 25) : undefined };
  };
  out.chatMonitoring = await time(() => runChatSync(db, fetchPage, async (id) => (id === 'users/client' ? 'client' : 'staff'), { budgetMs: 600_000 }));
  out.chatMonitoringIncremental = await time(() => runChatSync(db, fetchPage, async (id) => (id === 'users/client' ? 'client' : 'staff'), { budgetMs: 600_000 }));

  // ── Notification burst ──
  const burst = await time(async () => {
    const ds = await db.query<{ id: string; studio_code: string }>(`select id, studio_code from designs limit 500`);
    await Promise.all(ds.map((d, i) => queueAlert(db, { designId: d.id, studioCode: d.studio_code, kind: 'load', roles: ['studio_manager', 'design_ops_manager', 'artist', 'cluster_manager'], message: 'Load test', dedupe: `load-${i}` })));
  });
  const sent = await time(() => dispatch(db, async () => 'sent' as const));
  out.notificationBurst = { queued: 2000, queueMs: burst.ms, dispatchMs: sent.ms, dispatch: sent.r };

  await resetLimits();
  // ── Revenue calculation workload ──
  out.revenue = {
    commandStudio: (await time(() => handle(new Request('http://load/api/revenue/command?group=studio', { headers: { 'x-dev-user': 'director@sim.aliens.test' } }), { db }))).ms,
    commandMonth: (await time(() => handle(new Request('http://load/api/revenue/command?group=month', { headers: { 'x-dev-user': 'director@sim.aliens.test' } }), { db }))).ms,
    historyEngine: (await time(() => handle(new Request('http://load/api/revenue/history-engine', { headers: { 'x-dev-user': 'director@sim.aliens.test' } }), { db }))).ms,
    monthlyReport: (await time(() => handle(new Request('http://load/api/reports/monthly', { headers: { 'x-dev-user': 'director@sim.aliens.test' } }), { db }))).ms,
  };

  // ── AI provider failures: every call falls back to rules, nothing breaks ──
  const down = { name: 'gemini' as const, model: 'm', available: () => true, assist: async () => Promise.reject(new Error('provider down')) };
  const turns = [{ who: 'client' as const, at: new Date().toISOString(), text: 'Any update on my design?' }];
  const ai = await time(() => Promise.all(Array.from({ length: 50 }, () => assist(turns, { db, realClientData: false, purpose: 'load', providers: [down], env: { AI_PROVIDERS: 'gemini', AI_DAILY_LIMIT_USD: '5' } as NodeJS.ProcessEnv }))));
  out.aiProviderFailures = { calls: 50, ms: ai.ms, answeredByRules: ai.r.filter((r) => r.provider === 'rules').length };

  out.rssEndMb = Math.round(process.memoryUsage().rss / 1e6);
  out.finishedAt = new Date().toISOString();
  console.log(JSON.stringify(out, null, 2));
  await db.close?.();
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
