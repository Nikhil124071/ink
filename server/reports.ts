/**
 * Management reports (R6): daily, weekly and monthly, on demand or scheduled.
 *
 * - Scope: the caller's studios only (cluster managers their cluster, leadership everything).
 * - Money sections appear only for roles allowed to see financials.
 * - Every generated report is stored in report_runs with its data sources.
 * - Scheduled delivery goes only to recipients the owner has approved (report_recipients);
 *   until then runs are stored as 'not_approved' and nobody is messaged.
 * - Exports (CSV) need the 'export' permission and are audited.
 */
import type { Role, User } from '../src/core/domain';
import { can, MATRIX } from '../src/core/permissions';
import { addDays } from '../src/core/reversePlan';
import { actionStats, listActions } from './actions';
import { capacityMatrix, trainingSummary, workforceForecast } from './artists';
import type { Db } from './db';
import { audit, badRequest, HttpError, type Ctx } from './http';
import { qualitySummary } from './ops';
import { commandCentre } from './revenueCentre';
import { targetPlan } from './revenue';

export type ReportKind = 'daily' | 'weekly' | 'monthly';
type Table = { title: string; columns: string[]; rows: (string | number | null)[][]; note?: string };
type Section = { key: string; title: string; summary: string; table?: Table; restricted?: boolean };

const istDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const MANAGERS: Role[] = ['system_admin', 'director', 'director_artistry', 'director_revenue', 'design_ops_manager', 'design_head', 'artist_manager', 'cluster_manager', 'studio_manager', 'team_leader'];

function scopeSql(ctx: Ctx, params: unknown[], alias = 's') {
  const scope = MATRIX[ctx.user.role].view ?? 'none';
  if (scope === 'all' || ctx.user.studioCodes.includes('*')) return 'true';
  if (scope === 'cluster') return `${alias}.cluster_id = any($${params.push(ctx.user.clusterIds)})`;
  if (scope === 'studio') return `${alias}.code = any($${params.push(ctx.user.studioCodes)})`;
  return 'false';
}

export function periodOf(kind: ReportKind, now: Date) {
  const today = istDate(now);
  if (kind === 'daily') return { start: today, end: today };
  if (kind === 'weekly') return { start: addDays(today, -6), end: today };
  const m = today.slice(0, 7);
  return { start: `${m}-01`, end: today };
}

const tryOr = async <T,>(f: () => Promise<T>): Promise<T | null> => {
  try {
    return await f();
  } catch {
    return null; // a section the caller may not see is left out, never faked
  }
};

export async function buildReport(ctx: Ctx, kind: ReportKind, q: { studio?: string } = {}) {
  if (!MANAGERS.includes(ctx.user.role)) throw new HttpError(403, 'Reports are for managers and leadership.');
  if (!['daily', 'weekly', 'monthly'].includes(kind)) throw badRequest('Report kind is daily, weekly or monthly.');
  const p = periodOf(kind, ctx.now);
  const from = new Date(`${p.start}T00:00:00+05:30`).toISOString();
  const to = new Date(`${addDays(p.end, 1)}T00:00:00+05:30`).toISOString();
  const money = can(ctx.user, 'view_financials');
  const params: unknown[] = [];
  const studioWhere = [scopeSql(ctx, params)];
  if (q.studio) studioWhere.push(`s.code = $${params.push(q.studio)}`);
  const studios = (await ctx.db.query<{ code: string; data_source: string }>(`select s.code, s.data_source::text from studios s where s.active and ${studioWhere.join(' and ')} order by s.code`, params));
  const codes = studios.map((s) => s.code);
  const sections: Section[] = [];
  const add = (s: Section) => sections.push(s);

  if (kind === 'daily') {
    const overdue = await ctx.db.query<{ id: string; studio_code: string; stage: string; design_deadline: string; artist: string | null }>(
      `select d.id, d.studio_code, d.stage::text, d.design_deadline, a.name artist from designs d left join artists a on a.id = d.artist_id
        where d.studio_code = any($1) and d.archived_at is null and d.design_deadline < now() and d.approved_at is null and d.stage not in ('cancelled','closed') order by d.design_deadline limit 500`,
      [codes],
    );
    add({ key: 'overdue', title: 'Overdue designs', summary: `${overdue.length} design(s) past their deadline and not yet approved.`, table: { title: 'Oldest first', columns: ['Design', 'Studio', 'Stage', 'Deadline', 'Artist'], rows: overdue.slice(0, 25).map((d) => [d.id, d.studio_code, d.stage.replace(/_/g, ' '), istDate(new Date(d.design_deadline)), d.artist]) } });
    const breaches = await ctx.db.query<{ n: number }>(`select count(*)::int n from escalations e where e.studio_code = any($1) and e.issue = 'delayed_artist_response' and e.status <> 'resolved'`, [codes]);
    add({ key: 'sla', title: 'Reply SLA breaches (open)', summary: `${breaches[0].n} client conversation(s) waiting beyond 2 working hours with an open escalation.` });
    const cap = await tryOr(() => capacityMatrix(ctx, { studio: q.studio, days: 1 }));
    if (cap)
      add({ key: 'artists', title: 'Artists available', summary: `${cap.artists.filter((a) => a.now === 'available').length} of ${cap.artists.length} artists free right now.`, table: { title: 'By studio', columns: ['Studio', 'Free', 'Tattooing', 'Away', 'Consult slots'], rows: cap.studios.map((s) => [s.studioCode, s.counts.available ?? 0, s.counts.tattooing ?? 0, (s.counts.on_leave ?? 0) + (s.counts.week_off ?? 0), s.consultation.capacity]) } });
    const appts = await ctx.db.query<{ id: string; studio_code: string; starts_at: string; artist: string; state: string; v: string }>(
      `select a.id, a.studio_code, a.starts_at, ar.name artist, a.state::text, a.expected_revenue::text v from appointments a join artists ar on ar.id = a.artist_id
        where a.studio_code = any($1) and a.starts_at >= $2 and a.starts_at < $3 and a.state in ('reserved','pending_confirmation','confirmed','completed') order by a.starts_at`,
      [codes, from, to],
    );
    add({ key: 'appointments', title: "Today's tattoo appointments", summary: `${appts.length} appointment(s); ${appts.filter((a) => a.state === 'confirmed' || a.state === 'completed').length} confirmed.`, table: { title: 'Schedule', columns: ['Time', 'Studio', 'Artist', 'State', ...(money ? ['Value'] : [])], rows: appts.map((a) => [new Date(a.starts_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }), a.studio_code, a.artist, a.state, ...(money ? [inr(Number(a.v))] : [])]) } });
    if (money) {
      const plan = await tryOr(() => targetPlan(ctx, { studio: q.studio }));
      const m1 = plan?.scenarios.find((s) => s.scenario === 'M1');
      add({ key: 'target', title: 'Revenue target vs achievement', summary: m1 ? `Month to date ${inr(plan!.actual)} vs M1 ${inr(m1.targetToDate)} (${m1.gapToDate > 0 ? `${inr(m1.gapToDate)} behind` : 'on track'}). Forecast ${inr(plan!.forecast)}.` : 'No targets imported for this month.' });
    } else add({ key: 'target', title: 'Revenue target vs achievement', summary: 'Not shown: your role does not include financial figures.', restricted: true });
    const risky = await listActions(ctx, { category: 'high_value_risk', studio: q.studio, limit: 50 });
    add({ key: 'risk', title: 'High-risk clients', summary: `${risky.length} high-value client(s) with a risk signal.`, table: { title: 'Act today', columns: ['Action', 'Studio', 'Design', 'Why'], rows: risky.slice(0, 15).map((a) => [a.id, a.studioCode, a.designId, a.evidence.join('; ')]) } });
    const top = (await listActions(ctx, { studio: q.studio, limit: 300 })).filter((a) => a.severity === 'critical' || a.severity === 'high');
    add({ key: 'interventions', title: 'Priority interventions', summary: `${top.length} urgent action(s) open.`, table: { title: 'Top 15', columns: ['Action', 'Kind', 'Studio', 'Next step', 'Owner role'], rows: top.slice(0, 15).map((a) => [a.id, a.categoryLabel, a.studioCode, a.nextAction, a.ownerRole.replace(/_/g, ' ')]) } });
  }

  if (kind === 'weekly') {
    const perf = await ctx.db.query<{ studio_code: string; created: number; approved: number; on_time: number; avg_days: string | null }>(
      `select d.studio_code, count(*) filter (where d.created_at >= $2 and d.created_at < $3)::int created,
              count(*) filter (where d.approved_at >= $2 and d.approved_at < $3)::int approved,
              count(*) filter (where d.approved_at >= $2 and d.approved_at < $3 and (d.design_deadline is null or d.approved_at <= d.design_deadline))::int on_time,
              avg(extract(epoch from (d.approved_at - d.created_at)) / 86400) filter (where d.approved_at >= $2 and d.approved_at < $3)::text avg_days
         from designs d where d.studio_code = any($1) group by 1 order by 1`,
      [codes, from, to],
    );
    add({ key: 'design', title: 'Studio design performance', summary: `${perf.reduce((s, r) => s + r.approved, 0)} design(s) approved this week.`, table: { title: 'This week', columns: ['Studio', 'New', 'Approved', 'On time %', 'Avg days to approval'], rows: perf.map((r) => [r.studio_code, r.created, r.approved, r.approved ? Math.round((r.on_time / r.approved) * 100) : null, r.avg_days === null ? null : Math.round(Number(r.avg_days) * 10) / 10]) } });
    const cards = await ctx.db.query<{ id: string; name: string; studio_code: string; approved: number; on_time: number; first: number }>(
      `select a.id, a.name, a.studio_code, count(d.*)::int approved, count(d.*) filter (where d.design_deadline is null or d.approved_at <= d.design_deadline)::int on_time, count(d.*) filter (where d.approved_version = 1)::int first
         from artists a join designs d on d.artist_id = a.id and d.approved_at >= $2 and d.approved_at < $3 where a.studio_code = any($1) group by 1, 2, 3 order by approved desc limit 40`,
      [codes, from, to],
    );
    add({ key: 'scorecards', title: 'Artist scorecards (this week)', summary: `${cards.length} artist(s) delivered approved designs. Small weekly numbers are signals, not verdicts; see each profile for the normalised scorecard.`, table: { title: 'Approved this week', columns: ['Artist', 'Studio', 'Approved', 'On time %', 'First-draft %'], rows: cards.map((c) => [c.name, c.studio_code, c.approved, Math.round((c.on_time / c.approved) * 100), Math.round((c.first / c.approved) * 100)]) } });
    if (money) {
      const rec = (await ctx.db.query<{ opened: number; closed: number; recovered: string | null }>(
        `select count(*) filter (where created_at >= $2)::int opened, count(*) filter (where closed_at >= $2)::int closed, sum(recovered) filter (where closed_at >= $2)::text recovered from recovery_actions where studio_code = any($1)`,
        [codes, from],
      ))[0];
      add({ key: 'recovery', title: 'Revenue recovery', summary: `${rec.opened} recovery action(s) opened, ${rec.closed} closed, ${inr(Number(rec.recovered ?? 0))} recovered this week.` });
    } else add({ key: 'recovery', title: 'Revenue recovery', summary: 'Not shown: your role does not include financial figures.', restricted: true });
    const stars = (await ctx.db.query<{ avg: string | null; n: number }>(`select avg(f.score)::text avg, count(*)::int n from feedback f join designs d on d.id = f.design_id where f.kind = 'stars' and f.at >= $2 and d.studio_code = any($1)`, [codes, from]))[0];
    const q2 = await tryOr(() => qualitySummary(ctx));
    add({ key: 'satisfaction', title: 'Client satisfaction', summary: `${stars.n} rating(s) this week${stars.avg ? `, average ${Math.round(Number(stars.avg) * 10) / 10}/5` : ''}.${q2 && (q2 as { nps?: number | null }).nps != null ? ` NPS ${(q2 as { nps: number }).nps}.` : ''}` });
    const esc = await ctx.db.query<{ issue: string; this_week: number; last_week: number }>(
      `select issue, count(*) filter (where created_at >= $2)::int this_week, count(*) filter (where created_at >= $2::timestamptz - interval '7 days' and created_at < $2)::int last_week
         from escalations where studio_code = any($1) and created_at >= $2::timestamptz - interval '7 days' group by 1 order by 2 desc`,
      [codes, from],
    );
    add({ key: 'escalations', title: 'Escalation trends', summary: `${esc.reduce((s, e) => s + e.this_week, 0)} escalation(s) this week vs ${esc.reduce((s, e) => s + e.last_week, 0)} last week.`, table: { title: 'By issue', columns: ['Issue', 'This week', 'Last week'], rows: esc.map((e) => [e.issue.replace(/_/g, ' '), e.this_week, e.last_week]) } });
    const cap = await tryOr(() => capacityMatrix(ctx, { studio: q.studio, days: 7 }));
    if (cap) {
      const util = cap.studios.map((s) => {
        const mine = cap.artists.filter((a) => a.studioCode === s.studioCode);
        const shift = mine.reduce((h, a) => h + a.forecast.reduce((x, d) => x + (d as { shiftHours?: number }).shiftHours!, 0), 0);
        const tattoo = mine.reduce((h, a) => h + a.forecast.reduce((x, d) => x + d.tattooHours, 0), 0);
        return [s.studioCode, Math.round(shift), Math.round(tattoo), shift ? Math.round((tattoo / shift) * 100) : null] as (string | number | null)[];
      });
      add({ key: 'capacity', title: 'Capacity utilisation (next 7 days)', summary: 'Booked tattoo hours as a share of scheduled artist hours.', table: { title: 'By studio', columns: ['Studio', 'Scheduled h', 'Tattoo h', 'Utilisation %'], rows: util } });
    }
    const tr = await tryOr(() => trainingSummary(ctx));
    if (tr) add({ key: 'training', title: 'Training progress', summary: `${tr.planned + tr.inProgress} in training, ${tr.assessed} assessed, ${tr.reviewed} reviewed (${tr.improved} improved), ${tr.overdue} overdue.` });
  }

  if (kind === 'monthly') {
    if (money) {
      const cc = await commandCentre(ctx, { group: 'studio', studio: q.studio });
      add({ key: 'targets', title: 'Revenue target performance', summary: cc.totals.targetAchievementPct === null ? 'No M1 targets imported for this month.' : `${cc.totals.targetAchievementPct}% of the M1 target to date across your studios.`, table: { title: 'By studio', columns: ['Studio', 'Target to date', 'Achieved %', 'Received', 'Outstanding', 'At risk'], rows: cc.groups.map((g) => [g.key, g.targetToDate, g.targetAchievementPct, g.received, g.outstanding, g.atRisk]) } });
      const leak = (await ctx.db.query<{ cancelled: string | null; refunds: string | null }>(
        `select (select sum(tattoo_value) from designs where studio_code = any($1) and stage = 'cancelled' and stage_since >= $2)::text cancelled,
                (select sum(amount) from payments where studio_code = any($1) and kind = 'refund' and received_at >= $2)::text refunds`,
        [codes, from],
      ))[0];
      add({ key: 'leakage', title: 'Revenue leakage', summary: `Cancelled bookings ${inr(Number(leak.cancelled ?? 0))}, refunds ${inr(Number(leak.refunds ?? 0))}, currently at risk ${inr(cc.totals.atRisk)}.` });
    } else add({ key: 'targets', title: 'Revenue target performance', summary: 'Not shown: your role does not include financial figures.', restricted: true });
    const prod = await ctx.db.query<{ studio_code: string; artists: number; approved: number; effort: string | null }>(
      `select a.studio_code, count(distinct a.id)::int artists, count(d.*)::int approved,
              sum(case d.complexity when 'small' then 2 when 'medium' then 4 when 'large' then 8 when 'complex' then 14 end)::text effort
         from artists a left join designs d on d.artist_id = a.id and d.approved_at >= $2 and d.approved_at < $3 where a.active and a.studio_code = any($1) group by 1 order by 1`,
      [codes, from, to],
    );
    add({ key: 'productivity', title: 'Design productivity and studio comparison', summary: 'Approved designs and complexity-weighted effort hours per artist this month.', table: { title: 'By studio', columns: ['Studio', 'Artists', 'Approved', 'Effort h', 'Effort h per artist'], rows: prod.map((r) => [r.studio_code, r.artists, r.approved, Math.round(Number(r.effort ?? 0)), r.artists ? Math.round((Number(r.effort ?? 0) / r.artists) * 10) / 10 : null]).sort((a, b) => Number(b[4]) - Number(a[4])) } });
    const wf = await tryOr(() => workforceForecast(ctx));
    if (wf) add({ key: 'workforce', title: 'Workforce requirements (90 days)', summary: `Hiring: ${wf.summary.hiring.join(', ') || 'none'}. Rescheduling would cover: ${wf.summary.scheduling.join(', ') || 'none'}. Training first: ${wf.summary.training.join(', ') || 'none'}.` });
    const qc = await ctx.db.query<{ wk: string; reviewed: number; failed: number }>(
      `select to_char(date_trunc('week', v.quality_at), 'YYYY-MM-DD') wk, count(*)::int reviewed, count(*) filter (where v.quality_status = 'failed')::int failed
         from design_versions v join designs d on d.id = v.design_id where d.studio_code = any($1) and v.quality_at >= $2 group by 1 order by 1`,
      [codes, from],
    );
    add({ key: 'quality', title: 'Quality trends', summary: `${qc.reduce((s, r) => s + r.reviewed, 0)} version(s) reviewed, ${qc.reduce((s, r) => s + r.failed, 0)} failed the 12-point check.`, table: { title: 'By week', columns: ['Week of', 'Reviewed', 'Failed', 'Fail %'], rows: qc.map((r) => [r.wk, r.reviewed, r.failed, r.reviewed ? Math.round((r.failed / r.reviewed) * 100) : null]) } });
    const st = await tryOr(() => actionStats(ctx, { days: 30 }));
    if (st) add({ key: 'improvement', title: 'Operational improvement', summary: `${st.closedInPeriod} action(s) closed in 30 days, ${st.closedOnTimePct ?? '—'}% on time, median ${st.medianHoursToClose ?? '—'} h to close; ${st.open} open, ${st.overdue} overdue.` });
  }

  const refreshed = (await ctx.db.query<{ t: string | null }>(`select max(updated_at)::text t from actions`))[0]?.t;
  for (const sec of sections.filter((x) => ['risk', 'interventions', 'improvement'].includes(x.key)))
    sec.summary += refreshed ? ` (Action Centre last refreshed ${new Date(refreshed).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}.)` : ' (The Action Centre has not run yet, so this may be incomplete.)';
  return {
    kind,
    period: p,
    scope: q.studio ?? (ctx.user.studioCodes.includes('*') || (MATRIX[ctx.user.role].view ?? '') === 'all' ? 'all' : ctx.user.role === 'cluster_manager' ? ctx.user.clusterIds.join(',') : ctx.user.studioCodes.join(',')),
    generatedAt: ctx.now.toISOString(),
    includesFinancials: money,
    dataSources: [...new Set(studios.map((s) => s.data_source))],
    sections,
  };
}

export async function runReport(ctx: Ctx, kind: ReportKind, q: { studio?: string } = {}) {
  const r = await buildReport(ctx, kind, q);
  const row = (await ctx.db.query<{ id: number }>(
    `insert into report_runs(kind, period_start, period_end, scope, generated_by, payload, data_sources, delivery) values ($1,$2,$3,$4,$5,$6::jsonb,$7,'not_sent') returning id`,
    [kind, r.period.start, r.period.end, r.scope, ctx.user.id, JSON.stringify(r), r.dataSources],
  ))[0];
  return { id: row.id, ...r };
}

/** CSV of every table in the report. Needs the export permission; audited. */
export async function exportReport(ctx: Ctx, kind: ReportKind, q: { studio?: string } = {}) {
  if (!can(ctx.user, 'export')) throw new HttpError(403, 'Your role cannot export reports.');
  const r = await buildReport(ctx, kind, q);
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; // no spreadsheet formula injection
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = [`Aliens Intelligence ${kind} report,${r.period.start} to ${r.period.end},scope ${r.scope},data ${r.dataSources.join('/')}`];
  for (const s of r.sections) {
    lines.push('', cell(s.title), cell(s.summary));
    if (s.table) lines.push(s.table.columns.map(cell).join(','), ...s.table.rows.map((row) => row.map(cell).join(',')));
  }
  await audit(ctx, 'report.export', kind, 'ok', { scope: r.scope, financials: r.includesFinancials });
  return lines.join('\n');
}

/**
 * Scheduler hook: daily every day, weekly on Mondays, monthly on the 1st (IST), organisation
 * scope. Delivered in-app only to owner-approved recipients; otherwise stored as not_approved.
 */
export async function runScheduledReports(db: Db, now = new Date()) {
  const today = istDate(now);
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const kinds: ReportKind[] = ['daily', ...(dow === 1 ? (['weekly'] as const) : []), ...(today.endsWith('-01') ? (['monthly'] as const) : [])];
  const system: User = { id: '00000000-0000-0000-0000-000000000000', email: 'system', name: 'Scheduler', role: 'system_admin', studioCodes: ['*'], clusterIds: [], active: true };
  const out: Record<string, string> = {};
  for (const kind of kinds) {
    const done = await db.query(`select 1 from report_runs where kind = $1 and generated_by is null and period_end = $2::date`, [kind, today]);
    if (done.length) {
      out[kind] = 'already generated';
      continue;
    }
    const ctx: Ctx = { db, user: system, now, req: new Request('http://system/') };
    const r = await buildReport(ctx, kind);
    const recipients = await db.query<{ user_id: string }>(`select user_id from report_recipients where kind = $1 and channel = 'in_app' and approved_at is not null`, [kind]);
    const run = (await db.query<{ id: number }>(
      `insert into report_runs(kind, period_start, period_end, scope, generated_by, payload, data_sources, delivery, delivery_detail) values ($1,$2,$3,'all',null,$4::jsonb,$5,$6,$7) returning id`,
      [kind, r.period.start, r.period.end, JSON.stringify(r), r.dataSources, recipients.length ? 'sent' : 'not_approved', recipients.length ? `${recipients.length} in-app recipient(s)` : 'No approved recipients; nothing sent.'],
    ))[0];
    for (const u of recipients)
      await db.query(`insert into notifications(to_user, channel, kind, message, dedupe_key, status) values ($1,'in_app','report',$2,$3,'sent') on conflict (dedupe_key) do nothing`, [u.user_id, `${kind[0].toUpperCase()}${kind.slice(1)} report ready (${r.period.end}).`, `report:${run.id}:${u.user_id}`]);
    out[kind] = recipients.length ? `sent to ${recipients.length}` : 'stored, not sent (no approved recipients)';
  }
  return out;
}

export async function listRuns(ctx: Ctx) {
  if (!MANAGERS.includes(ctx.user.role)) throw new HttpError(403, 'Managers only.');
  return ctx.db.query(`select id, kind, period_start::text as "periodStart", period_end::text as "periodEnd", scope, generated_at as "generatedAt", delivery, delivery_detail as "deliveryDetail" from report_runs where generated_by = $1 or (generated_by is null and $2) order by id desc limit 30`, [ctx.user.id, ['system_admin', 'director', 'design_ops_manager'].includes(ctx.user.role)]);
}
