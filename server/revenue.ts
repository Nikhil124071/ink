/**
 * Aliens Revenue Intelligence endpoints (§20–§23). Money is calculated by the deterministic
 * rules in src/core/revenue.ts from the payments ledger and the registry. Every response
 * carries `dataSources` so screens label SIMULATOR vs LIVE correctly.
 */
import { createHash } from 'node:crypto';
import type { Role, Weekday } from '../src/core/domain';
import { assertCan, can, MATRIX } from '../src/core/permissions';
import { potentialQuadrant, recoveryCandidate, SCENARIOS, totals, validateTargets, monthPlan, type DesignMoney, type Scenario } from '../src/core/revenue';
import { assessReply } from '../src/core/sla';
import { addDays, weekdayOf } from '../src/core/reversePlan';
import { audit, badRequest, HttpError, notFound, type Ctx } from './http';

const TARGET_EDITORS: Role[] = ['system_admin', 'director', 'director_revenue', 'design_ops_manager'];
const istDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

function studioFilter(ctx: Ctx, params: unknown[], alias = 'd') {
  const scope = MATRIX[ctx.user.role].view_financials ?? 'none';
  if (scope === 'all' || ctx.user.studioCodes.includes('*')) return 'true';
  if (scope === 'cluster') return `${alias}.studio_code in (select code from studios where cluster_id = any($${params.push(ctx.user.clusterIds)}))`;
  if (scope === 'studio') return `${alias}.studio_code = any($${params.push(ctx.user.studioCodes)})`;
  return 'false';
}

async function moneyRows(ctx: Ctx, studio?: string) {
  assertCan(ctx.user, 'view_financials');
  const params: unknown[] = [];
  const where = [studioFilter(ctx, params), 'd.archived_at is null'];
  if (studio) where.push(`d.studio_code = $${params.push(studio)}`);
  const rows = await ctx.db.query<{
    id: string; studio_code: string; stage: string; tattoo_value: string; received: string; client_name: string | null; data_source: string;
    stage_since: string; design_deadline: string | null; last_client_message_at: string | null; last_artist_message_at: string | null;
    waiting_on: string; open_risk: boolean; active_appt: boolean;
  }>(
    `select d.id, d.studio_code, d.stage, d.tattoo_value, d.client_name, d.data_source, d.stage_since, d.design_deadline,
            d.last_client_message_at, d.last_artist_message_at, d.waiting_on,
            coalesce((select sum(case when p.kind = 'refund' then -p.amount else p.amount end) from payments p where p.design_id = d.id), 0)::text as received,
            exists (select 1 from escalations e where e.design_id = d.id and e.status <> 'resolved' and e.issue in ('customer_dissatisfaction','cancellation_refund_risk','high_value_risk')) as open_risk,
            exists (select 1 from appointments a where a.design_id = d.id and a.state in ('reserved','pending_confirmation','confirmed')) as active_appt
       from designs d where ${where.join(' and ')}`,
    params,
  );
  const now = ctx.now.getTime();
  return rows.map((r) => {
    const iso = (v: string | null) => (v ? new Date(v).toISOString() : undefined);
    const sla = assessReply(iso(r.last_client_message_at), iso(r.last_artist_message_at), now);
    const overdue = !!r.design_deadline && Date.parse(r.design_deadline) < now && !['approved', 'appointment_confirmed', 'tattoo_completed', 'aftercare', 'closed', 'cancelled'].includes(r.stage);
    return {
      id: r.id,
      studioCode: r.studio_code,
      stage: r.stage,
      booked: Number(r.tattoo_value),
      received: Number(r.received),
      riskSignal: overdue || sla.status === 'breached' || r.open_risk,
      lastActivity: new Date(r.stage_since).toISOString(),
      approvedNoAppointment: r.stage === 'approved' && !r.active_appt,
      clientName: r.client_name,
      overdue,
      waitingOn: r.waiting_on,
      dataSource: r.data_source,
    } satisfies DesignMoney & Record<string, unknown>;
  });
}

export async function revenueSummary(ctx: Ctx, q: { studio?: string }) {
  const rows = await moneyRows(ctx, q.studio);
  const params: unknown[] = [ctx.now.toISOString()];
  const appts = await ctx.db.query<{ v: string | null }>(
    `select sum(a.expected_revenue)::text as v from appointments a join designs d on d.id = a.design_id where a.state = 'confirmed' and a.starts_at >= $1 and ${studioFilter(ctx, params)}${q.studio ? ` and d.studio_code = $${params.push(q.studio)}` : ''}`,
    params,
  );
  const studios = [...new Set(rows.map((r) => r.studioCode))].sort();
  return {
    dataSources: [...new Set(rows.map((r) => r.dataSource))],
    definitions: 'booked = agreed tattoo value; received = payments − refunds (ledger); outstanding = booked − received; realised = received on completed tattoos; blocked = outstanding still in design; at risk = outstanding with an overdue, late-reply or complaint signal.',
    totals: { ...totals(rows), confirmedAppointments: Number(appts[0]?.v ?? 0), designs: rows.length },
    byStudio: studios.map((s) => ({ studioCode: s, ...totals(rows.filter((r) => r.studioCode === s)) })),
  };
}

export async function recoveryList(ctx: Ctx, q: { studio?: string; limit?: number }) {
  const rows = await moneyRows(ctx, q.studio);
  const open = new Map(
    (await ctx.db.query<{ id: number; design_id: string; action: string | null; due: string | null }>(`select id, design_id, action, to_char(due,'YYYY-MM-DD') as due from recovery_actions where status = 'open'`)).map((r) => [r.design_id, r]),
  );
  const list = rows
    .map((r) => recoveryCandidate(r, ctx.now.getTime()))
    .filter((c): c is NonNullable<typeof c> => !!c)
    .sort((a, b) => b.priority - a.priority)
    .slice(0, Math.min(q.limit ?? 50, 200))
    .map((c) => ({ ...c, ...potentialQuadrant(rows.find((r) => r.id === c.designId)!.booked, c.probability), openAction: open.get(c.designId) ?? null }));
  const all = rows.map((r) => recoveryCandidate(r, ctx.now.getTime())).filter(Boolean) as NonNullable<ReturnType<typeof recoveryCandidate>>[];
  return {
    dataSources: [...new Set(rows.map((r) => r.dataSource))],
    method: 'Outstanding × stage likelihood (−10 points per 30 idle days). Transparent rule, not a prediction.',
    ageing: ['0–15 days', '16–30 days', '31–60 days', '61–90 days', '90+ days'].map((b) => ({
      bucket: b,
      designs: all.filter((c) => c.ageBucket === b).length,
      outstanding: all.filter((c) => c.ageBucket === b).reduce((s, c) => s + c.outstanding, 0),
    })),
    candidates: list,
  };
}

export async function createRecoveryAction(ctx: Ctx, designId: string) {
  const rows = await moneyRows(ctx);
  const r = rows.find((x) => x.id === designId);
  if (!r) throw notFound('Design not found.');
  assertCan(ctx.user, 'assign', { studioCode: r.studioCode });
  const c = recoveryCandidate(r, ctx.now.getTime());
  if (!c) throw badRequest('Nothing to recover on this design.');
  const due = addDays(istDate(ctx.now), 2);
  try {
    const row = (await ctx.db.query<{ id: number }>(
      `insert into recovery_actions(design_id, studio_code, kind, action, expected_value, probability, due, reason, created_by) values ($1,$2,'recovery',$3,$4,$5,$6,$7,$8) returning id`,
      [designId, r.studioCode, c.action, c.expectedRecoverable, c.probability, due, c.reason, ctx.user.id],
    ))[0];
    await audit(ctx, 'recovery.create', designId, 'ok');
    return { id: row.id, action: c.action, due };
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'There is already an open recovery action for this design.');
    throw e;
  }
}

export async function updateRecoveryAction(ctx: Ctx, id: number, input: { status?: string; outcome?: string; recovered?: number }) {
  const r = (await ctx.db.query<{ design_id: string; studio_code: string }>(`select design_id, studio_code from recovery_actions where id = $1`, [id]))[0];
  if (!r) throw notFound();
  assertCan(ctx.user, 'assign', { studioCode: r.studio_code });
  if (!['open', 'done', 'failed'].includes(input.status ?? '')) throw badRequest('Status must be open, done or failed.');
  if (input.status !== 'open' && !input.outcome?.trim()) throw badRequest('Record the outcome.');
  if (input.recovered !== undefined && !(input.recovered >= 0)) throw badRequest('Recovered amount must be 0 or more.');
  await ctx.db.query(`update recovery_actions set status = $2, outcome = $3, recovered = $4, closed_at = case when $2 = 'open' then null else now() end where id = $1`, [id, input.status, input.outcome ?? null, input.recovered ?? null]);
  await audit(ctx, 'recovery.update', r.design_id, 'ok', { status: input.status });
  return { ok: true };
}

// ── Targets ─────────────────────────────────────────────────────────────────

export async function importTargets(ctx: Ctx, input: { month?: string; rows?: { studio: string; day: string; scenario: string; target: number }[]; source?: string }) {
  if (!TARGET_EDITORS.includes(ctx.user.role)) throw new HttpError(403, 'Only directors, Design Ops or the administrator can import targets.');
  const month = input.month ?? '';
  if (!/^\d{4}-\d{2}$/.test(month)) throw badRequest('Month must be YYYY-MM.');
  const rows = input.rows ?? [];
  const studios = (await ctx.db.query<{ code: string }>(`select code from studios`)).map((s) => s.code);
  const v = validateTargets(rows, studios, month);
  const hash = createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 12);
  const version = (await ctx.db.query<{ n: number }>(`select coalesce(max(version),0)::int + 1 as n from target_imports where month = $1`, [month]))[0].n;
  if (!v.ok) {
    // Old ADI rule: a failed import never replaces the previous valid snapshot.
    await ctx.db.query(`insert into target_imports(month, version, hash, status, rows, errors, warnings, imported_by) values ($1,$2,$3,'rejected',$4,$5,$6,$7)`, [month, version, hash, rows.length, JSON.stringify(v.errors), JSON.stringify(v.warnings), ctx.user.id]);
    return { status: 'rejected', version, errors: v.errors, warnings: v.warnings, kept: 'previous valid version' };
  }
  const same = (await ctx.db.query(`select 1 from target_imports where month = $1 and status = 'current' and hash = $2`, [month, hash])).length;
  if (same) return { status: 'unchanged', version: version - 1, errors: [], warnings: v.warnings };
  await ctx.db.tx(async (t) => {
    await t.query(`update target_imports set status = 'superseded' where month = $1 and status = 'current'`, [month]);
    const imp = (await t.query<{ id: number }>(`insert into target_imports(month, version, hash, status, rows, warnings, imported_by) values ($1,$2,$3,'current',$4,$5,$6) returning id`, [month, version, hash, rows.length, JSON.stringify(v.warnings), ctx.user.id]))[0];
    await t.query(`delete from revenue_targets where to_char(day,'YYYY-MM') = $1`, [month]);
    for (const r of rows)
      await t.query(`insert into revenue_targets(studio_code, day, scenario, target, source_version, import_id) values ($1,$2,$3,$4,$5,$6)`, [r.studio, r.day, r.scenario, r.target, `${input.source ?? 'import'} v${version}`, imp.id]);
  });
  await audit(ctx, 'targets.import', month, 'ok', { version, rows: rows.length });
  return { status: 'current', version, errors: [], warnings: v.warnings };
}

export async function targetPlan(ctx: Ctx, q: { studio?: string; month?: string }) {
  assertCan(ctx.user, 'view_financials');
  const today = istDate(ctx.now);
  const month = q.month ?? today.slice(0, 7);
  const params: unknown[] = [];
  const allowed = (await ctx.db.query<{ code: string; weekly_off: Weekday[] }>(`select d.code, d.weekly_off from (select code, code as studio_code, weekly_off, active from studios) d where d.active and ${studioFilter(ctx, params, 'd')} order by d.code`, params));
  const studios = q.studio ? allowed.filter((s) => s.code === q.studio) : allowed;
  if (q.studio && !studios.length) throw notFound('Studio not found.');
  const codes = studios.map((s) => s.code);
  const imp = (await ctx.db.query<{ version: number; imported_at: string }>(`select version, imported_at from target_imports where month = $1 and status = 'current'`, [month]))[0];
  const targets = await ctx.db.query<{ day: string; scenario: Scenario; t: string }>(
    `select to_char(day,'YYYY-MM-DD') as day, scenario, sum(target)::text as t from revenue_targets where studio_code = any($1) and to_char(day,'YYYY-MM') = $2 group by 1, 2`,
    [codes, month],
  );
  const actual = await ctx.db.query<{ day: string; v: string; ds: string }>(
    `select to_char(received_at at time zone 'Asia/Kolkata','YYYY-MM-DD') as day, sum(case when kind = 'refund' then -amount else amount end)::text as v, min(data_source::text) as ds
       from payments where studio_code = any($1) and to_char(received_at at time zone 'Asia/Kolkata','YYYY-MM') = $2 group by 1`,
    [codes, month],
  );
  const booked = await ctx.db.query<{ day: string; v: string }>(
    `select to_char(starts_at at time zone 'Asia/Kolkata','YYYY-MM-DD') as day, sum(expected_revenue)::text as v from appointments
      where studio_code = any($1) and state = 'confirmed' and to_char(starts_at at time zone 'Asia/Kolkata','YYYY-MM') = $2 group by 1`,
    [codes, month],
  );
  const offAll = studios.length === 1 ? studios[0].weekly_off : [];
  const days = [];
  for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) {
    const tg: Partial<Record<Scenario, number>> = {};
    for (const sc of SCENARIOS) {
      const t = targets.find((x) => x.day === d && x.scenario === sc);
      if (t) tg[sc] = Number(t.t);
    }
    days.push({ day: d, targets: tg, actual: Number(actual.find((a) => a.day === d)?.v ?? 0), working: !offAll.includes(weekdayOf(d)) });
  }
  const plan = monthPlan(days, today, Object.fromEntries(booked.map((b) => [b.day, Number(b.v)])));
  return {
    month,
    studios: codes,
    targetVersion: imp ? { version: imp.version, importedAt: imp.imported_at } : null,
    dataSources: [...new Set(actual.map((a) => a.ds))],
    hasTargets: targets.length > 0,
    ...plan,
    days: days.map((d) => ({ day: d.day, actual: d.actual, working: d.working, ...d.targets })),
  };
}

/** Three-year view by booking year (§21). Uses whatever records exist; never fills gaps. */
export async function revenueHistory(ctx: Ctx) {
  const rows = await moneyRows(ctx);
  const created = new Map((await ctx.db.query<{ id: string; y: string }>(`select id, to_char(created_at,'YYYY') as y from designs`)).map((r) => [r.id, r.y]));
  const years = [...new Set(rows.map((r) => created.get(r.id)!))].sort().slice(-3);
  return {
    dataSources: [...new Set(rows.map((r) => r.dataSource))],
    note: 'Only records present in the registry and CRM copy are counted. Years without records show nothing; no figures are estimated.',
    years: years.map((y) => {
      const xs = rows.filter((r) => created.get(r.id) === y);
      const t = totals(xs);
      return { year: y, designs: xs.length, ...t, notStarted: xs.filter((r) => !['tattoo_completed', 'aftercare', 'closed', 'cancelled'].includes(r.stage)).length };
    }),
  };
}

export const canSeeMoney = (ctx: Ctx) => can(ctx.user, 'view_financials');
