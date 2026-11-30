/**
 * Escalation lifecycle, in-app alerts, artist availability / schedules / skills / scorecards,
 * and the administrator health view.
 */
import { z } from 'zod';
import { EFFORT_HOURS } from '../src/core/allocation';
import type { Complexity, Role, Weekday } from '../src/core/domain';
import { assertCan, can, MATRIX } from '../src/core/permissions';
import { addDays, weekdayOf } from '../src/core/reversePlan';
import { ruleFor } from '../src/core/sla';
import { audit, badRequest, HttpError, notFound, type Ctx } from './http';

const istDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const istMin = (d: Date) => {
  const x = new Date(d.getTime() + 330 * 60_000);
  return x.getUTCHours() * 60 + x.getUTCMinutes();
};

function visibleStudios(ctx: Ctx, params: unknown[], alias = 's') {
  const scope = MATRIX[ctx.user.role].view ?? 'none';
  if (scope === 'all' || ctx.user.studioCodes.includes('*')) return 'true';
  if (scope === 'cluster') return `${alias}.cluster_id = any($${params.push(ctx.user.clusterIds)})`;
  if (scope === 'studio' || scope === 'own') return `${alias}.code = any($${params.push(ctx.user.studioCodes)})`;
  return 'false';
}

// ── Escalations ─────────────────────────────────────────────────────────────

export const ROOT_CAUSES = ['Artist overloaded', 'Artist on tattoo / unavailable', 'Incomplete brief', 'Client unresponsive', 'Quality issue', 'Process not followed', 'Scheduling conflict', 'Other'];

export async function listEscalations(ctx: Ctx, q: { status?: string }) {
  const params: unknown[] = [];
  const where = [visibleStudios(ctx, params)];
  if (q.status === 'open') where.push(`e.status in ('open','acknowledged','reopened')`);
  else if (q.status) where.push(`e.status = $${params.push(q.status)}`);
  if (ctx.user.role === 'artist') where.push(`d.artist_id in (select id from artists where user_id = $${params.push(ctx.user.id)})`);
  const rows = await ctx.db.query<Record<string, unknown>>(
    `select e.id, e.design_id as "designId", e.studio_code as "studioCode", e.issue, e.level, e.owner_role as "ownerRole", e.status, e.response_due as "responseDue",
            e.resolution_due as "resolutionDue", e.acknowledged_at as "acknowledgedAt", e.resolved_at as "resolvedAt", e.root_cause as "rootCause", e.note, e.created_at as "createdAt",
            e.data_source as "dataSource", d.client_name as "clientName", d.category
       from escalations e join designs d on d.id = e.design_id join studios s on s.code = e.studio_code
      where ${where.join(' and ')} order by (e.status in ('open','reopened')) desc, e.response_due limit 200`,
    params,
  );
  return rows.map((r) => {
    const rule = (() => {
      try {
        return ruleFor(r.issue as never);
      } catch {
        return null;
      }
    })();
    const overdue = ['open', 'reopened'].includes(String(r.status)) && Date.parse(String(r.responseDue)) < ctx.now.getTime();
    return { ...r, label: rule?.label ?? String(r.issue).replace(/_/g, ' '), escalationOwner: rule?.escalationOwner, responseOverdue: overdue };
  });
}

async function loadEscalation(ctx: Ctx, id: number) {
  const e = (await ctx.db.query<{ id: number; studio_code: string; cluster_id: string | null; status: string; owner_role: Role; design_id: string }>(
    `select e.id, e.studio_code, s.cluster_id, e.status, e.owner_role, e.design_id from escalations e join studios s on s.code = e.studio_code where e.id = $1`,
    [id],
  ))[0];
  if (!e || !can(ctx.user, 'view', { studioCode: e.studio_code, clusterId: e.cluster_id ?? undefined })) throw notFound('Escalation not found.');
  assertCan(ctx.user, 'escalate', { studioCode: e.studio_code, clusterId: e.cluster_id ?? undefined, ownerIds: [] });
  if (ctx.user.role === 'artist') throw new HttpError(403, 'Escalations are handled by the studio team.');
  return e;
}

export async function ackEscalation(ctx: Ctx, id: number) {
  const e = await loadEscalation(ctx, id);
  if (!['open', 'reopened'].includes(e.status)) throw badRequest('Only an open escalation can be acknowledged.');
  await ctx.db.query(`update escalations set status = 'acknowledged', acknowledged_at = now(), acknowledged_by = $2 where id = $1`, [id, ctx.user.id]);
  await audit(ctx, 'escalation.ack', e.design_id, 'ok', { id });
  return { ok: true };
}

export async function resolveEscalation(ctx: Ctx, id: number, input: { rootCause?: string; note?: string }) {
  const e = await loadEscalation(ctx, id);
  if (e.status === 'resolved') throw badRequest('Already resolved.');
  if (!ROOT_CAUSES.includes(input.rootCause ?? '')) throw badRequest(`Choose a root cause: ${ROOT_CAUSES.join(', ')}.`);
  await ctx.db.query(`update escalations set status = 'resolved', resolved_at = now(), resolved_by = $2, root_cause = $3, note = coalesce($4, note) where id = $1`, [id, ctx.user.id, input.rootCause, input.note ?? null]);
  await ctx.db.query(`update notifications set read_at = coalesce(read_at, now()) where escalation_id = $1`, [id]);
  await audit(ctx, 'escalation.resolve', e.design_id, 'ok', { id, rootCause: input.rootCause });
  return { ok: true };
}

export async function reopenEscalation(ctx: Ctx, id: number, note?: string) {
  const e = await loadEscalation(ctx, id);
  if (e.status !== 'resolved') throw badRequest('Only a resolved escalation can be reopened.');
  if (!note?.trim()) throw badRequest('Say why it is reopened.');
  await ctx.db.query(`update escalations set status = 'reopened', reopened_at = now(), note = $2 where id = $1`, [id, note]);
  await audit(ctx, 'escalation.reopen', e.design_id, 'ok', { id });
  return { ok: true };
}

/** In-app alerts for the caller's role and studios. */
export async function myAlerts(ctx: Ctx) {
  const params: unknown[] = [ctx.user.role];
  const where = [`n.to_role = $1`, `n.status in ('queued','sent','failed')`, visibleStudios(ctx, params)];
  if (ctx.user.role === 'artist') where.push(`n.design_id in (select d.id from designs d join artists a on a.id = d.artist_id where a.user_id = $${params.push(ctx.user.id)})`);
  return ctx.db.query(
    `select n.id, n.kind, n.design_id as "designId", n.studio_code as "studioCode", n.message, n.created_at as "createdAt", n.read_at as "readAt", n.escalation_id as "escalationId"
       from notifications n join studios s on s.code = n.studio_code where ${where.join(' and ')} order by n.created_at desc limit 100`,
    params,
  );
}

// ── Artists: availability, schedules, skills, scorecards ────────────────────

type ArtistRow = { id: string; name: string; studio_code: string; level: string; weekly_off: Weekday[]; weekly_hours: number; cross_studio: boolean; shift_start: string | null; shift_end: string | null; user_id: string | null };

export async function artistsBoard(ctx: Ctx, q: { studio?: string; days?: number }) {
  assertCan(ctx.user, 'view');
  const params: unknown[] = [];
  const where = ['a.active', visibleStudios(ctx, params)];
  if (q.studio) where.push(`a.studio_code = $${params.push(q.studio)}`);
  const artists = await ctx.db.query<ArtistRow>(
    `select a.id, a.name, a.studio_code, a.level, a.weekly_off, a.weekly_hours, a.cross_studio, a.shift_start::text, a.shift_end::text, a.user_id
       from artists a join studios s on s.code = a.studio_code where ${where.join(' and ')} order by a.studio_code, a.name limit 400`,
    params,
  );
  const ids = artists.map((a) => a.id);
  const today = istDate(ctx.now);
  const horizon = Math.min(Math.max(q.days ?? 7, 1), 31);
  const until = addDays(today, horizon);
  const [appts, leave, status, pending, skills] = await Promise.all([
    ctx.db.query<{ artist_id: string; starts_at: string; ends_at: string; state: string; design_id: string }>(
      `select artist_id, starts_at, ends_at, state, design_id from appointments where artist_id = any($1) and state in ('reserved','pending_confirmation','confirmed') and starts_at < $2 and ends_at > $3`,
      [ids, new Date(`${until}T23:59:00+05:30`).toISOString(), new Date(`${today}T00:00:00+05:30`).toISOString()],
    ),
    ctx.db.query<{ artist_id: string; from_day: string; to_day: string; reason: string | null }>(`select artist_id, to_char(from_day,'YYYY-MM-DD') as from_day, to_char(to_day,'YYYY-MM-DD') as to_day, reason from leave where artist_id = any($1) and to_day >= $2`, [ids, today]),
    ctx.db.query<{ artist_id: string; status: string; expected_end: string | null }>(
      `select distinct on (artist_id) artist_id, status, expected_end from artist_status where artist_id = any($1) and starts_at <= now() order by artist_id, starts_at desc`,
      [ids],
    ),
    ctx.db.query<{ artist_id: string; complexity: Complexity; n: number }>(
      `select artist_id, complexity, count(*)::int n from designs where artist_id = any($1) and archived_at is null and stage in ('artist_assigned','briefing','in_progress','revision') group by 1, 2`,
      [ids],
    ),
    ctx.db.query<{ artist_id: string; skill: string; level: number; validated_at: string | null }>(`select artist_id, skill, level, validated_at from artist_skills where artist_id = any($1)`, [ids]),
  ]);
  const nowMs = ctx.now.getTime();
  return artists.map((a) => {
    const shiftStart = a.shift_start ? Number(a.shift_start.slice(0, 2)) * 60 + Number(a.shift_start.slice(3, 5)) : 600;
    const shiftEnd = a.shift_end ? Number(a.shift_end.slice(0, 2)) * 60 + Number(a.shift_end.slice(3, 5)) : 1290;
    const onLeave = (d: string) => leave.find((l) => l.artist_id === a.id && d >= l.from_day && d <= l.to_day);
    const pendingHours = pending.filter((p) => p.artist_id === a.id).reduce((s, p) => s + p.n * EFFORT_HOURS[p.complexity], 0);
    const mine = appts.filter((x) => x.artist_id === a.id);
    const days = [];
    for (let d = today; d < until; d = addDays(d, 1)) {
      const off = a.weekly_off.includes(weekdayOf(d));
      const lv = onLeave(d);
      const shiftMin = off || lv ? 0 : shiftEnd - shiftStart;
      const bookedMin = mine
        .filter((x) => istDate(new Date(x.starts_at)) === d)
        .reduce((s, x) => s + (Date.parse(x.ends_at) - Date.parse(x.starts_at)) / 60_000, 0);
      days.push({ day: d, state: off ? 'week_off' : lv ? 'leave' : 'working', shiftHours: shiftMin / 60, tattooHours: Math.round((bookedMin / 60) * 10) / 10, freeHours: Math.max(0, Math.round(((shiftMin - bookedMin) / 60) * 10) / 10) });
    }
    // Now: leave / week-off / tattooing (live appointment) / reported status / available.
    const cur = mine.find((x) => x.state === 'confirmed' && Date.parse(x.starts_at) <= nowMs && Date.parse(x.ends_at) > nowMs);
    const st = status.find((s) => s.artist_id === a.id);
    const nowMin = istMin(ctx.now);
    const todayState = days[0]?.state;
    let now: string;
    if (todayState === 'leave') now = 'on_leave';
    else if (todayState === 'week_off') now = 'week_off';
    else if (nowMin < shiftStart || nowMin >= shiftEnd) now = 'off_shift';
    else if (cur) now = 'tattooing';
    else if (st && (!st.expected_end || Date.parse(st.expected_end) > nowMs)) now = st.status;
    else now = 'available';
    const free7 = days.reduce((s, d) => s + d.freeHours, 0);
    // Design work assumed to use up to half of free hours; the rest stays for tattoos/consults.
    const designCapacity = free7 / 2;
    const load = designCapacity ? pendingHours / designCapacity : pendingHours ? 9 : 0;
    const workload = load >= 1.5 ? 'intervention' : load >= 1 ? 'overloaded' : load >= 0.75 ? 'approaching' : 'normal';
    return {
      id: a.id,
      name: a.name,
      studioCode: a.studio_code,
      level: a.level,
      crossStudio: a.cross_studio,
      weeklyOff: a.weekly_off,
      shift: { start: a.shift_start?.slice(0, 5) ?? '10:00', end: a.shift_end?.slice(0, 5) ?? '21:30' },
      now,
      currentAppointment: cur ? { designId: cur.design_id, until: cur.ends_at } : null,
      pendingDesignHours: pendingHours,
      freeHoursNext: Math.round(free7 * 10) / 10,
      workload,
      capacityFull: free7 < 1,
      days,
      skills: skills.filter((s) => s.artist_id === a.id).map((s) => ({ skill: s.skill, level: s.level, validated: !!s.validated_at })),
    };
  });
}

const SCHEDULE_EDITORS: Role[] = ['system_admin', 'director', 'director_artistry', 'design_ops_manager', 'design_head', 'artist_manager', 'cluster_manager', 'studio_manager'];
const SKILL_VALIDATORS: Role[] = ['system_admin', 'director_artistry', 'design_head', 'artist_manager', 'lead_designer', 'design_ops_manager'];

async function loadArtist(ctx: Ctx, id: string) {
  const a = (await ctx.db.query<{ id: string; studio_code: string; cluster_id: string | null; user_id: string | null }>(`select a.id, a.studio_code, s.cluster_id, a.user_id from artists a join studios s on s.code = a.studio_code where a.id = $1`, [id]))[0];
  if (!a || !can(ctx.user, 'view', { studioCode: a.studio_code, clusterId: a.cluster_id ?? undefined, ownerIds: a.user_id ? [a.user_id] : [] })) throw notFound('Artist not found.');
  return a;
}

const Schedule = z.object({
  weeklyOff: z.array(z.enum(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])).max(3),
  weeklyHours: z.number().int().min(4).max(72).optional(),
  shiftStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  shiftEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
});

/** Per-artist schedule: weekly offs and shift are configurable, never assumed (§17). */
export async function setSchedule(ctx: Ctx, id: string, input: unknown) {
  const a = await loadArtist(ctx, id);
  if (!SCHEDULE_EDITORS.includes(ctx.user.role)) throw new HttpError(403, 'Only managers can change schedules.');
  assertCan(ctx.user, 'edit', { studioCode: a.studio_code, clusterId: a.cluster_id ?? undefined });
  const p = Schedule.safeParse(input);
  if (!p.success) throw badRequest('Weekly off days (up to 3), hours 4–72, shift HH:MM.');
  if (p.data.shiftStart && p.data.shiftEnd && p.data.shiftEnd <= p.data.shiftStart) throw badRequest('Shift end must be after the start.');
  await ctx.db.query(`update artists set weekly_off = $2, weekly_hours = coalesce($3, weekly_hours), shift_start = coalesce($4::time, shift_start), shift_end = coalesce($5::time, shift_end) where id = $1`, [
    id, p.data.weeklyOff, p.data.weeklyHours ?? null, p.data.shiftStart ?? null, p.data.shiftEnd ?? null,
  ]);
  await audit(ctx, 'artist.schedule', id, 'ok', { weeklyOff: p.data.weeklyOff });
  return { ok: true };
}

/**
 * Manager validation of skill levels. Evidence is required (R4): no rating is recorded without
 * a note of what it rests on (approved designs, portfolio review, assessment).
 */
export async function setSkills(ctx: Ctx, id: string, input: { skills?: Record<string, number>; evidence?: string; experienceYears?: Record<string, number>; trainingNeeded?: string[] }) {
  const a = await loadArtist(ctx, id);
  if (!SKILL_VALIDATORS.includes(ctx.user.role)) throw new HttpError(403, 'Only artistry leaders validate skills.');
  assertCan(ctx.user, 'edit', { studioCode: a.studio_code, clusterId: a.cluster_id ?? undefined });
  const entries = Object.entries(input.skills ?? {});
  if (!entries.length || entries.some(([k, v]) => !k.trim() || k.length > 40 || !Number.isInteger(v) || v < 0 || v > 5)) throw badRequest('Skills are 0–5 (0 removes a skill).');
  if (entries.some(([, v]) => v > 0) && (input.evidence ?? '').trim().length < 10) throw badRequest('Say what the levels rest on (e.g. approved designs, portfolio review, assessment).');
  const known = new Set((await ctx.db.query<{ skill: string }>(`select skill from skill_catalog where active`)).map((r) => r.skill));
  const unknown = entries.map(([k]) => k).filter((k) => !known.has(k));
  if (unknown.length) throw badRequest(`Not in the skill catalogue: ${unknown.join(', ')}. Add it to the catalogue first.`);
  await ctx.db.tx(async (t) => {
    for (const [skill, level] of entries) {
      if (level === 0) await t.query(`delete from artist_skills where artist_id = $1 and skill = $2`, [id, skill]);
      else
        await t.query(
          `insert into artist_skills(artist_id, skill, level, validated_by, validated_at, evidence, experience_years, training_needed) values ($1,$2,$3,$4,now(),$5,$6,$7)
           on conflict (artist_id, skill) do update set level = $3, validated_by = $4, validated_at = now(), evidence = $5, experience_years = coalesce($6, artist_skills.experience_years), training_needed = $7`,
          [id, skill, level, ctx.user.id, input.evidence!.trim().slice(0, 500), input.experienceYears?.[skill] ?? null, !!input.trainingNeeded?.includes(skill)],
        );
    }
  });
  await audit(ctx, 'artist.skills', id, 'ok', { count: entries.length });
  return { ok: true };
}

export async function setStatus(ctx: Ctx, id: string, input: { status?: string; minutes?: number; note?: string }) {
  const a = await loadArtist(ctx, id);
  const self = a.user_id === ctx.user.id;
  if (!self) assertCan(ctx.user, 'edit', { studioCode: a.studio_code, clusterId: a.cluster_id ?? undefined });
  if (!['available', 'tattooing', 'designing', 'consultation', 'training', 'break'].includes(input.status ?? '')) throw badRequest('Unknown status.');
  const until = input.minutes ? new Date(ctx.now.getTime() + Math.min(input.minutes, 720) * 60_000).toISOString() : null;
  await ctx.db.query(`insert into artist_status(artist_id, status, starts_at, expected_end, source, updated_by) values ($1,$2,now(),$3,'manual',$4)`, [
    id, input.status, until, ctx.user.id,
  ]);
  return { ok: true };
}

/** Multi-metric scorecard (§18). Ratings stay private: only managers see the star average. */
export async function scorecard(ctx: Ctx, id: string) {
  const a = await loadArtist(ctx, id);
  const self = a.user_id === ctx.user.id;
  const manager = can(ctx.user, 'assign', { studioCode: a.studio_code, clusterId: a.cluster_id ?? undefined });
  if (!self && !manager) throw new HttpError(403, 'Only the artist and their managers can see this scorecard.');
  const d = (await ctx.db.query<{ assigned: number; completed: number; on_time: number; approved: number; first_draft_ok: number; revisions: string | null; weighted_hours: string | null; breaches: number; active: number }>(
    `with mine as (select * from designs where artist_id = $1 and archived_at is null)
     select (select count(*) from allocations where artist_id = $1)::int as assigned,
            (select count(*) from mine where stage in ('tattoo_completed','aftercare','closed'))::int as completed,
            (select count(*) from mine where approved_at is not null and (design_deadline is null or approved_at <= design_deadline))::int as on_time,
            (select count(*) from mine where approved_at is not null)::int as approved,
            (select count(*) from mine where approved_version = 1)::int as first_draft_ok,
            (select avg(approved_version - 1) from mine where approved_version is not null)::text as revisions,
            (select sum(case complexity when 'small' then 2 when 'medium' then 4 when 'large' then 8 else 14 end) from mine where stage in ('approved','appointment_confirmed','tattoo_completed','aftercare','closed'))::text as weighted_hours,
            (select count(*) from sla_events e join mine m on m.id = e.design_id where e.kind = 'reply_breach')::int as breaches,
            (select count(*) from mine where stage in ('artist_assigned','briefing','in_progress','revision','first_draft_shared','client_feedback'))::int as active`,
    [id],
  ))[0];
  const stars = manager
    ? (await ctx.db.query<{ avg: string | null; n: number }>(`select avg(f.score)::text as avg, count(*)::int as n from feedback f join designs m on m.id = f.design_id where m.artist_id = $1 and f.kind = 'stars'`, [id]))[0]
    : null;
  const pct = (x: number, y: number) => (y ? Math.round((x / y) * 100) : null);
  return {
    artistId: id,
    sample: d.approved < 5 ? 'Fewer than 5 approved designs: treat these numbers as early signals only.' : null,
    designsAssigned: d.assigned,
    designsCompleted: d.completed,
    activeDesigns: d.active,
    onTimeApprovalPct: pct(d.on_time, d.approved),
    firstDraftApprovalPct: pct(d.first_draft_ok, d.approved),
    averageRevisions: d.revisions === null ? null : Math.round(Number(d.revisions) * 10) / 10,
    complexityWeightedDesignHours: Number(d.weighted_hours ?? 0),
    replySlaBreaches: d.breaches,
    ...(stars ? { averageStars: stars.avg === null ? null : Math.round(Number(stars.avg) * 10) / 10, ratings: stars.n } : {}),
  };
}

// ── Health (administrator) ──────────────────────────────────────────────────

export async function health(ctx: Ctx) {
  if (!['system_admin', 'design_ops_manager', 'director'].includes(ctx.user.role)) throw new HttpError(403, 'Administrators only.');
  const q = async <T,>(sql: string) => (await ctx.db.query<T>(sql))[0];
  const env = process.env;
  return {
    checkedAt: ctx.now.toISOString(),
    database: { kind: ctx.db.kind, migrations: (await ctx.db.query<{ name: string }>(`select name from schema_migrations order by name`)).map((m) => m.name) },
    chatMonitor: {
      configured: !!env.GOOGLE_SA_KEY && !!env.CHAT_MONITOR_EMAIL,
      ...(await q<{ registered: number; failing: number; last: string | null }>(
        `select (select count(*) from designs where chat_space is not null and archived_at is null)::int as registered,
                (select count(*) from chat_sync where status = 'error')::int as failing, (select max(last_synced_at)::text from chat_sync) as last`,
      )),
    },
    notifications: await q<{ queued: number; failed: number; sent24h: number }>(
      `select count(*) filter (where status = 'queued')::int as queued, count(*) filter (where status = 'failed')::int as failed,
              count(*) filter (where status = 'sent' and sent_at > now() - interval '1 day')::int as "sent24h" from notifications`,
    ),
    escalations: await q<{ open: number; overdue: number }>(`select count(*) filter (where status in ('open','reopened'))::int as open, count(*) filter (where status in ('open','reopened') and response_due < now())::int as overdue from escalations`),
    crm: {
      mode: env.ZOHO_MODE === 'live' ? 'live' : 'simulator',
      checkpoints: await ctx.db.query(`select module, status, last_run, last_error from sync_checkpoints order by module`),
      lastReconciliation: await q(`select run_at, checked, missing_in_adi as "missingInAdi", missing_in_crm as "missingInCrm", mismatched from reconciliation_runs order by id desc limit 1`),
    },
    calendar: {
      mode: env.CALENDAR_MODE ?? (env.NODE_ENV === 'production' || env.APP_ENV === 'production' ? 'off' : 'sim'),
      writesOnlyToTestCalendar: env.CALENDAR_WRITE_APPROVED !== 'true',
      ...(await q<{ linked: number; failing: number; last: string | null }>(
        `select count(*) filter (where external_id is not null)::int as linked, count(*) filter (where last_error is not null)::int as failing, max(synced_at)::text as last from calendar_links`,
      )),
    },
    actions: await q<{ open: number; overdue: number }>(`select count(*) filter (where status in ('open','in_progress'))::int as open, count(*) filter (where status in ('open','in_progress') and due_at < now())::int as overdue from actions`),
    ai: {
      providers: (env.AI_PROVIDERS ?? 'gemini,anthropic').split(',').filter((p) => (p === 'gemini' && env.GEMINI_API_KEY) || (p === 'anthropic' && env.ANTHROPIC_API_KEY)),
      realClientDataApproved: env.AI_REAL_DATA_APPROVED === 'true',
      dailyLimitUsd: Number(env.AI_DAILY_LIMIT_USD ?? 5),
      ...(await q<{ today: string | null; month: string | null; errors: number }>(
        `select sum(cost_usd) filter (where at > now() - interval '1 day')::text as today, sum(cost_usd) filter (where at > date_trunc('month', now()))::text as month,
                count(*) filter (where result = 'error' and at > now() - interval '1 day')::int as errors from ai_usage`,
      )),
    },
    security: await q<{ denied24h: number }>(`select count(*) filter (where result = 'denied' and at > now() - interval '1 day')::int as "denied24h" from audit_log`),
    version: env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local',
  };
}

// ── Quality & NPS (confidential: Cluster Manager and above) ─────────────────

const RATING_VIEWERS: Role[] = ['system_admin', 'director', 'director_artistry', 'director_revenue', 'design_ops_manager', 'design_head', 'cluster_manager'];

export async function qualitySummary(ctx: Ctx) {
  if (!RATING_VIEWERS.includes(ctx.user.role)) throw new HttpError(403, 'Ratings are confidential to Cluster Managers and above.');
  const params: unknown[] = [];
  const where = visibleStudios(ctx, params);
  const agg = (await ctx.db.query<{ stars: string | null; n_stars: number; promoters: number; detractors: number; n_nps: number }>(
    `select avg(f.score) filter (where f.kind = 'stars')::text as stars, count(*) filter (where f.kind = 'stars')::int as n_stars,
            count(*) filter (where f.kind = 'nps' and f.score >= 9)::int as promoters, count(*) filter (where f.kind = 'nps' and f.score <= 6)::int as detractors,
            count(*) filter (where f.kind = 'nps')::int as n_nps
       from feedback f join designs d on d.id = f.design_id join studios s on s.code = d.studio_code where ${where}`,
    params,
  ))[0];
  const low = await ctx.db.query(
    `select f.design_id as "designId", d.studio_code as "studioCode", d.category, f.score as stars, f.comment, f.at,
            (select e.status from escalations e where e.design_id = f.design_id and e.note = 'Low rating' order by e.id desc limit 1) as "caseStatus"
       from feedback f join designs d on d.id = f.design_id join studios s on s.code = d.studio_code
      where f.kind = 'stars' and f.score <= 3 and ${where} order by f.at desc limit 50`,
    params,
  );
  return {
    averageStars: agg.stars === null ? null : Math.round(Number(agg.stars) * 10) / 10,
    ratings: agg.n_stars,
    nps: agg.n_nps ? Math.round(((agg.promoters - agg.detractors) / agg.n_nps) * 100) : null,
    npsResponses: agg.n_nps,
    lowRatings: low,
  };
}
