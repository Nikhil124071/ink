/**
 * Design registry (§10, §11). Every function takes the caller's context and enforces the
 * permissions matrix itself; screens hiding buttons is never the control.
 */
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { recommendArtists, EFFORT_HOURS, type ArtistLoad } from '../src/core/allocation';
import type { Artist, Complexity, DesignStage } from '../src/core/domain';
import { DESIGN_STAGES } from '../src/core/domain';
import { assertCan, can, MATRIX } from '../src/core/permissions';
import { assessReply } from '../src/core/sla';
import { briefCheck } from '../src/core/brief';
import { audit, badRequest, HttpError, notFound, type Ctx } from './http';

// ── Visibility filter ───────────────────────────────────────────────────────

/** SQL condition limiting designs (alias d) to what the caller may view. */
function visibilityClause(ctx: Ctx, params: unknown[]): string {
  const scope = MATRIX[ctx.user.role].view ?? 'none';
  if (scope === 'all' || ctx.user.studioCodes.includes('*')) return 'true';
  if (scope === 'cluster') {
    params.push(ctx.user.clusterIds);
    return `d.studio_code in (select code from studios where cluster_id = any($${params.length}))`;
  }
  if (scope === 'studio') {
    params.push(ctx.user.studioCodes);
    return `d.studio_code = any($${params.length})`;
  }
  if (scope === 'own' && ctx.user.role === 'artist') {
    params.push(ctx.user.id);
    return `d.artist_id in (select id from artists where user_id = $${params.length})`;
  }
  return 'false';
}

async function loadDesignRow(ctx: Ctx, id: string) {
  const params: unknown[] = [id];
  const where = visibilityClause(ctx, params);
  const rows = await ctx.db.query<DesignRow>(`${SELECT} where d.id = $1 and ${where}`, params);
  // Same answer for "missing" and "not yours": never confirm another studio's IDs exist.
  if (!rows[0]) throw notFound('Design not found.');
  return rows[0];
}

type DesignRow = {
  id: string;
  studio_code: string;
  cluster_id: string | null;
  client_name: string | null;
  artist_id: string | null;
  artist_name: string | null;
  artist_user_id: string | null;
  category: string;
  complexity: Complexity;
  urgency: string;
  value_band: string;
  cover_up: boolean;
  multi_session: boolean;
  tattoo_value: string;
  advance_received: string;
  design_deadline: string | null;
  stage: DesignStage;
  stage_since: string;
  approval_status: string;
  chat_space: string | null;
  last_client_message_at: string | null;
  last_artist_message_at: string | null;
  data_source: string;
  archived_at: string | null;
  created_at: string;
  brief: string | null;
  placement: string | null;
  brief_score: number | null;
  brief_gaps: string[] | null;
  approved_version: number | null;
  approved_at: string | null;
  tattoo_date: string | null;
};

const SELECT = `select d.id, d.studio_code, s.cluster_id, d.client_name, d.artist_id, a.name as artist_name, a.user_id as artist_user_id,
  d.category, d.complexity, d.urgency, d.value_band, d.cover_up, d.multi_session, d.tattoo_value, d.advance_received, d.design_deadline, d.stage,
  d.stage_since, d.approval_status, d.chat_space, d.last_client_message_at, d.last_artist_message_at, d.data_source, d.archived_at, d.created_at,
  d.brief, d.placement, d.brief_score, d.brief_gaps, d.approved_version, d.approved_at, to_char(d.tattoo_date,'YYYY-MM-DD') as tattoo_date
  from designs d join studios s on s.code = d.studio_code left join artists a on a.id = d.artist_id`;

const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());

/** Shapes a row for the caller: financial fields only for roles allowed to see them. */
function present(ctx: Ctx, r: DesignRow) {
  const target = { studioCode: r.studio_code, clusterId: r.cluster_id ?? undefined };
  const money = can(ctx.user, 'view_financials', target);
  const sla = assessReply(iso(r.last_client_message_at) ?? undefined, iso(r.last_artist_message_at) ?? undefined, ctx.now.getTime());
  const value = Number(r.tattoo_value);
  const advance = Number(r.advance_received);
  return {
    id: r.id,
    studioCode: r.studio_code,
    clientName: r.client_name,
    artistId: r.artist_id,
    artistName: r.artist_name,
    category: r.category,
    complexity: r.complexity,
    urgency: r.urgency,
    valueBand: r.value_band,
    coverUp: r.cover_up,
    multiSession: r.multi_session,
    designDeadline: iso(r.design_deadline),
    stage: r.stage,
    stageSince: iso(r.stage_since),
    approvalStatus: r.approval_status,
    chatSpace: r.chat_space,
    sla: { status: sla.status, waitingOn: sla.waitingOn, waitingWorkingMin: sla.waitingWorkingMin, breachAt: sla.breachAt ?? null },
    overdue: !!r.design_deadline && new Date(r.design_deadline) < ctx.now && !['approved', 'appointment_confirmed', 'tattoo_completed', 'aftercare', 'closed', 'cancelled'].includes(r.stage),
    dataSource: r.data_source,
    archived: !!r.archived_at,
    createdAt: iso(r.created_at),
    brief: r.brief,
    placement: r.placement,
    briefScore: r.brief_score,
    briefGaps: r.brief_gaps ?? [],
    approvedVersion: r.approved_version,
    approvedAt: iso(r.approved_at),
    tattooDate: r.tattoo_date,
    ...(money ? { tattooValue: value, advanceReceived: advance, balance: Math.max(0, value - advance) } : {}),
  };
}

// ── Queries ─────────────────────────────────────────────────────────────────

export async function listDesigns(ctx: Ctx, q: { mine?: boolean; stage?: string; studio?: string; unassigned?: boolean; includeArchived?: boolean; limit?: number }) {
  assertCan(ctx.user, 'view');
  const params: unknown[] = [];
  const conds = [visibilityClause(ctx, params)];
  if (!q.includeArchived) conds.push('d.archived_at is null');
  if (q.mine) {
    params.push(ctx.user.id);
    conds.push(`a.user_id = $${params.length}`);
  }
  if (q.stage) {
    if (!(DESIGN_STAGES as readonly string[]).includes(q.stage)) throw badRequest('Unknown stage.');
    params.push(q.stage);
    conds.push(`d.stage = $${params.length}`);
  }
  if (q.studio) {
    params.push(q.studio);
    conds.push(`d.studio_code = $${params.length}`);
  }
  if (q.unassigned) conds.push('d.artist_id is null');
  params.push(Math.min(Math.max(q.limit ?? 100, 1), 500));
  const rows = await ctx.db.query<DesignRow>(
    `${SELECT} where ${conds.join(' and ')} order by d.design_deadline nulls last, d.created_at desc limit $${params.length}`,
    params,
  );
  return rows.map((r) => present(ctx, r));
}

export async function getDesign(ctx: Ctx, id: string) {
  const r = await loadDesignRow(ctx, id);
  const [stages, allocations] = await Promise.all([
    ctx.db.query(`select from_stage, to_stage, reason, at from stage_history where design_id = $1 order by at`, [id]),
    ctx.db.query(`select artist_id, kind, score, reason, at from allocations where design_id = $1 order by at`, [id]),
  ]);
  return { ...present(ctx, r), stageHistory: stages, assignmentHistory: allocations };
}

// ── Create (CES / Studio Manager) ───────────────────────────────────────────

export const CreateDesign = z.object({
  studioCode: z.string().min(2).max(10),
  clientName: z.string().trim().min(2).max(80),
  clientContact: z.string().trim().max(120).optional(), // hashed, never stored raw
  brief: z.string().trim().min(10, 'Describe the design in a sentence or two.').max(2000),
  category: z.string().trim().min(2).max(40),
  placement: z.string().trim().max(40).optional(),
  complexity: z.enum(['small', 'medium', 'large', 'complex']),
  urgency: z.enum(['normal', 'priority', 'express', 'escalated']).default('normal'),
  coverUp: z.boolean().default(false),
  multiSession: z.boolean().default(false),
  tattooValue: z.number().min(0).max(10_000_000).default(0),
  advanceReceived: z.number().min(0).max(10_000_000).default(0),
  designDeadline: z.string().datetime().optional(),
  requestKey: z.string().min(8).max(80), // idempotency: the same submission twice creates one design
});

export async function createDesign(ctx: Ctx, input: unknown) {
  const p = CreateDesign.safeParse(input);
  if (!p.success) throw badRequest(p.error.issues.map((i) => i.message).join(' '));
  const d = p.data;
  if (d.advanceReceived > d.tattooValue) throw badRequest('Advance cannot be more than the tattoo value.');
  const studio = (await ctx.db.query<{ code: string; cluster_id: string | null; active: boolean }>(`select code, cluster_id, active from studios where code = $1`, [d.studioCode]))[0];
  if (!studio?.active) throw badRequest('Unknown or inactive studio.');
  assertCan(ctx.user, 'create', { studioCode: studio.code, clusterId: studio.cluster_id ?? undefined });

  const existing = await ctx.db.query<{ id: string }>(`select id from designs where request_key = $1`, [d.requestKey]);
  if (existing[0]) return { created: false, design: await getDesign(ctx, existing[0].id) };

  let id: string;
  try {
    id = await insertDesign(ctx, d, studio);
  } catch (e) {
    // Same request submitted twice at the same moment: the database lets one through;
    // the other gets that same design back instead of an error.
    if ((e as { code?: string }).code === '23505' && String((e as Error).message).includes('request_key')) {
      const again = await ctx.db.query<{ id: string }>(`select id from designs where request_key = $1`, [d.requestKey]);
      if (again[0]) return { created: false, design: await getDesign(ctx, again[0].id) };
    }
    throw e;
  }
  await audit(ctx, 'design.create', id, 'ok', { studio: studio.code });
  return { created: true, design: await getDesign(ctx, id) };
}

async function insertDesign(ctx: Ctx, d: z.infer<typeof CreateDesign>, studio: { code: string }) {
  return ctx.db.tx(async (t) => {
    const n = (await t.query<{ n: string }>(`select nextval('design_number')::text n`))[0].n;
    const designId = `DS-${n}`;
    const clientId = `CL-${randomUUID().slice(0, 8)}`;
    const identity = d.clientContact ? createHash('sha256').update(d.clientContact.toLowerCase().replace(/\s+/g, '')).digest('hex') : null;
    const source = studio.code.startsWith('SIM') ? 'simulated' : 'live';
    await t.query(`insert into clients(id, display_name, identity_hash, data_source) values ($1,$2,$3,$4)`, [clientId, d.clientName, identity, source]);
    const bc = briefCheck(d.brief);
    await t.query(
      `insert into designs(id, studio_code, client_id, client_name, category, complexity, urgency, value_band, cover_up, placement, brief,
         tattoo_value, advance_received, design_deadline, stage, waiting_on, request_key, data_source, created_by, brief_score, brief_gaps, multi_session)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'request_raised','studio_manager',$15,$16,$17,$18,$19,$20)`,
      [designId, studio.code, clientId, d.clientName, d.category, d.complexity, d.urgency, d.tattooValue >= 35000 ? 'high_value' : 'standard',
        d.coverUp, d.placement ?? null, d.brief, d.tattooValue, d.advanceReceived, d.designDeadline ?? null, d.requestKey, source, ctx.user.id, bc.score, bc.gaps, d.multiSession],
    );
    await t.query(`insert into stage_history(design_id, from_stage, to_stage, by_user, reason) values ($1, null, 'request_raised', $2, 'Created')`, [designId, ctx.user.id]);
    return designId;
  });
}

// ── Stage changes and archival ──────────────────────────────────────────────

const NEXT: Partial<Record<DesignStage, DesignStage[]>> = {
  request_raised: ['artist_assigned', 'cancelled'],
  artist_assigned: ['briefing', 'in_progress', 'cancelled'],
  briefing: ['in_progress', 'cancelled'],
  in_progress: ['first_draft_shared', 'cancelled'],
  first_draft_shared: ['client_feedback', 'approved', 'revision', 'cancelled'],
  client_feedback: ['revision', 'approved', 'cancelled'],
  revision: ['first_draft_shared', 'cancelled'],
  approved: ['appointment_confirmed', 'cancelled'],
  appointment_confirmed: ['tattoo_completed', 'cancelled'],
  tattoo_completed: ['aftercare', 'closed'],
  aftercare: ['closed'],
};

export async function changeStage(ctx: Ctx, id: string, to: string, reason?: string) {
  const r = await loadDesignRow(ctx, id);
  assertCan(ctx.user, 'edit', { studioCode: r.studio_code, clusterId: r.cluster_id ?? undefined, ownerIds: r.artist_user_id ? [r.artist_user_id] : [] });
  if (!(NEXT[r.stage] ?? []).includes(to as DesignStage)) throw badRequest(`A design cannot move from ${r.stage.replace(/_/g, ' ')} to ${to.replace(/_/g, ' ')}.`);
  if (to === 'cancelled' && !reason?.trim()) throw badRequest('Give a reason for cancelling.');
  await ctx.db.tx(async (t) => {
    const approval = to === 'approved' ? 'approved' : to === 'first_draft_shared' ? 'awaiting_client' : to === 'revision' ? 'changes_requested' : null;
    await t.query(`update designs set stage = $2::design_stage, stage_since = now(), approval_status = coalesce($3, approval_status) where id = $1`, [id, to, approval]);
    await t.query(`insert into stage_history(design_id, from_stage, to_stage, by_user, reason) values ($1,$2,$3,$4,$5)`, [id, r.stage, to, ctx.user.id, reason ?? null]);
  });
  await audit(ctx, 'design.stage', id, 'ok', { from: r.stage, to });
  return getDesign(ctx, id);
}

/** Authorised removal = archival. Records stay for audit; only managers may archive. */
export async function archiveDesign(ctx: Ctx, id: string, reason: string) {
  const r = await loadDesignRow(ctx, id);
  assertCan(ctx.user, 'assign', { studioCode: r.studio_code, clusterId: r.cluster_id ?? undefined });
  if (!reason?.trim()) throw badRequest('Give a reason for archiving.');
  await ctx.db.query(`update designs set archived_at = now(), archived_reason = $2 where id = $1`, [id, reason]);
  await audit(ctx, 'design.archive', id, 'ok');
  return { archived: true };
}

// ── Allocation ──────────────────────────────────────────────────────────────

async function artistsAndLoads(ctx: Ctx, studioCode: string) {
  const artists = await ctx.db.query<{ id: string; name: string; studio_code: string; level: Artist['level']; weekly_hours: number; weekly_off: string[]; cross_studio: boolean }>(
    `select id, name, studio_code, level, weekly_hours, weekly_off, cross_studio from artists where active and (studio_code = $1 or cross_studio)`,
    [studioCode],
  );
  const skills = await ctx.db.query<{ artist_id: string; skill: string; level: number }>(`select artist_id, skill, level from artist_skills where artist_id = any($1)`, [artists.map((a) => a.id)]);
  const pending = await ctx.db.query<{ artist_id: string; complexity: Complexity; n: number }>(
    `select artist_id, complexity, count(*)::int n from designs where archived_at is null and artist_id = any($1)
       and stage in ('artist_assigned','briefing','in_progress','revision') group by artist_id, complexity`,
    [artists.map((a) => a.id)],
  );
  const list: Artist[] = artists.map((a) => ({
    id: a.id,
    name: a.name,
    studioCode: a.studio_code,
    level: a.level,
    weeklyHours: a.weekly_hours,
    weeklyOff: a.weekly_off as Artist['weeklyOff'],
    crossStudio: a.cross_studio,
    skills: Object.fromEntries(skills.filter((s) => s.artist_id === a.id).map((s) => [s.skill, s.level])) as Artist['skills'],
    active: true,
    dataSource: 'simulated',
  }));
  // Assumption until calendars feed capacity: half of weekly hours are available for design work.
  const loads: ArtistLoad[] = list.map((a) => ({
    artistId: a.id,
    freeHours: a.weeklyHours / 2,
    pendingDesignHours: pending.filter((p) => p.artist_id === a.id).reduce((s, p) => s + p.n * EFFORT_HOURS[p.complexity], 0),
  }));
  return { list, loads };
}

export async function recommendForDesign(ctx: Ctx, id: string) {
  const r = await loadDesignRow(ctx, id);
  assertCan(ctx.user, 'assign', { studioCode: r.studio_code, clusterId: r.cluster_id ?? undefined });
  const { list, loads } = await artistsAndLoads(ctx, r.studio_code);
  const recs = recommendArtists(
    { studioCode: r.studio_code, category: r.category, complexity: r.complexity, urgency: r.urgency as never, valueBand: r.value_band as never, coverUp: r.cover_up, multiSession: r.multi_session },
    list,
    loads,
    5,
  );
  return { designId: id, basis: 'Skills, level, current design load and quality history. Capacity assumes half of weekly hours for design until calendars are connected.', recommendations: recs };
}

export async function assignDesign(ctx: Ctx, id: string, body: { artistId?: string; reason?: string }) {
  const r = await loadDesignRow(ctx, id);
  assertCan(ctx.user, 'assign', { studioCode: r.studio_code, clusterId: r.cluster_id ?? undefined });
  if (!body.artistId) throw badRequest('Choose an artist.');
  if (['tattoo_completed', 'aftercare', 'closed', 'cancelled'].includes(r.stage) || r.archived_at) throw badRequest('This design can no longer be assigned.');
  const { recommendations } = await recommendForDesign(ctx, id);
  const top = recommendations.find((x) => x.eligible);
  const pick = recommendations.find((x) => x.artistId === body.artistId);
  const artistOk = (await ctx.db.query<{ id: string }>(`select id from artists where id = $1 and active and (studio_code = $2 or cross_studio)`, [body.artistId, r.studio_code]))[0];
  if (!artistOk) throw badRequest('That artist cannot take designs for this studio.');
  const override = !top || top.artistId !== body.artistId;
  if (override && !body.reason?.trim()) throw new HttpError(400, 'This is not the recommended artist. Give a reason for the override.');
  const kind = r.artist_id ? 'reassigned' : override ? 'override' : 'assigned';
  await ctx.db.tx(async (t) => {
    // Lock the row: two managers assigning at once cannot both win.
    const current = (await t.query<{ artist_id: string | null }>(`select artist_id from designs where id = $1 for update`, [id]))[0];
    if ((current?.artist_id ?? null) !== (r.artist_id ?? null)) throw new HttpError(409, 'Someone else assigned this design a moment ago. Refresh and check.');
    await t.query(`update designs set artist_id = $2, waiting_on = 'artist', stage = case when stage = 'request_raised' then 'artist_assigned'::design_stage else stage end, stage_since = case when stage = 'request_raised' then now() else stage_since end where id = $1`, [id, body.artistId]);
    if (r.stage === 'request_raised') await t.query(`insert into stage_history(design_id, from_stage, to_stage, by_user, reason) values ($1,'request_raised','artist_assigned',$2,'Assigned')`, [id, ctx.user.id]);
    await t.query(`insert into allocations(design_id, artist_id, kind, hours, score, reason, by_user) values ($1,$2,$3,$4,$5,$6,$7)`, [
      id, body.artistId, kind, EFFORT_HOURS[r.complexity], pick?.score ?? null,
      override ? `Override: ${body.reason}` : (pick?.reasons.join('; ') || 'Recommended'), ctx.user.id,
    ]);
  });
  await audit(ctx, 'design.assign', id, 'ok', { artist: body.artistId, kind });
  return getDesign(ctx, id);
}

// ── Summary for dashboards ──────────────────────────────────────────────────

export async function summary(ctx: Ctx) {
  assertCan(ctx.user, 'view');
  const params: unknown[] = [];
  const where = visibilityClause(ctx, params);
  // Every visible active design, minimal columns: counts stay exact at any volume.
  const rows = await ctx.db.query<DesignRow>(
    `${SELECT} where ${where} and d.archived_at is null and d.stage not in ('closed','cancelled')`,
    params,
  );
  const active = rows.map((r) => present(ctx, r));
  const money = can(ctx.user, 'view_financials');
  const byStage = Object.fromEntries(DESIGN_STAGES.map((st) => [st, active.filter((d) => d.stage === st).length]));
  const byStudio = [...new Set(active.map((d) => d.studioCode))].sort().map((code) => {
    const xs = active.filter((d) => d.studioCode === code);
    return { studioCode: code, active: xs.length, overdue: xs.filter((d) => d.overdue).length, replyBreached: xs.filter((d) => d.sla.status === 'breached').length };
  });
  return {
    scope: MATRIX[ctx.user.role].view,
    dataSource: [...new Set(active.map((d) => d.dataSource))],
    activeDesigns: active.length,
    overdue: active.filter((d) => d.overdue).length,
    unassigned: active.filter((d) => !d.artistId).length,
    replyBreached: active.filter((d) => d.sla.status === 'breached').length,
    highValueAtRisk: active.filter((d) => d.valueBand === 'high_value' && (d.overdue || d.sla.status === 'breached')).length,
    byStage,
    byStudio,
    ...(money
      ? {
          pendingRevenue: active.reduce((sum, d) => sum + ((d as { tattooValue?: number }).tattooValue ?? 0), 0),
          outstandingBalance: active.reduce((sum, d) => sum + ((d as { balance?: number }).balance ?? 0), 0),
        }
      : {}),
  };
}

/** Links a Google Chat space to a design so the monitor can track it. */
export async function linkChatSpace(ctx: Ctx, id: string, space: string) {
  if (!/^spaces\/[\w-]+$/.test(space ?? '')) throw badRequest('Invalid Chat space.');
  const r = await loadDesignRow(ctx, id);
  assertCan(ctx.user, 'assign', { studioCode: r.studio_code, clusterId: r.cluster_id ?? undefined });
  const taken = await ctx.db.query<{ id: string }>(`select id from designs where chat_space = $1 and id <> $2`, [space, id]);
  if (taken[0]) throw badRequest(`That space is already linked to ${taken[0].id}.`);
  await ctx.db.query(`update designs set chat_space = $2 where id = $1`, [id, space]);
  await audit(ctx, 'design.link_chat', id, 'ok');
  return getDesign(ctx, id);
}
