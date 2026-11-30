/**
 * R7 platform services for the interface: global search, saved filters, the notification centre
 * and the executive overview. All of them respect the caller's studio scope and role.
 */
import { z } from 'zod';
import type { Role } from '../src/core/domain';
import { can, MATRIX } from '../src/core/permissions';
import { actionStats } from './actions';
import { capacityMatrix, workforceForecast } from './artists';
import { badRequest, HttpError, notFound, type Ctx } from './http';
import { myAlerts, qualitySummary } from './ops';
import { commandCentre } from './revenueCentre';

function scope(ctx: Ctx, params: unknown[], alias = 's') {
  const sc = MATRIX[ctx.user.role].view ?? 'none';
  if (sc === 'all' || ctx.user.studioCodes.includes('*')) return 'true';
  if (sc === 'cluster') return `${alias}.cluster_id = any($${params.push(ctx.user.clusterIds)})`;
  if (sc === 'studio' || sc === 'own') return `${alias}.code = any($${params.push(ctx.user.studioCodes)})`;
  return 'false';
}

// ── Global search ───────────────────────────────────────────────────────────

export async function search(ctx: Ctx, q: string) {
  const term = q.trim();
  if (term.length < 2) throw badRequest('Type at least 2 characters.');
  if (term.length > 60) throw badRequest('Search is limited to 60 characters.');
  const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const artist = ctx.user.role === 'artist';
  const p1: unknown[] = [like];
  const designs = await ctx.db.query<{ id: string; client_name: string | null; studio_code: string; stage: string; category: string }>(
    `select d.id, d.client_name, d.studio_code, d.stage::text, d.category from designs d join studios s on s.code = d.studio_code
      where d.archived_at is null and (d.id ilike $1 or d.client_name ilike $1 or d.category ilike $1) and ${scope(ctx, p1)}
        ${artist ? `and d.artist_id in (select id from artists where user_id = $${p1.push(ctx.user.id)})` : ''}
      order by d.created_at desc limit 10`,
    p1,
  );
  const p2: unknown[] = [like];
  const artists = artist
    ? []
    : await ctx.db.query<{ id: string; name: string; studio_code: string; level: string }>(
        `select a.id, a.name, a.studio_code, a.level from artists a join studios s on s.code = a.studio_code where a.active and (a.name ilike $1 or a.id ilike $1) and ${scope(ctx, p2)} order by a.name limit 8`,
        p2,
      );
  const p3: unknown[] = [like];
  const appts = await ctx.db.query<{ id: string; design_id: string; starts_at: string; state: string; studio_code: string }>(
    `select a.id, a.design_id, a.starts_at, a.state::text, a.studio_code from appointments a join studios s on s.code = a.studio_code
      where a.id ilike $1 and ${scope(ctx, p3)} ${artist ? `and a.artist_id in (select id from artists where user_id = $${p3.push(ctx.user.id)})` : ''} order by a.starts_at desc limit 5`,
    p3,
  );
  const p4: unknown[] = [like];
  const actions = await ctx.db.query<{ id: string; title: string; studio_code: string; status: string }>(
    `select a.id, a.title, a.studio_code, a.status from actions a join studios s on s.code = a.studio_code
      where (a.id ilike $1 or a.title ilike $1) and ${scope(ctx, p4)}
        ${artist ? `and (a.owner_user = $${p4.push(ctx.user.id)} or a.artist_id in (select id from artists where user_id = $${p4.length})) and a.category not in ('revenue_gap','recovery','high_value_risk')` : ''}
      order by a.created_at desc limit 5`,
    p4,
  );
  return {
    query: term,
    results: [
      ...designs.map((d) => ({ kind: 'design', id: d.id, title: `${d.client_name ?? 'Client'} · ${d.id}`, sub: `${d.category} · ${d.stage.replace(/_/g, ' ')} · ${d.studio_code}`, link: `/designs/${d.id}` })),
      ...artists.map((a) => ({ kind: 'artist', id: a.id, title: a.name, sub: `${a.level} · ${a.studio_code}`, link: `/artists/${a.id}` })),
      ...appts.map((a) => ({ kind: 'appointment', id: a.id, title: a.id, sub: `${a.state} · ${new Date(a.starts_at).toISOString().slice(0, 10)} · ${a.studio_code}`, link: `/designs/${a.design_id}` })),
      ...actions.map((a) => ({ kind: 'action', id: a.id, title: a.title, sub: `${a.id} · ${a.status.replace('_', ' ')} · ${a.studio_code}`, link: null })),
    ],
  };
}

// ── Saved filters ───────────────────────────────────────────────────────────

const Filter = z.object({ screen: z.string().regex(/^[a-z-]{2,30}$/), name: z.string().trim().min(1).max(40), params: z.record(z.string(), z.union([z.string().max(60), z.number(), z.boolean()])).refine((o) => Object.keys(o).length <= 12) });

export const listFilters = (ctx: Ctx, screen: string) =>
  ctx.db.query(`select id, name, params from saved_filters where user_id = $1 and screen = $2 order by name`, [ctx.user.id, screen]);

export async function saveFilter(ctx: Ctx, input: unknown) {
  const p = Filter.safeParse(input);
  if (!p.success) throw badRequest('A screen, a name (up to 40 characters) and up to 12 simple filter values.');
  const n = (await ctx.db.query<{ n: number }>(`select count(*)::int n from saved_filters where user_id = $1`, [ctx.user.id]))[0].n;
  if (n >= 50) throw badRequest('You have 50 saved filters; delete one first.');
  const r = await ctx.db.query<{ id: number }>(
    `insert into saved_filters(user_id, screen, name, params) values ($1,$2,$3,$4::jsonb) on conflict (user_id, screen, name) do update set params = excluded.params returning id`,
    [ctx.user.id, p.data.screen, p.data.name, JSON.stringify(p.data.params)],
  );
  return { id: r[0].id };
}

export async function deleteFilter(ctx: Ctx, id: number) {
  const r = await ctx.db.query(`delete from saved_filters where id = $1 and user_id = $2 returning id`, [id, ctx.user.id]);
  if (!r.length) throw notFound();
  return { ok: true };
}

// ── Notification centre ─────────────────────────────────────────────────────

/** Everything addressed to me: role alerts in my studios plus personal notices (e.g. reports). */
export async function notifications(ctx: Ctx) {
  const role = (await myAlerts(ctx)) as { id: number; kind: string; designId: string | null; message: string; createdAt: string; readAt: string | null }[];
  const personal = await ctx.db.query<{ id: number; kind: string; designId: string | null; message: string; createdAt: string; readAt: string | null }>(
    `select id, kind, design_id as "designId", message, created_at as "createdAt", read_at as "readAt" from notifications where to_user = $1 order by created_at desc limit 50`,
    [ctx.user.id],
  );
  const all = [...role, ...personal.filter((p) => !role.some((r) => r.id === p.id))].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return { unread: all.filter((n) => !n.readAt).length, items: all.slice(0, 100) };
}

export async function markRead(ctx: Ctx, id: number | 'all') {
  const mine = (await notifications(ctx)).items.filter((n) => !n.readAt).map((n) => Number(n.id)); // bigint ids arrive as strings from postgres
  const ids = id === 'all' ? mine : mine.filter((x) => x === id);
  if (id !== 'all' && !ids.length) throw notFound();
  if (ids.length) await ctx.db.query(`update notifications set read_at = now() where id = any($1) and read_at is null`, [ids]);
  return { marked: ids.length };
}

// ── Executive overview ──────────────────────────────────────────────────────

const EXECUTIVES: Role[] = ['system_admin', 'director', 'director_artistry', 'director_revenue', 'design_ops_manager', 'cluster_manager'];
const safe = async <T,>(f: () => Promise<T>) => {
  try {
    return await f();
  } catch {
    return null;
  }
};

/** A concise organisation view with links to the detail behind each number. */
export async function executive(ctx: Ctx) {
  if (!EXECUTIVES.includes(ctx.user.role)) throw new HttpError(403, 'Leadership only.');
  const params: unknown[] = [];
  const sc = scope(ctx, params);
  const ops = (await ctx.db.query<{ active: number; overdue: number; sla: number; on_time: number; approved: number; first: number }>(
    `select count(*) filter (where d.stage in ('request_raised','artist_assigned','briefing','in_progress','first_draft_shared','client_feedback','revision'))::int active,
            count(*) filter (where d.design_deadline < now() and d.approved_at is null and d.stage not in ('cancelled','closed'))::int overdue,
            (select count(*) from escalations e join studios s on s.code = e.studio_code where e.issue = 'delayed_artist_response' and e.status <> 'resolved' and ${sc})::int sla,
            count(*) filter (where d.approved_at > now() - interval '30 days' and (d.design_deadline is null or d.approved_at <= d.design_deadline))::int on_time,
            count(*) filter (where d.approved_at > now() - interval '30 days')::int approved,
            count(*) filter (where d.approved_at > now() - interval '30 days' and d.approved_version = 1)::int first
       from designs d join studios s on s.code = d.studio_code where d.archived_at is null and ${sc}`,
    params,
  ))[0];
  const actions = await safe(() => actionStats(ctx, { days: 30 }));
  const money = can(ctx.user, 'view_financials') ? await safe(() => commandCentre(ctx, { group: 'studio' })) : null;
  const quality = await safe(() => qualitySummary(ctx));
  const cap = await safe(() => capacityMatrix(ctx, { days: 7 }));
  const wf = await safe(() => workforceForecast(ctx));
  const ep: unknown[] = [];
  const escalations = (await ctx.db.query<{ open: number }>(`select count(*)::int open from escalations e join studios s on s.code = e.studio_code where e.status in ('open','acknowledged','reopened') and ${scope(ctx, ep)}`, ep))[0].open;
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
  const shift = cap ? cap.artists.reduce((h, a) => h + a.forecast.reduce((x, d) => x + d.shiftHours, 0), 0) : 0;
  const tattoo = cap ? cap.artists.reduce((h, a) => h + a.forecast.reduce((x, d) => x + d.tattooHours, 0), 0) : 0;
  const decisions: { text: string; link: string }[] = [];
  if (money && money.totals.targetAchievementPct !== null && money.totals.targetAchievementPct < 80) decisions.push({ text: `Revenue is at ${money.totals.targetAchievementPct}% of the M1 target to date. Decide where to push recovery or bookings.`, link: '/leadership?view=revenue' });
  if (wf && wf.summary.hiring.length) decisions.push({ text: `Hiring may be needed in ${wf.summary.hiring.join(', ')} within 90 days (after allowing for rescheduling).`, link: '/ops?tab=people' });
  if (actions && actions.overdue > 0) decisions.push({ text: `${actions.overdue} action(s) are overdue. Hold owners to account or reassign.`, link: '/ops' });
  if (ops.sla > 0) decisions.push({ text: `${ops.sla} client conversation(s) breached the 2-hour reply rule and are still open.`, link: '/studio' });
  const dataSources = money?.dataSources ?? [];
  return {
    dataSources,
    business: money ? { booked: money.totals.booked, received: money.totals.received, outstanding: money.totals.outstanding, targetAchievementPct: money.totals.targetAchievementPct, atRisk: money.totals.atRisk, recoverable: money.totals.recoverable, blocked: money.totals.blocked } : null,
    operations: { activeDesigns: ops.active, overdueDesigns: ops.overdue, openReplyBreaches: ops.sla, openActions: actions?.open ?? null, overdueActions: actions?.overdue ?? null, actionsClosedOnTimePct: actions?.closedOnTimePct ?? null },
    clientExperience: { averageStars: quality?.averageStars ?? null, ratings: quality?.ratings ?? 0, nps: quality?.nps ?? null, openEscalations: escalations },
    designPerformance: { approved30d: ops.approved, onTimePct: pct(ops.on_time, ops.approved), firstDraftPct: pct(ops.first, ops.approved) },
    workforce: cap ? { artists: cap.artists.length, availableNow: cap.artists.filter((a) => a.now === 'available').length, overloaded: cap.artists.filter((a) => a.workload === 'overloaded' || a.workload === 'intervention').length, utilisationPct: pct(tattoo, shift) } : null,
    decisions,
  };
}
