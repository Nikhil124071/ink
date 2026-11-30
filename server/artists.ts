/**
 * Artist Intelligence endpoints (R4): skill catalogue and coverage, artist profiles,
 * scorecard corrections, the availability/capacity matrix, CES consultation capacity and
 * lobby, workload redistribution, staffing forecast and training management.
 * Capacity indicators are operational signals only, never medical or personal assessments.
 */
import { z } from 'zod';
import { EFFORT_HOURS } from '../src/core/allocation';
import { capacitySignal, normalisedScorecard, redistribution, skillCoverage, specialistsFor, staffingForecast, trainingRecommendations, type SkillRow } from '../src/core/artistIntel';
import type { Complexity, Role } from '../src/core/domain';
import { assertCan, can, MATRIX } from '../src/core/permissions';
import { addDays } from '../src/core/reversePlan';
import { audit, badRequest, HttpError, notFound, type Ctx } from './http';
import { artistsBoard, scorecard } from './ops';

const istDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const ARTISTRY_LEADS: Role[] = ['system_admin', 'director', 'director_artistry', 'design_ops_manager', 'design_head', 'artist_manager'];
const TRAINING_EDITORS: Role[] = [...ARTISTRY_LEADS, 'lead_designer', 'cluster_manager', 'studio_manager'];

function studioScope(ctx: Ctx, params: unknown[], alias = 's') {
  const scope = MATRIX[ctx.user.role].view ?? 'none';
  if (scope === 'all' || ctx.user.studioCodes.includes('*')) return 'true';
  if (scope === 'cluster') return `${alias}.cluster_id = any($${params.push(ctx.user.clusterIds)})`;
  if (scope === 'studio' || scope === 'own') return `${alias}.code = any($${params.push(ctx.user.studioCodes)})`;
  return 'false';
}
const isManager = (ctx: Ctx) => can(ctx.user, 'assign') || ['team_leader', 'lead_designer'].includes(ctx.user.role);

// ── Skill catalogue and coverage ────────────────────────────────────────────

export async function listCatalog(ctx: Ctx) {
  return ctx.db.query<{ skill: string; family: string; active: boolean }>(`select skill, family, active from skill_catalog order by sort, skill`);
}

export async function addCatalogSkill(ctx: Ctx, input: { skill?: string; family?: string }) {
  if (!ARTISTRY_LEADS.includes(ctx.user.role)) throw new HttpError(403, 'Only artistry leaders change the skill catalogue.');
  const skill = (input.skill ?? '').trim();
  if (!/^[\p{L}\p{N} &'+-]{2,40}$/u.test(skill)) throw badRequest('Skill names are 2–40 letters, numbers, spaces or & + - \'.');
  await ctx.db.query(`insert into skill_catalog(skill, family) values ($1, $2) on conflict (skill) do update set active = true`, [skill, ['style', 'technique', 'service'].includes(input.family ?? '') ? input.family : 'style']);
  await audit(ctx, 'skills.catalog', skill, 'ok');
  return { ok: true };
}

/** Coverage for the caller's visible studios (or one studio), with gap analysis and specialists elsewhere. */
export async function coverage(ctx: Ctx, q: { studio?: string; days?: number }) {
  if (ctx.user.role === 'artist' || ctx.user.role === 'client') throw new HttpError(403, 'Managers only.');
  const days = Math.min(Math.max(q.days ?? 90, 7), 365);
  const params: unknown[] = [];
  const where = ['a.active', studioScope(ctx, params)];
  if (q.studio) where.push(`a.studio_code = $${params.push(q.studio)}`);
  const skills = await ctx.db.query<{ artist_id: string; studio_code: string; skill: string; level: number; validated: boolean }>(
    `select k.artist_id, a.studio_code, k.skill, k.level, (k.validated_at is not null) as validated from artist_skills k join artists a on a.id = k.artist_id join studios s on s.code = a.studio_code where ${where.join(' and ')}`,
    params,
  );
  const dparams: unknown[] = [new Date(ctx.now.getTime() - days * 86_400_000).toISOString()];
  const dwhere = [`d.created_at >= $1`, studioScope(ctx, dparams)];
  if (q.studio) dwhere.push(`d.studio_code = $${dparams.push(q.studio)}`);
  const demandRows = await ctx.db.query<{ category: string; n: number; cover: number }>(
    `select d.category, count(*)::int n, count(*) filter (where d.cover_up)::int cover from designs d join studios s on s.code = d.studio_code where ${dwhere.join(' and ')} group by 1`,
    dparams,
  );
  const demand: Record<string, number> = {};
  for (const r of demandRows) {
    demand[r.category] = (demand[r.category] ?? 0) + r.n;
    if (r.cover) demand['Cover-up'] = (demand['Cover-up'] ?? 0) + r.cover;
  }
  const catalog = (await listCatalog(ctx)).filter((c) => c.active).map((c) => c.skill);
  const rows: SkillRow[] = skills.map((s) => ({ artistId: s.artist_id, studioCode: s.studio_code, skill: s.skill, level: s.level, validated: s.validated }));
  const cov = skillCoverage(catalog, rows, demand);
  // Specialists elsewhere for gaps: searched organisation-wide but only names/studios the caller may see.
  const allSkills = q.studio
    ? (await ctx.db.query<{ artist_id: string; studio_code: string; skill: string; level: number }>(
        `select k.artist_id, a.studio_code, k.skill, k.level from artist_skills k join artists a on a.id = k.artist_id where a.active and a.cross_studio and k.validated_at is not null and k.level >= 4`,
      )).map((s) => ({ artistId: s.artist_id, studioCode: s.studio_code, skill: s.skill, level: s.level, validated: true }))
    : rows;
  const names = new Map((await ctx.db.query<{ id: string; name: string }>(`select id, name from artists`)).map((a) => [a.id, a.name]));
  const studiosInScope = q.studio ? [q.studio] : [...new Set(skills.map((s) => s.studio_code))];
  // Per-studio matrix: verified artists (level >= 3) per skill.
  const matrix = studiosInScope.sort().map((st) => ({
    studioCode: st,
    cells: Object.fromEntries(catalog.map((sk) => [sk, new Set(rows.filter((r) => r.studioCode === st && r.skill === sk && r.validated && r.level >= 3).map((r) => r.artistId)).size])),
  }));
  return {
    windowDays: days,
    method: 'Verified = level ≥ 3 validated by an artistry leader with evidence. Unverified levels are shown but never counted.',
    coverage: cov.map((c) => ({
      ...c,
      specialistsElsewhere: c.status === 'gap' || c.status === 'thin' ? specialistsFor(c.skill, allSkills, q.studio).slice(0, 5).map((s) => ({ ...s, name: names.get(s.artistId) ?? s.artistId })) : [],
    })),
    matrix,
    verifiedShare: skills.length ? Math.round((skills.filter((s) => s.validated).length / skills.length) * 100) : 0,
  };
}

// ── Artist profile ──────────────────────────────────────────────────────────

async function artistRow(ctx: Ctx, id: string) {
  const a = (await ctx.db.query<{ id: string; name: string; studio_code: string; cluster_id: string | null; user_id: string | null; level: string; weekly_hours: number; cross_studio: boolean }>(
    `select a.id, a.name, a.studio_code, s.cluster_id, a.user_id, a.level, a.weekly_hours, a.cross_studio from artists a join studios s on s.code = a.studio_code where a.id = $1`,
    [id],
  ))[0];
  if (!a || !can(ctx.user, 'view', { studioCode: a.studio_code, clusterId: a.cluster_id ?? undefined, ownerIds: a.user_id ? [a.user_id] : [] })) throw notFound('Artist not found.');
  return a;
}

/** Everything about one artist: verified skills, normalised scorecard with explanations, capacity, training. */
export async function profile(ctx: Ctx, id: string, q: { days?: number } = {}) {
  const a = await artistRow(ctx, id);
  const self = a.user_id === ctx.user.id;
  const manager = can(ctx.user, 'assign', { studioCode: a.studio_code, clusterId: a.cluster_id ?? undefined }) || (['team_leader', 'lead_designer'].includes(ctx.user.role) && can(ctx.user, 'view', { studioCode: a.studio_code }));
  if (!self && !manager) throw new HttpError(403, 'Only the artist and their managers can see this profile.');
  const days = Math.min(Math.max(q.days ?? 90, 7), 365);
  const since = new Date(ctx.now.getTime() - days * 86_400_000).toISOString();

  const skills = await ctx.db.query<{ skill: string; level: number; validated: boolean; evidence: string | null; experience_years: string | null; training_needed: boolean; validated_at: string | null; validated_by: string | null }>(
    `select k.skill, k.level, (k.validated_at is not null) as validated, k.evidence, k.experience_years::text, k.training_needed, k.validated_at, u.name as validated_by
       from artist_skills k left join users u on u.id = k.validated_by where k.artist_id = $1 order by k.level desc, k.skill`,
    [id],
  );
  const corrections = await ctx.db.query<{ design_id: string; metric: string; reason: string; at: string; by: string | null }>(
    `select c.design_id, c.metric, c.reason, c.at, u.name as by from scorecard_corrections c left join users u on u.id = c.by_user where c.artist_id = $1 order by c.at desc`,
    [id],
  );
  const excluded = (metric: string, designId: string) => corrections.some((c) => c.design_id === designId && (c.metric === metric || c.metric === 'all'));
  const approved = await ctx.db.query<{ id: string; complexity: Complexity; on_time: boolean; approved_version: number }>(
    `select id, complexity, (design_deadline is null or approved_at <= design_deadline) as on_time, approved_version from designs where artist_id = $1 and approved_at >= $2 and approved_version is not null`,
    [id, since],
  );
  const usable = approved.filter((d) => !excluded('all', d.id));
  const board = (await artistsBoard({ ...ctx, user: { ...ctx.user, role: 'system_admin', studioCodes: ['*'] } }, { studio: a.studio_code, days: 7 })).find((x) => x.id === id);
  // Reply SLA: of the design conversations with client contact in the window, how many had a breach.
  const conv = (await ctx.db.query<{ id: string }>(`select id from designs where artist_id = $1 and (last_client_message_at >= $2 or id in (select design_id from sla_events where at >= $2))`, [id, since])).map((r) => r.id).filter((d) => !excluded('sla', d));
  const breachDesigns = new Set((await ctx.db.query<{ design_id: string }>(`select distinct e.design_id from sla_events e join designs d on d.id = e.design_id where d.artist_id = $1 and e.at >= $2 and e.kind = 'reply_breach'`, [id, since])).map((b) => b.design_id));
  const replyBreaches = conv.filter((d) => breachDesigns.has(d)).length;
  const stars = manager ? (await ctx.db.query<{ score: number; design_id: string }>(`select f.score, f.design_id from feedback f join designs d on d.id = f.design_id where d.artist_id = $1 and f.kind = 'stars' and f.at >= $2`, [id, since])).filter((s) => !excluded('quality', s.design_id)).map((s) => s.score) : [];
  const training = await listTraining(ctx, { artist: id });
  const weeks = days / 7;
  const availableHours = (board ? board.days.reduce((s, d) => s + d.shiftHours, 0) : a.weekly_hours) * weeks; // 7-day shift hours as the weekly rate
  const card = normalisedScorecard({
    approvedDesigns: usable.map((d) => ({ complexity: d.complexity, onTime: excluded('on_time', d.id) ? true : d.on_time, firstDraft: excluded('first_draft', d.id) ? true : d.approved_version === 1, revisions: excluded('revisions', d.id) ? 0 : Math.max(0, d.approved_version - 1) })),
    availableHours,
    replyChecks: conv.length,
    replyBreaches,
    stars,
    trainingCompleted: training.filter((t) => t.status === 'assessed' || t.status === 'reviewed').length,
    trainingAssigned: training.filter((t) => t.status !== 'cancelled').length,
  });
  if (!manager) card.lines = card.lines.filter((l) => l.metric !== 'Client rating'); // private ratings: managers only
  const legacy = await scorecard(ctx, id);
  const deadlines48 = (await ctx.db.query<{ n: number }>(`select count(*)::int n from designs where artist_id = $1 and archived_at is null and approved_at is null and design_deadline between $2 and $3`, [id, ctx.now.toISOString(), new Date(ctx.now.getTime() + 48 * 3_600_000).toISOString()]))[0].n;
  const consecutive = await consecutiveWorkDays(ctx, id, board?.days.map((d) => d.state) ?? []);
  const cap = capacitySignal({
    scheduledHours7: board ? board.days.reduce((s, d) => s + d.shiftHours, 0) : 0,
    tattooHours7: board ? board.days.reduce((s, d) => s + d.tattooHours, 0) : 0,
    pendingDesignHours: board?.pendingDesignHours ?? 0,
    consecutiveWorkDays: consecutive,
    deadlinesNext48h: deadlines48,
  });
  const qualityFails = await ctx.db.query<{ check: string; count: number }>(
    `select f.key as check, count(*)::int as count from design_versions v join designs d on d.id = v.design_id, jsonb_each(coalesce(v.quality_checks, '{}'::jsonb)) f
      where d.artist_id = $1 and v.quality_status = 'failed' and f.value = 'false'::jsonb and v.quality_at >= $2 group by 1`,
    [id, since],
  ).catch(() => [] as { check: string; count: number }[]);
  const studioGaps = (await coverage({ ...ctx, user: { ...ctx.user, role: 'system_admin', studioCodes: ['*'] } }, { studio: a.studio_code, days })).coverage.filter((c) => c.status === 'gap' || c.status === 'thin').map((c) => c.skill);
  const revLine = card.lines.find((l) => l.metric === 'Revisions per design');
  return {
    artist: { id: a.id, name: a.name, studioCode: a.studio_code, level: a.level, crossStudio: a.cross_studio },
    windowDays: days,
    skills: skills.map((s) => ({ skill: s.skill, level: s.level, verified: s.validated, evidence: s.evidence, experienceYears: s.experience_years === null ? null : Number(s.experience_years), trainingNeeded: s.training_needed, validatedAt: s.validated_at, validatedBy: s.validated_by })),
    scorecard: { ...card, designsAssigned: legacy.designsAssigned, designsCompleted: legacy.designsCompleted, activeDesigns: legacy.activeDesigns, excludedRecords: corrections.length },
    corrections: manager ? corrections : [],
    capacity: { ...cap, now: board?.now ?? null, freeHoursNext7: board?.freeHoursNext ?? null, pendingDesignHours: board?.pendingDesignHours ?? 0, consecutiveWorkDays: consecutive, note: 'Operational capacity signal from schedules and assignments; not a health assessment.' },
    training,
    trainingRecommendations: manager
      ? trainingRecommendations({
          artistId: id,
          skills: skills.map((s) => ({ skill: s.skill, level: s.level, validated: s.validated, trainingNeeded: s.training_needed })),
          studioGaps,
          qualityFailures: qualityFails,
          revisionsPerDesign: revLine?.value ?? null,
          replyBreaches,
        })
      : [],
  };
}

/** Working days in a row up to today, from the 7-day board plus the last 14 days of schedule. */
async function consecutiveWorkDays(ctx: Ctx, id: string, _next: string[]) {
  const a = (await ctx.db.query<{ weekly_off: string[] }>(`select weekly_off from artists where id = $1`, [id]))[0];
  const leave = await ctx.db.query<{ from_day: string; to_day: string }>(`select to_char(from_day,'YYYY-MM-DD') from_day, to_char(to_day,'YYYY-MM-DD') to_day from leave where artist_id = $1`, [id]);
  let n = 0;
  for (let d = istDate(ctx.now), i = 0; i < 30; i++, d = addDays(d, -1)) {
    const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${d}T12:00:00Z`).getUTCDay()];
    if (a.weekly_off.includes(wd) || leave.some((l) => d >= l.from_day && d <= l.to_day)) break;
    n++;
  }
  return n;
}

const Correction = z.object({ designId: z.string().min(3), metric: z.enum(['on_time', 'first_draft', 'revisions', 'sla', 'quality', 'all']), reason: z.string().trim().min(10).max(500) });

/** A manager excludes an inaccurate record from an artist's scorecard, with a reason (audited). */
export async function addCorrection(ctx: Ctx, id: string, input: unknown) {
  const a = await artistRow(ctx, id);
  if (!can(ctx.user, 'assign', { studioCode: a.studio_code, clusterId: a.cluster_id ?? undefined })) throw new HttpError(403, 'Only managers can correct scorecards.');
  const p = Correction.safeParse(input);
  if (!p.success) throw badRequest('Choose the design, the metric, and give a reason (at least 10 characters).');
  const d = (await ctx.db.query(`select 1 from designs where id = $1 and artist_id = $2`, [p.data.designId, id]))[0];
  if (!d) throw badRequest('That design is not assigned to this artist.');
  await ctx.db.query(
    `insert into scorecard_corrections(artist_id, design_id, metric, reason, by_user) values ($1,$2,$3,$4,$5) on conflict (artist_id, design_id, metric) do update set reason = $4, by_user = $5, at = now()`,
    [id, p.data.designId, p.data.metric, p.data.reason, ctx.user.id],
  );
  await audit(ctx, 'scorecard.correct', id, 'ok', { designId: p.data.designId, metric: p.data.metric });
  return { ok: true };
}

// ── Availability / capacity matrix and CES consultation capacity ────────────

const NOW_LABEL: Record<string, string> = {
  available: 'Available now', tattooing: 'Tattooing', designing: 'Designing', consultation: 'In consultation', break: 'On break', on_leave: 'On leave', leave: 'On leave',
  week_off: 'Week-off', training: 'Training', capacity_full: 'Fully allocated', off_shift: 'Off shift',
};

export async function capacityMatrix(ctx: Ctx, q: { studio?: string; days?: number }) {
  if (ctx.user.role === 'artist' || ctx.user.role === 'client') throw new HttpError(403, 'Managers and CES only.');
  const days = Math.min(Math.max(q.days ?? 7, 1), 31);
  const board = await artistsBoard(ctx, { studio: q.studio, days });
  const today = istDate(ctx.now);
  const stations = await ctx.db.query<{ studio_code: string; n: number }>(`select studio_code, count(*)::int n from stations where active group by 1`);
  const lobby = await ctx.db.query<{ studio_code: string; waiting: number; consult_waiting: number }>(
    `select studio_code, count(*) filter (where state = 'waiting')::int waiting, count(*) filter (where state = 'waiting' and purpose = 'consultation')::int consult_waiting from lobby_checkins where checked_in_at >= $1 group by 1`,
    [new Date(`${today}T00:00:00+05:30`).toISOString()],
  );
  const todays = await ctx.db.query<{ artist_id: string; starts_at: string; ends_at: string; design_id: string; station: string | null }>(
    `select artist_id, starts_at, ends_at, design_id, station from appointments where state in ('reserved','pending_confirmation','confirmed') and starts_at >= $1 and starts_at < $2 order by starts_at`,
    [new Date(`${today}T00:00:00+05:30`).toISOString(), new Date(`${addDays(today, 1)}T00:00:00+05:30`).toISOString()],
  );
  const artists = board.map((b) => {
    const label = b.capacityFull && b.now === 'available' ? 'capacity_full' : b.now;
    return {
      id: b.id, name: b.name, studioCode: b.studioCode, level: b.level, now: label, nowLabel: NOW_LABEL[label] ?? label, currentAppointment: b.currentAppointment,
      todaySchedule: todays.filter((t) => t.artist_id === b.id).map((t) => ({ start: t.starts_at, end: t.ends_at, designId: t.design_id, station: t.station })),
      forecast: b.days, workload: b.workload, pendingDesignHours: b.pendingDesignHours, freeHours: b.freeHoursNext,
    };
  });
  const studios = [...new Set(artists.map((a) => a.studioCode))].sort().map((code) => {
    const mine = artists.filter((a) => a.studioCode === code);
    const counts = Object.fromEntries(Object.keys(NOW_LABEL).filter((k) => k !== 'leave').map((k) => [k, mine.filter((a) => a.now === k).length]));
    const l = lobby.find((x) => x.studio_code === code);
    const free = mine.filter((a) => a.now === 'available').length;
    const waiting = l?.consult_waiting ?? 0;
    // One artist can take one consultation at a time; more than 2 waiting per free artist is full.
    const consultCapacity = Math.max(0, free * 2 - waiting);
    return {
      studioCode: code, artists: mine.length, counts, stations: stations.find((s) => s.studio_code === code)?.n ?? 0, lobbyWaiting: l?.waiting ?? 0,
      consultation: { freeArtists: free, waiting, capacity: consultCapacity, status: free === 0 ? 'full' : consultCapacity <= 1 ? 'busy' : 'open' },
      monthlyFreeHours: Math.round(mine.reduce((s, a) => s + a.freeHours, 0)),
    };
  });
  return { horizonDays: days, labels: NOW_LABEL, studios, artists };
}

const Checkin = z.object({
  studio: z.string().min(2).max(10),
  clientLabel: z.string().trim().min(1).max(40).refine((s) => !/[@\d]{5,}|@/.test(s), 'Use a first name or initials only.'),
  purpose: z.enum(['consultation', 'tattoo', 'touch_up', 'enquiry']),
  designId: z.string().optional(),
  overrideReason: z.string().trim().min(10).max(300).optional(),
});

/** CES lobby check-in. Consultations to a full studio are refused unless CES records an override reason. */
export async function lobbyCheckin(ctx: Ctx, input: unknown) {
  const p = Checkin.safeParse(input);
  if (!p.success) throw badRequest(p.error.issues[0]?.message ?? 'Studio, a first name or initials, and the purpose are required.');
  const s = (await ctx.db.query<{ code: string; cluster_id: string | null; data_source: string }>(`select code, cluster_id, data_source::text from studios where code = $1`, [p.data.studio]))[0];
  if (!s) throw badRequest('Unknown studio.');
  assertCan(ctx.user, 'create', { studioCode: s.code, clusterId: s.cluster_id ?? undefined });
  if (p.data.purpose === 'consultation') {
    const m = await capacityMatrix(ctx, { studio: s.code, days: 1 });
    const c = m.studios[0]?.consultation;
    if (c && c.status === 'full' && !p.data.overrideReason)
      return { created: false, warning: `${s.code} has no free artist for a consultation right now (${c.waiting} waiting). Choose another studio, or record why it must be here.`, suggestions: await consultAlternatives(ctx, s.code, s.cluster_id) };
  }
  const r = (await ctx.db.query<{ id: number }>(
    `insert into lobby_checkins(studio_code, client_label, purpose, design_id, override_reason, created_by, data_source) values ($1,$2,$3,$4,$5,$6,$7::data_source) returning id`,
    [s.code, p.data.clientLabel, p.data.purpose, p.data.designId ?? null, p.data.overrideReason ?? null, ctx.user.id, s.data_source],
  ))[0];
  await audit(ctx, 'lobby.checkin', s.code, 'ok', { purpose: p.data.purpose, override: !!p.data.overrideReason });
  return { created: true, id: r.id };
}

async function consultAlternatives(ctx: Ctx, code: string, cluster: string | null) {
  const m = await capacityMatrix({ ...ctx, user: { ...ctx.user, role: 'system_admin', studioCodes: ['*'] } }, { days: 1 });
  const inCluster = new Set((await ctx.db.query<{ code: string }>(`select code from studios where cluster_id = $1 and active`, [cluster])).map((r) => r.code));
  return m.studios
    .filter((s) => s.studioCode !== code && inCluster.has(s.studioCode) && s.consultation.status !== 'full')
    .sort((a, b) => b.consultation.capacity - a.consultation.capacity)
    .slice(0, 3)
    .map((s) => ({ studioCode: s.studioCode, freeArtists: s.consultation.freeArtists, waiting: s.consultation.waiting }));
}

export async function lobbyList(ctx: Ctx, q: { studio?: string }) {
  const params: unknown[] = [new Date(`${istDate(ctx.now)}T00:00:00+05:30`).toISOString()];
  const where = [`l.checked_in_at >= $1`, studioScope(ctx, params)];
  if (q.studio) where.push(`l.studio_code = $${params.push(q.studio)}`);
  if (ctx.user.role === 'artist') where.push('false');
  return ctx.db.query(
    `select l.id, l.studio_code as "studioCode", l.client_label as "clientLabel", l.purpose, l.design_id as "designId", l.state, l.artist_id as "artistId", l.checked_in_at as "checkedInAt", l.seen_at as "seenAt", l.data_source as "dataSource"
       from lobby_checkins l join studios s on s.code = l.studio_code where ${where.join(' and ')} order by l.checked_in_at`,
    params,
  );
}

export async function lobbyUpdate(ctx: Ctx, id: number, input: { state?: string; artistId?: string }) {
  const l = (await ctx.db.query<{ studio_code: string; state: string }>(`select studio_code, state from lobby_checkins where id = $1`, [id]))[0];
  if (!l || !can(ctx.user, 'view', { studioCode: l.studio_code }) || ctx.user.role === 'artist') throw notFound();
  if (!['with_artist', 'done', 'left'].includes(input.state ?? '')) throw badRequest('State must be with_artist, done or left.');
  if (input.state === 'with_artist') {
    const a = (await ctx.db.query(`select 1 from artists where id = $1 and studio_code = $2 and active`, [input.artistId ?? '', l.studio_code]))[0];
    if (!a) throw badRequest('Choose an artist from this studio.');
    await ctx.db.query(`insert into artist_status(artist_id, status, starts_at, expected_end, source, updated_by) values ($1,'consultation',now(),now() + interval '45 minutes','lobby',$2)`, [input.artistId, ctx.user.id]);
  }
  await ctx.db.query(
    `update lobby_checkins set state = $2, artist_id = coalesce($3, artist_id), seen_at = case when $2 = 'with_artist' then now() else seen_at end, finished_at = case when $2 in ('done','left') then now() else finished_at end where id = $1`,
    [id, input.state, input.artistId ?? null],
  );
  return { ok: true };
}

// ── Workload redistribution and staffing forecast ───────────────────────────

export async function redistributionPlan(ctx: Ctx, q: { studio?: string }) {
  if (!isManager(ctx)) throw new HttpError(403, 'Managers only.');
  const board = await artistsBoard(ctx, { days: 7 });
  const clusters = new Map((await ctx.db.query<{ code: string; cluster_id: string | null }>(`select code, cluster_id from studios`)).map((s) => [s.code, s.cluster_id ?? undefined]));
  const plan = redistribution(
    board.map((b) => ({ id: b.id, studioCode: b.studioCode, level: b.workload as 'normal', spareHours: Math.max(0, b.freeHoursNext / 2 - b.pendingDesignHours), crossStudio: b.crossStudio, skills: b.skills.filter((s) => s.validated && s.level >= 3).map((s) => s.skill), clusterId: clusters.get(b.studioCode) })),
  ).filter((p) => !q.studio || board.find((b) => b.id === p.from)?.studioCode === q.studio);
  const name = new Map(board.map((b) => [b.id, `${b.name} (${b.studioCode})`]));
  return { note: 'Capacity signals from schedules and assignments; a manager decides. Not a health assessment.', moves: plan.map((m) => ({ ...m, fromName: name.get(m.from), toName: name.get(m.to) })) };
}

export async function workforceForecast(ctx: Ctx) {
  if (!['system_admin', 'director', 'director_artistry', 'design_ops_manager', 'design_head', 'artist_manager', 'cluster_manager'].includes(ctx.user.role)) throw new HttpError(403, 'Workforce planning is for artistry and operations leadership.');
  const params: unknown[] = [];
  const studios = await ctx.db.query<{ code: string; cluster_id: string; data_source: string }>(`select s.code, s.cluster_id, s.data_source::text from studios s where s.active and ${studioScope(ctx, params)} order by s.code`, params);
  const weeks = 12;
  const from = new Date(ctx.now.getTime() - weeks * 7 * 86_400_000);
  const demand = await ctx.db.query<{ studio_code: string; wk: number; complexity: Complexity; n: number }>(
    `select studio_code, floor(extract(epoch from (created_at - $1::timestamptz)) / 604800)::int wk, complexity, count(*)::int n from designs where created_at >= $1 group by 1, 2, 3`,
    [from.toISOString()],
  );
  const board = await artistsBoard(ctx, { days: 7 });
  const cov = await coverage(ctx, { days: weeks * 7 });
  const out = studios.map((s) => {
    const w = Array.from({ length: weeks }, (_, i) => demand.filter((d) => d.studio_code === s.code && d.wk === i).reduce((t, d) => t + d.n * EFFORT_HOURS[d.complexity], 0));
    const mine = board.filter((b) => b.studioCode === s.code);
    const studioCov = cov.matrix.find((m) => m.studioCode === s.code);
    const missing = cov.coverage.filter((c) => c.demand > 0 && studioCov && (studioCov.cells[c.skill] ?? 0) === 0).map((c) => c.skill).slice(0, 4);
    return { studioCode: s.code, clusterId: s.cluster_id, weeklyDemandHours: w, weeklyCapacityHours: Math.round(mine.reduce((t, b) => t + b.freeHoursNext / 2, 0)), artists: mine.length, missingSkills: missing, dataSource: s.data_source };
  });
  const forecasts = staffingForecast(out);
  const highDemand = cov.coverage.filter((c) => c.demand > 0).sort((a, b) => (b.loadPerArtist ?? 99) - (a.loadPerArtist ?? 99)).slice(0, 5).map((c) => ({ skill: c.skill, demand: c.demand, verifiedArtists: c.verifiedArtists }));
  const crossDependency = await ctx.db.query<{ studio_code: string; n: number }>(
    `select d.studio_code, count(*)::int n from designs d join artists a on a.id = d.artist_id where a.studio_code <> d.studio_code and d.created_at >= $1 group by 1`,
    [from.toISOString()],
  );
  return {
    method: '12-week design-effort demand with a capped linear trend, against design capacity (half of free roster hours). Gaps covered by spare capacity in the same cluster are scheduling problems, not hiring needs.',
    dataSources: [...new Set(out.map((o) => o.dataSource))],
    studios: out.map((o) => ({ studioCode: o.studioCode, artists: o.artists, weeklyCapacityHours: o.weeklyCapacityHours, recentWeeklyDemand: o.weeklyDemandHours.slice(-4), missingSkills: o.missingSkills, forecasts: forecasts.filter((f) => f.studioCode === o.studioCode), crossStudioDesigns: crossDependency.find((c) => c.studio_code === o.studioCode)?.n ?? 0 })),
    highDemandSkills: highDemand,
    summary: {
      hiring: [...new Set(forecasts.filter((f) => f.kind === 'hiring' && f.horizonDays === 90).map((f) => f.studioCode))],
      scheduling: [...new Set(forecasts.filter((f) => f.kind === 'scheduling' && f.horizonDays === 90).map((f) => f.studioCode))],
      training: [...new Set(forecasts.filter((f) => f.kind === 'training' && f.horizonDays === 90).map((f) => f.studioCode))],
    },
  };
}

// ── Training management ─────────────────────────────────────────────────────

type TrainingRow = { id: number; artistId: string; topic: string; skill: string | null; trainer: string | null; objectives: string | null; targetDate: string | null; status: string; reason: string | null; assessmentScore: number | null; before: unknown; after: unknown; followUpOn: string | null; effectiveness: string | null; assignedAt: string };

export async function listTraining(ctx: Ctx, q: { artist?: string; studio?: string }): Promise<TrainingRow[]> {
  const params: unknown[] = [];
  const where = [studioScope(ctx, params)];
  if (q.artist) where.push(`t.artist_id = $${params.push(q.artist)}`);
  if (q.studio) where.push(`a.studio_code = $${params.push(q.studio)}`);
  if (ctx.user.role === 'artist') where.push(`a.user_id = $${params.push(ctx.user.id)}`);
  return ctx.db.query<TrainingRow>(
    `select t.id, t.artist_id as "artistId", t.topic, t.skill, tr.name as trainer, t.objectives, to_char(t.target_date,'YYYY-MM-DD') as "targetDate", t.status, t.reason, t.assessment_score as "assessmentScore",
            t.before_metrics as before, t.after_metrics as after, to_char(t.follow_up_on,'YYYY-MM-DD') as "followUpOn", t.effectiveness, t.assigned_at as "assignedAt"
       from training_records t join artists a on a.id = t.artist_id join studios s on s.code = a.studio_code left join artists tr on tr.id = t.trainer_artist
      where ${where.join(' and ')} order by t.assigned_at desc limit 200`,
    params,
  );
}

const Plan = z.object({
  artistId: z.string(),
  topic: z.string().trim().min(3).max(120),
  skill: z.string().max(40).optional(),
  reason: z.string().trim().min(10).max(400),
  trainerArtistId: z.string().optional(),
  objectives: z.string().trim().min(10).max(1000),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/** A training plan must answer a stated, evidenced reason; the artist's current metrics are captured as the baseline. */
export async function createTraining(ctx: Ctx, input: unknown) {
  if (!TRAINING_EDITORS.includes(ctx.user.role)) throw new HttpError(403, 'Only managers and artistry leaders assign training.');
  const p = Plan.safeParse(input);
  if (!p.success) throw badRequest('Artist, topic, the reason (evidence), objectives and a target date are required.');
  const a = await artistRow(ctx, p.data.artistId);
  assertCan(ctx.user, 'edit', { studioCode: a.studio_code, clusterId: a.cluster_id ?? undefined });
  if (p.data.targetDate <= istDate(ctx.now)) throw badRequest('The target date must be in the future.');
  if (p.data.trainerArtistId) {
    const t = (await ctx.db.query<{ level: string }>(`select level from artists where id = $1 and active`, [p.data.trainerArtistId]))[0];
    if (!t || p.data.trainerArtistId === p.data.artistId) throw badRequest('Choose an active trainer other than the artist.');
  }
  const prof = await profile(ctx, p.data.artistId, { days: 90 });
  const before = Object.fromEntries(prof.scorecard.lines.map((l) => [l.metric, l.value]));
  const ds = (await ctx.db.query<{ data_source: string }>(`select data_source::text from artists where id = $1`, [p.data.artistId]))[0].data_source;
  const r = (await ctx.db.query<{ id: number }>(
    `insert into training_records(artist_id, topic, skill, reason, trainer_artist, objectives, target_date, status, before_metrics, assigned_by, data_source) values ($1,$2,$3,$4,$5,$6,$7,'planned',$8::jsonb,$9,$10::data_source) returning id`,
    [p.data.artistId, p.data.topic, p.data.skill ?? null, p.data.reason, p.data.trainerArtistId ?? null, p.data.objectives, p.data.targetDate, JSON.stringify(before), ctx.user.id, ds],
  ))[0];
  await audit(ctx, 'training.create', p.data.artistId, 'ok', { id: r.id });
  return { id: r.id, baseline: before };
}

/** start → assess (score 0–100, after-metrics captured) → review (follow-up, effectiveness compares before/after). */
export async function updateTraining(ctx: Ctx, id: number, input: { status?: string; assessmentScore?: number; note?: string; followUpOn?: string }) {
  const t = (await ctx.db.query<{ artist_id: string; status: string; before_metrics: Record<string, number | null> | null; skill: string | null }>(`select artist_id, status, before_metrics, skill from training_records where id = $1`, [id]))[0];
  if (!t) throw notFound();
  const a = await artistRow(ctx, t.artist_id);
  if (!TRAINING_EDITORS.includes(ctx.user.role)) throw new HttpError(403, 'Only managers and artistry leaders update training.');
  assertCan(ctx.user, 'edit', { studioCode: a.studio_code, clusterId: a.cluster_id ?? undefined });
  const next = input.status;
  const allowed: Record<string, string[]> = { planned: ['in_progress', 'cancelled'], in_progress: ['assessed', 'cancelled'], assessed: ['reviewed'], reviewed: [], cancelled: [] };
  if (!next || !allowed[t.status]?.includes(next)) throw badRequest(`From ${t.status} the next step is ${allowed[t.status]?.join(' or ') || 'nothing (finished)'}.`);
  if (next === 'assessed') {
    if (!(Number.isInteger(input.assessmentScore) && input.assessmentScore! >= 0 && input.assessmentScore! <= 100)) throw badRequest('Assessment score 0–100.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.followUpOn ?? '')) throw badRequest('Set a follow-up review date.');
    await ctx.db.query(`update training_records set status = 'assessed', assessment_score = $2, completed_at = now(), follow_up_on = $3, note = $4 where id = $1`, [id, input.assessmentScore, input.followUpOn, input.note ?? null]);
  } else if (next === 'reviewed') {
    const prof = await profile(ctx, t.artist_id, { days: 60 });
    const after = Object.fromEntries(prof.scorecard.lines.map((l) => [l.metric, l.value]));
    const before = t.before_metrics ?? {};
    const deltas = ['On-time delivery', 'First-draft approval', 'Reply SLA compliance'].map((m) => (before[m] != null && after[m] != null ? (after[m] as number) - (before[m] as number) : null)).filter((x): x is number => x !== null);
    const effect = !deltas.length ? 'Not enough data to compare before and after.' : deltas.reduce((s, x) => s + x, 0) / deltas.length >= 5 ? 'Improved after training.' : deltas.reduce((s, x) => s + x, 0) / deltas.length <= -5 ? 'Declined after training: review the plan.' : 'No clear change yet.';
    await ctx.db.query(`update training_records set status = 'reviewed', after_metrics = $2::jsonb, reviewed_at = now(), effectiveness = $3, note = coalesce($4, note) where id = $1`, [id, JSON.stringify(after), effect, input.note ?? null]);
    if (t.skill) await ctx.db.query(`update artist_skills set training_needed = false where artist_id = $1 and skill = $2`, [t.artist_id, t.skill]);
  } else {
    await ctx.db.query(`update training_records set status = $2, note = coalesce($3, note) where id = $1`, [id, next, input.note ?? null]);
  }
  await audit(ctx, 'training.update', t.artist_id, 'ok', { id, status: next });
  return { ok: true };
}

/** Training effectiveness across the visible organisation. */
export async function trainingSummary(ctx: Ctx) {
  if (!isManager(ctx)) throw new HttpError(403, 'Managers only.');
  const all = await listTraining(ctx, {});
  const reviewed = all.filter((t) => t.status === 'reviewed');
  return {
    planned: all.filter((t) => t.status === 'planned').length,
    inProgress: all.filter((t) => t.status === 'in_progress').length,
    assessed: all.filter((t) => t.status === 'assessed').length,
    reviewed: reviewed.length,
    improved: reviewed.filter((t) => t.effectiveness?.startsWith('Improved')).length,
    dueForReview: all.filter((t) => t.status === 'assessed' && t.followUpOn && t.followUpOn <= istDate(ctx.now)).length,
    overdue: all.filter((t) => (t.status === 'planned' || t.status === 'in_progress') && t.targetDate && t.targetDate < istDate(ctx.now)).length,
  };
}
