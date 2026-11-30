/**
 * Revenue command centre (R6): grouped financials with explicit definitions, the three-year
 * history engine, the daily recovery action queue and target capacity planning.
 * Amounts come only from the registry, invoices and the payments ledger. Nothing is estimated
 * or back-filled; empty periods stay empty.
 */
import type { Role } from '../src/core/domain';
import { assertCan, can, MATRIX } from '../src/core/permissions';
import { DESIGN_STAGES_OPEN, DONE_STAGES, potentialQuadrant, recoveryCandidate } from '../src/core/revenue';
import { assessReply } from '../src/core/sla';
import { addDays, weekdayOf } from '../src/core/reversePlan';
import { audit, badRequest, HttpError, notFound, type Ctx } from './http';
import { recommendSlots, SESSION_HOURS } from './appointments';
import { targetPlan } from './revenue';

const istDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

export const DEFINITIONS = {
  booked: 'Business booked: the agreed tattoo value of every non-cancelled design in the period.',
  invoiced: 'Invoiced: the sum of invoices issued for those designs (invoice records only).',
  received: 'Payments received: advances and balances minus refunds, from the payments ledger only.',
  outstanding: 'Balance outstanding: booked minus received, never below zero; cancelled designs count zero.',
  realised: 'Revenue realised: money received on designs whose tattoo has been done.',
  blocked: 'Blocked in pending designs: outstanding on designs still in the design stages (not yet approved).',
  atRisk: 'At risk: outstanding on active designs with an overdue deadline, a breached reply SLA, or an open complaint/refund escalation.',
  confirmedAppointments: 'Confirmed appointment value: expected value of confirmed appointments from today on.',
  recoverable: 'Recoverable: outstanding × a stage-based likelihood (−10 points per 30 idle days). A transparent rule, not a prediction.',
  targetAchievement: 'Target achievement: received this month ÷ M1 target to date.',
} as const;

function financeScope(ctx: Ctx, params: unknown[], alias = 'd') {
  const scope = MATRIX[ctx.user.role].view_financials ?? 'none';
  if (scope === 'all' || ctx.user.studioCodes.includes('*')) return 'true';
  if (scope === 'cluster') return `${alias}.studio_code in (select code from studios where cluster_id = any($${params.push(ctx.user.clusterIds)}))`;
  if (scope === 'studio') return `${alias}.studio_code = any($${params.push(ctx.user.studioCodes)})`;
  return 'false';
}

type Row = {
  id: string; studio_code: string; cluster_id: string | null; stage: string; tattoo_value: string; received: string; refunded: string; invoiced: string; first_payment: string | null;
  created_at: string; stage_since: string; design_deadline: string | null; last_client_message_at: string | null; last_artist_message_at: string | null;
  waiting_on: string; open_risk: boolean; active_appt: boolean; completed_appt: boolean; crm_stage: string | null; data_source: string; client_name: string | null; artist_id: string | null;
};

async function rows(ctx: Ctx, q: { studio?: string; cluster?: string; from?: string; to?: string } = {}) {
  assertCan(ctx.user, 'view_financials');
  const params: unknown[] = [];
  const where = [financeScope(ctx, params), 'd.archived_at is null'];
  if (q.studio) where.push(`d.studio_code = $${params.push(q.studio)}`);
  if (q.cluster) where.push(`s.cluster_id = $${params.push(q.cluster)}`);
  if (q.from) where.push(`d.created_at >= $${params.push(q.from)}::date`);
  if (q.to) where.push(`d.created_at < ($${params.push(q.to)}::date + 1)`);
  return ctx.db.query<Row>(
    `select d.id, d.studio_code, s.cluster_id, d.stage::text, d.tattoo_value::text, d.created_at, d.stage_since, d.design_deadline, d.last_client_message_at, d.last_artist_message_at,
            d.waiting_on::text, d.data_source::text, d.client_name, d.artist_id,
            coalesce((select sum(case when p.kind = 'refund' then -p.amount else p.amount end) from payments p where p.design_id = d.id), 0)::text as received,
            coalesce((select sum(p.amount) from payments p where p.design_id = d.id and p.kind = 'refund'), 0)::text as refunded,
            coalesce((select sum(i.amount) from invoices i where i.design_id = d.id), 0)::text as invoiced,
            (select min(p.received_at) from payments p where p.design_id = d.id and p.kind <> 'refund') as first_payment,
            exists (select 1 from escalations e where e.design_id = d.id and e.status <> 'resolved' and e.issue in ('customer_dissatisfaction','cancellation_refund_risk','high_value_risk')) as open_risk,
            exists (select 1 from appointments a where a.design_id = d.id and a.state in ('reserved','pending_confirmation','confirmed')) as active_appt,
            exists (select 1 from appointments a where a.design_id = d.id and a.state = 'completed') as completed_appt,
            (select c.stage from crm_refs c where c.design_id = d.id) as crm_stage
       from designs d join studios s on s.code = d.studio_code where ${where.join(' and ')}`,
    params,
  );
}

function money(r: Row, now: number) {
  const cancelled = r.stage === 'cancelled';
  const booked = cancelled ? 0 : Number(r.tattoo_value);
  const received = Number(r.received);
  const outstanding = cancelled ? 0 : Math.max(0, booked - received);
  const iso = (v: string | null) => (v ? new Date(v).toISOString() : undefined);
  const sla = assessReply(iso(r.last_client_message_at), iso(r.last_artist_message_at), now);
  const overdue = !!r.design_deadline && Date.parse(r.design_deadline) < now && DESIGN_STAGES_OPEN.includes(r.stage);
  const risk = overdue || sla.status === 'breached' || r.open_risk;
  const cand = recoveryCandidate(
    { id: r.id, studioCode: r.studio_code, stage: r.stage, booked: Number(r.tattoo_value), received, riskSignal: risk, lastActivity: new Date(r.stage_since).toISOString(), approvedNoAppointment: r.stage === 'approved' && !r.active_appt, clientName: r.client_name, overdue, waitingOn: r.waiting_on },
    now,
  );
  return {
    booked, invoiced: Number(r.invoiced), received, outstanding,
    realised: DONE_STAGES.includes(r.stage) ? received : 0,
    blocked: DESIGN_STAGES_OPEN.includes(r.stage) ? outstanding : 0,
    atRisk: !cancelled && !DONE_STAGES.includes(r.stage) && risk ? outstanding : 0,
    recoverable: cand?.expectedRecoverable ?? 0,
  };
}
type Money = ReturnType<typeof money>;
const zero = (): Money => ({ booked: 0, invoiced: 0, received: 0, outstanding: 0, realised: 0, blocked: 0, atRisk: 0, recoverable: 0 });
const add = (a: Money, b: Money) => {
  for (const k of Object.keys(a) as (keyof Money)[]) a[k] += b[k];
  return a;
};
const round = (m: Money) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, Math.round(v)])) as Money;

/** Studio-, cluster-, month- or year-wise revenue with every definition stated. */
export async function commandCentre(ctx: Ctx, q: { group?: string; studio?: string; cluster?: string; from?: string; to?: string }) {
  const group = (['studio', 'cluster', 'month', 'year'] as const).find((g) => g === q.group) ?? 'studio';
  if (q.from && !/^\d{4}-\d{2}-\d{2}$/.test(q.from)) throw badRequest('from must be YYYY-MM-DD.');
  if (q.to && !/^\d{4}-\d{2}-\d{2}$/.test(q.to)) throw badRequest('to must be YYYY-MM-DD.');
  const rs = await rows(ctx, q);
  const now = ctx.now.getTime();
  const keyOf = (r: Row) => (group === 'studio' ? r.studio_code : group === 'cluster' ? (r.cluster_id ?? '—') : group === 'month' ? istDate(new Date(r.created_at)).slice(0, 7) : istDate(new Date(r.created_at)).slice(0, 4));
  const groups = new Map<string, Money & { designs: number }>();
  const all = zero();
  for (const r of rs) {
    const m = money(r, now);
    const g = groups.get(keyOf(r)) ?? { ...zero(), designs: 0 };
    add(g, m);
    g.designs++;
    groups.set(keyOf(r), g);
    add(all, m);
  }
  // Confirmed appointments ahead, and this month's M1 achievement, per studio/cluster.
  const params: unknown[] = [ctx.now.toISOString()];
  const appts = await ctx.db.query<{ studio_code: string; cluster_id: string | null; v: string }>(
    `select a.studio_code, s.cluster_id, sum(a.expected_revenue)::text v from appointments a join studios s on s.code = a.studio_code join designs d on d.id = a.design_id
      where a.state = 'confirmed' and a.starts_at >= $1 and ${financeScope(ctx, params)} group by 1, 2`,
    params,
  );
  const month = istDate(ctx.now).slice(0, 7);
  const tparams: unknown[] = [month, istDate(ctx.now)];
  const target = await ctx.db.query<{ studio_code: string; cluster_id: string | null; target: string; received: string }>(
    `select t.studio_code, s.cluster_id, sum(t.target)::text target,
            coalesce((select sum(case when p.kind = 'refund' then -p.amount else p.amount end) from payments p where p.studio_code = t.studio_code and to_char(p.received_at at time zone 'Asia/Kolkata','YYYY-MM') = $1), 0)::text received
       from revenue_targets t join studios s on s.code = t.studio_code join (select code as studio_code from studios) d on d.studio_code = t.studio_code
      where t.scenario = 'M1' and to_char(t.day,'YYYY-MM') = $1 and t.day <= $2::date and ${financeScope(ctx, tparams)} group by 1, 2`,
    tparams,
  );
  const sumBy = <T extends { studio_code: string; cluster_id: string | null }>(xs: T[], key: string, f: (x: T) => number) =>
    xs.filter((x) => (group === 'studio' ? x.studio_code === key : group === 'cluster' ? x.cluster_id === key : true)).reduce((s, x) => s + f(x), 0);
  const list = [...groups.entries()]
    .sort((a, b) => (group === 'month' || group === 'year' ? a[0].localeCompare(b[0]) : b[1].booked - a[1].booked))
    .map(([key, m]) => {
      const perPlace = group === 'studio' || group === 'cluster';
      const t = perPlace ? sumBy(target, key, (x) => Number(x.target)) : 0;
      const recv = perPlace ? sumBy(target, key, (x) => Number(x.received)) : 0;
      return {
        key, designs: m.designs, ...round(m),
        confirmedAppointments: perPlace ? Math.round(sumBy(appts, key, (x) => Number(x.v))) : null,
        targetToDate: perPlace && t ? Math.round(t) : null,
        targetAchievementPct: perPlace && t ? Math.round((recv / t) * 100) : null,
      };
    });
  const totalTarget = target.reduce((s, x) => s + Number(x.target), 0);
  return {
    group,
    period: { from: q.from ?? null, to: q.to ?? null, basis: 'Designs by booking date (request created).' },
    definitions: DEFINITIONS,
    dataSources: [...new Set(rs.map((r) => r.data_source))],
    totals: {
      designs: rs.length, ...round(all),
      confirmedAppointments: Math.round(appts.reduce((s, x) => s + Number(x.v), 0)),
      targetToDate: totalTarget ? Math.round(totalTarget) : null,
      targetAchievementPct: totalTarget ? Math.round((target.reduce((s, x) => s + Number(x.received), 0) / totalTarget) * 100) : null,
    },
    groups: list,
  };
}

/**
 * Three-year history engine: by year of consultation (design created) or year of booking
 * (first payment), with current stage, invoicing, payments, service commencement, closed won,
 * cancellations and refunds, and revenue still unrealised in eligible design-stage work.
 */
export async function historyEngine(ctx: Ctx, q: { basis?: string; studio?: string }) {
  const basis = q.basis === 'booking' ? 'booking' : 'consultation';
  const rs = await rows(ctx, { studio: q.studio });
  const yearOf = (r: Row) => (basis === 'booking' ? (r.first_payment ? istDate(new Date(r.first_payment)).slice(0, 4) : null) : istDate(new Date(r.created_at)).slice(0, 4));
  const thisYear = Number(istDate(ctx.now).slice(0, 4));
  const years = [thisYear - 2, thisYear - 1, thisYear].map(String);
  const now = ctx.now.getTime();
  return {
    basis,
    note: 'Counts only records that exist. A year with no records shows zero designs; nothing is estimated or copied from other years.',
    dataSources: [...new Set(rs.map((r) => r.data_source))],
    definitions: { ...DEFINITIONS, unrealisedEligible: 'Unrealised in eligible design-stage opportunities: outstanding on designs that are still in design stages or approved without a completed tattoo.' },
    withoutBookingYear: basis === 'booking' ? rs.filter((r) => !r.first_payment).length : 0,
    years: years.map((y) => {
      const xs = rs.filter((r) => yearOf(r) === y);
      const m = xs.reduce((a, r) => add(a, money(r, now)), zero());
      const byStage = Object.entries(xs.reduce<Record<string, number>>((acc, r) => ((acc[r.stage] = (acc[r.stage] ?? 0) + 1), acc), {})).sort((a, b) => b[1] - a[1]);
      const byCrm = Object.entries(xs.reduce<Record<string, number>>((acc, r) => ((acc[r.crm_stage ?? 'not synced'] = (acc[r.crm_stage ?? 'not synced'] ?? 0) + 1), acc), {}));
      const eligible = xs.filter((r) => DESIGN_STAGES_OPEN.includes(r.stage) || (r.stage === 'approved' && !r.completed_appt) || r.stage === 'appointment_confirmed');
      return {
        year: y,
        designs: xs.length,
        ...round(m),
        serviceCommenced: xs.filter((r) => r.completed_appt || DONE_STAGES.includes(r.stage)).length,
        closedWon: xs.filter((r) => DONE_STAGES.includes(r.stage)).length,
        cancelled: xs.filter((r) => r.stage === 'cancelled').length,
        refunded: Math.round(xs.reduce((s, r) => s + Number(r.refunded), 0)),
        unrealisedEligible: Math.round(eligible.reduce((s, r) => s + money(r, now).outstanding, 0)),
        unrealisedEligibleDesigns: eligible.filter((r) => money(r, now).outstanding > 0).length,
        byDesignStage: byStage.map(([stage, n]) => ({ stage, designs: n })),
        byPotentialStage: byCrm.map(([stage, n]) => ({ stage, designs: n })),
      };
    }),
  };
}

// ── Daily recovery action queue ─────────────────────────────────────────────

/**
 * Today's prioritised recovery work: open actions (overdue first) and the best opportunities
 * nobody owns yet. Every item carries recoverable amount, priority, reason, recommended action,
 * responsible person, deadline, client and design status, and a suggested appointment where the
 * design is ready to book.
 */
export async function recoveryQueue(ctx: Ctx, q: { studio?: string; limit?: number }) {
  const rs = await rows(ctx, { studio: q.studio });
  const now = ctx.now.getTime();
  const byId = new Map(rs.map((r) => [r.id, r]));
  const open = await ctx.db.query<{ id: number; design_id: string; action: string | null; due: string | null; owner_user: string | null; owner_name: string | null; reason: string | null; expected_value: string | null; suggested_slot: unknown; created_at: string }>(
    `select r.id, r.design_id, r.action, to_char(r.due,'YYYY-MM-DD') due, r.owner_user, u.name owner_name, r.reason, r.expected_value::text, r.suggested_slot, r.created_at
       from recovery_actions r left join users u on u.id = r.owner_user where r.status = 'open'`,
  );
  const today = istDate(ctx.now);
  const clientStatus = (r: Row) => {
    const iso = (v: string | null) => (v ? new Date(v).toISOString() : undefined);
    const sla = assessReply(iso(r.last_client_message_at), iso(r.last_artist_message_at), now);
    if (r.open_risk) return 'Unhappy (open complaint or refund risk)';
    if (sla.status === 'breached') return 'Waiting on us (reply overdue)';
    if (r.waiting_on === 'client') return 'We are waiting on the client';
    return r.last_client_message_at ? `Last message ${istDate(new Date(r.last_client_message_at))}` : 'No messages recorded';
  };
  const item = async (r: Row, a?: (typeof open)[number]) => {
    const m = money(r, now);
    const cand = recoveryCandidate(
      { id: r.id, studioCode: r.studio_code, stage: r.stage, booked: Number(r.tattoo_value), received: Number(r.received), riskSignal: m.atRisk > 0, lastActivity: new Date(r.stage_since).toISOString(), approvedNoAppointment: r.stage === 'approved' && !r.active_appt, clientName: r.client_name, overdue: false, waitingOn: r.waiting_on },
      now,
    );
    return {
      designId: r.id, studioCode: r.studio_code, clientName: r.client_name, actionId: a?.id ?? null,
      recoverable: cand?.expectedRecoverable ?? 0, outstanding: m.outstanding, priority: cand?.priority ?? 0, probability: cand?.probability ?? null,
      reason: a?.reason ?? cand?.reason ?? null, recommendedAction: a?.action ?? cand?.action ?? null,
      responsible: a ? { userId: a.owner_user, name: a.owner_name } : null,
      deadline: a?.due ?? null, overdue: !!a?.due && a.due < today,
      clientStatus: clientStatus(r), designStatus: r.stage, suggestedAppointment: (a?.suggested_slot as object | null) ?? null,
      ...potentialQuadrant(Number(r.tattoo_value), cand?.probability ?? 0),
    };
  };
  const owned = [];
  for (const a of open) {
    const r = byId.get(a.design_id);
    if (r) owned.push(await item(r, a));
  }
  owned.sort((x, y) => Number(y.overdue) - Number(x.overdue) || (x.deadline ?? '9').localeCompare(y.deadline ?? '9') || y.priority - x.priority);
  const ownedIds = new Set(owned.map((o) => o.designId));
  const unowned = [];
  for (const r of rs.filter((r) => !ownedIds.has(r.id))) {
    const it = await item(r);
    if (it.recoverable > 0) unowned.push(it);
  }
  unowned.sort((a, b) => b.priority - a.priority);
  const top = unowned.slice(0, Math.min(q.limit ?? 15, 50));
  // Suggested appointment for approved designs without a booking (only for callers who can book).
  for (const t of top.filter((x) => x.designStatus === 'approved').slice(0, 5)) {
    try {
      const s = await recommendSlots(ctx, t.designId, { days: 21 });
      const best = s.recommended[0];
      if (best) t.suggestedAppointment = { artistId: best.artistId, artistName: best.artistName, date: best.date, start: best.start, end: best.end, why: best.reasons };
    } catch {
      /* caller cannot book in this studio: no suggestion */
    }
  }
  return {
    date: today,
    dataSources: [...new Set(rs.map((r) => r.data_source))],
    method: DEFINITIONS.recoverable,
    summary: { openActions: owned.length, overdue: owned.filter((o) => o.overdue).length, recoverableInQueue: owned.reduce((s, o) => s + o.recoverable, 0), unownedRecoverable: unowned.reduce((s, o) => s + o.recoverable, 0) },
    actions: owned,
    unowned: top,
  };
}

const RECOVERY_OWNERS: Role[] = ['system_admin', 'director', 'director_revenue', 'design_ops_manager', 'cluster_manager', 'studio_manager', 'team_leader', 'ces'];

/** Give an open recovery action a responsible person, a deadline and (optionally) the slot offered. */
export async function assignRecovery(ctx: Ctx, id: number, input: { ownerUser?: string; due?: string; suggestedSlot?: { artistId: string; date: string; start: string; end: string } }) {
  const r = (await ctx.db.query<{ studio_code: string; design_id: string }>(`select studio_code, design_id from recovery_actions where id = $1 and status = 'open'`, [id]))[0];
  if (!r) throw notFound();
  assertCan(ctx.user, 'assign', { studioCode: r.studio_code });
  if (input.ownerUser) {
    const u = (await ctx.db.query<{ role: Role; studio_codes: string[] }>(`select role, studio_codes from users where id = $1 and active`, [input.ownerUser]))[0];
    if (!u || !RECOVERY_OWNERS.includes(u.role) || !(u.studio_codes.includes('*') || u.studio_codes.includes(r.studio_code))) throw badRequest('Choose an active person who works in this studio.');
  }
  if (input.due && (!/^\d{4}-\d{2}-\d{2}$/.test(input.due) || input.due < istDate(ctx.now))) throw badRequest('The deadline must be today or later (YYYY-MM-DD).');
  await ctx.db.query(
    `update recovery_actions set owner_user = coalesce($2, owner_user), due = coalesce($3::date, due), suggested_slot = coalesce($4::jsonb, suggested_slot), updated_at = now() where id = $1`,
    [id, input.ownerUser ?? null, input.due ?? null, input.suggestedSlot ? JSON.stringify(input.suggestedSlot) : null],
  );
  await audit(ctx, 'recovery.assign', r.design_id, 'ok', { owner: !!input.ownerUser, due: input.due ?? null });
  return { ok: true };
}

// ── Target planning with capacity ───────────────────────────────────────────

/**
 * M1–M5 plan plus what it takes to close the gap: remaining confirmed value, remaining station
 * capacity, and how many more appointments of a typical size would be needed (never more than
 * the capacity that is actually free, so artists are not overloaded to hit a number).
 */
export async function targetCapacity(ctx: Ctx, q: { studio?: string; month?: string; scenario?: string }) {
  const plan = await targetPlan(ctx, q);
  const scenario = (q.scenario ?? 'M1').toUpperCase();
  const sc = plan.scenarios.find((s) => s.scenario === scenario);
  const today = istDate(ctx.now);
  const monthEnd = addDays(`${plan.month}-01`, 40).slice(0, 7) + '-01';
  const codes = plan.studios;
  const confirmedAhead = Number((await ctx.db.query<{ v: string | null }>(`select sum(expected_revenue)::text v from appointments where studio_code = any($1) and state = 'confirmed' and starts_at > $2 and starts_at < $3::date`, [codes, ctx.now.toISOString(), monthEnd]))[0]?.v ?? 0);
  const avgTicket = Number((await ctx.db.query<{ v: string | null }>(`select avg(expected_revenue)::text v from appointments where studio_code = any($1) and state in ('confirmed','completed') and expected_revenue > 0`, [codes]))[0]?.v ?? 0)
    || Number((await ctx.db.query<{ v: string | null }>(`select avg(tattoo_value)::text v from designs where studio_code = any($1) and tattoo_value > 0`, [codes]))[0]?.v ?? 0);
  // Capacity: working artist-hours left this month (shift minus week-offs, leave, bookings), capped at stations x studio hours.
  const artists = await ctx.db.query<{ id: string; studio_code: string; weekly_off: string[]; shift_start: string | null; shift_end: string | null }>(`select id, studio_code, weekly_off, shift_start::text, shift_end::text from artists where active and studio_code = any($1)`, [codes]);
  const leave = await ctx.db.query<{ artist_id: string; from_day: string; to_day: string }>(`select artist_id, to_char(from_day,'YYYY-MM-DD') from_day, to_char(to_day,'YYYY-MM-DD') to_day from leave where to_day >= $1`, [today]);
  const bookedH = Number((await ctx.db.query<{ h: string | null }>(`select sum(extract(epoch from (ends_at - starts_at)) / 3600)::text h from appointments where studio_code = any($1) and state in ('reserved','pending_confirmation','confirmed') and starts_at > $2 and starts_at < $3::date`, [codes, ctx.now.toISOString(), monthEnd]))[0]?.h ?? 0);
  const stations = Number((await ctx.db.query<{ n: number }>(`select count(*)::int n from stations where studio_code = any($1) and active`, [codes]))[0]?.n ?? 0);
  let artistHours = 0;
  let stationHours = 0;
  for (let d = addDays(today, 1); d < monthEnd; d = addDays(d, 1)) {
    stationHours += stations * 11.5;
    for (const a of artists) {
      if (a.weekly_off.includes(weekdayOf(d)) || leave.some((l) => l.artist_id === a.id && d >= l.from_day && d <= l.to_day)) continue;
      const s = a.shift_start ? Number(a.shift_start.slice(0, 2)) + Number(a.shift_start.slice(3, 5)) / 60 : 10;
      const e = a.shift_end ? Number(a.shift_end.slice(0, 2)) + Number(a.shift_end.slice(3, 5)) / 60 : 21.5;
      artistHours += (e - s) * 0.5; // at most half of an artist's day goes to tattooing; the rest is design work, consults and rest
    }
  }
  const freeHours = Math.max(0, Math.round((stations ? Math.min(artistHours, stationHours) : artistHours) - bookedH));
  const typicalSession = SESSION_HOURS.medium;
  const capacitySessions = Math.floor(freeHours / typicalSession);
  const gap = sc ? Math.max(0, sc.remaining - confirmedAhead) : 0;
  const needed = avgTicket > 0 ? Math.ceil(gap / avgTicket) : null;
  const recommended = needed === null ? null : Math.min(needed, capacitySessions);
  return {
    ...plan,
    scenario,
    confirmedAhead: Math.round(confirmedAhead),
    remainingCapacityHours: freeHours,
    capacitySessions,
    targetGap: Math.round(gap),
    averageTicket: Math.round(avgTicket),
    recommendedAdditionalAppointments: recommended,
    capacityLimited: needed !== null && needed > capacitySessions,
    explanation: needed === null
      ? 'No appointment history yet to size a typical ticket.'
      : `Gap after confirmed bookings ₹${Math.round(gap).toLocaleString('en-IN')} ÷ typical ticket ₹${Math.round(avgTicket).toLocaleString('en-IN')} ≈ ${needed} appointment(s); free capacity allows ${capacitySessions} of ${typicalSession} h.${needed > capacitySessions ? ' The target cannot be met without overloading artists: raise ticket value, recover outstanding balances, or accept the gap.' : ''}`,
  };
}

export const canSeeMoney = (ctx: Ctx) => can(ctx.user, 'view_financials');
export { HttpError };
