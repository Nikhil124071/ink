/**
 * Unified Action Centre (R4). Rules turn operational facts into accountable actions:
 * one owner role (and person where known), a next step, a deadline, evidence and impact.
 *
 * - refreshActions() is idempotent: one open action per problem (source_key). It runs from the
 *   scheduler and on demand; nothing depends on a dashboard being open.
 * - When the condition clears, the action is auto-resolved with a history row.
 * - A person who resolves or dismisses an action must say why; if the same problem is still
 *   present 24 hours later the action reopens, so problems cannot be closed away.
 */
import type { Role, User } from '../src/core/domain';
import { assertCan, can, MATRIX } from '../src/core/permissions';
import { addWorkingMinutes, workingMinutesBetween } from '../src/core/workingTime';
import { audit, badRequest, HttpError, notFound, type Ctx } from './http';
import type { Db } from './db';
import { artistsBoard } from './ops';
import { recoveryList } from './revenue';

export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type Candidate = {
  key: string;
  category: string;
  severity: Severity;
  ownerRole: Role;
  ownerUser?: string | null;
  studioCode: string;
  designId?: string | null;
  appointmentId?: string | null;
  artistId?: string | null;
  title: string;
  nextAction: string;
  dueAt?: string | null;
  evidence: string[];
  operationalImpact: string;
  revenueImpact?: number | null;
  dataSource: string;
};

export const CATEGORIES = {
  reply_waiting: 'Client waiting for a reply',
  deadline: 'Design deadline',
  revision_overdue: 'Overdue revision',
  high_value_risk: 'High-value client at risk',
  artist_overloaded: 'Artist overloaded',
  appointment_conflict: 'Appointment conflict',
  revenue_gap: 'Studio revenue gap',
  recovery: 'Recovery opportunity',
  pending_approval: 'Pending design approval',
  quality_escalation: 'Quality escalation',
  aftercare_missed: 'Missed aftercare check-in',
  welcome_pending: 'Welcome message not sent',
} as const;

const ACTIVE = `('artist_assigned','briefing','in_progress','first_draft_shared','client_feedback','revision')`;
const SYSTEM: User = { id: '00000000-0000-0000-0000-000000000000', email: 'system', name: 'Action Centre', role: 'system_admin', studioCodes: ['*'], clusterIds: [], active: true };
const istDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
/** Drivers return Date or string for timestamps; normalise to ISO so keys and comparisons are stable. */
const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
/** Human time in IST for evidence lines, e.g. "16 Nov, 2:30 pm". */
const when = (v: unknown) => new Date(v as string).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const isoWeek = (d: Date) => {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return `${t.getUTCFullYear()}-W${String(Math.ceil(((t.getTime() - y.getTime()) / 86_400_000 + 1) / 7)).padStart(2, '0')}`;
};

/** Collects every rule's candidates from the current state. Pure reads. */
export async function collectCandidates(db: Db, now: Date): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const nowIso = now.toISOString();
  type D = { id: string; studio_code: string; artist_id: string | null; artist_user: string | null; client_name: string | null; stage: string; stage_since: string; design_deadline: string | null; value_band: string; tattoo_value: string; advance_received: string; last_client_message_at: string | null; last_artist_message_at: string | null; data_source: string; open_escalations: number };
  const designs = await db.query<D>(
    `select d.id, d.studio_code, d.artist_id, a.user_id as artist_user, d.client_name, d.stage::text, d.stage_since, d.design_deadline, d.value_band, d.tattoo_value::text, d.advance_received::text,
            d.last_client_message_at, d.last_artist_message_at, d.data_source::text,
            (select count(*) from escalations e where e.design_id = d.id and e.status in ('open','acknowledged','reopened'))::int as open_escalations
       from designs d left join artists a on a.id = d.artist_id
      where d.archived_at is null and d.stage in ${ACTIVE}`,
  );
  for (const raw of designs) {
    const d = { ...raw, stage_since: iso(raw.stage_since)!, design_deadline: iso(raw.design_deadline), last_client_message_at: iso(raw.last_client_message_at), last_artist_message_at: iso(raw.last_artist_message_at) };
    const owner = d.artist_id ? { ownerRole: 'artist' as Role, ownerUser: d.artist_user, artistId: d.artist_id } : { ownerRole: 'studio_manager' as Role, ownerUser: null, artistId: null };
    const base = { studioCode: d.studio_code, designId: d.id, dataSource: d.data_source };
    const outstanding = Math.max(0, Number(d.tattoo_value) - Number(d.advance_received));
    let waitingMin = 0;
    // Client waiting for a reply (reply SLA: warn after 1 working hour, breach after 2).
    if (d.last_client_message_at && (!d.last_artist_message_at || d.last_artist_message_at < d.last_client_message_at)) {
      waitingMin = workingMinutesBetween(d.last_client_message_at, nowIso);
      if (waitingMin >= 60)
        out.push({
          ...base, ...owner, key: `reply:${d.id}:${d.last_client_message_at}`, category: 'reply_waiting', severity: waitingMin >= 120 ? 'high' : 'medium',
          title: `${d.client_name ?? 'Client'} waiting ${Math.round(waitingMin)} working min`, nextAction: 'Reply to the client in the design space.',
          dueAt: addWorkingMinutes(d.last_client_message_at, 120).toISOString(),
          evidence: [`Last client message ${when(d.last_client_message_at)}`, d.last_artist_message_at ? `Last staff reply ${when(d.last_artist_message_at)}` : 'No staff reply yet'],
          operationalImpact: waitingMin >= 120 ? 'Reply SLA breached.' : 'Reply SLA breaches at 2 working hours.',
        });
    }
    // Design deadline approaching or passed (before approval).
    if (d.design_deadline) {
      const ms = Date.parse(d.design_deadline) - now.getTime();
      if (ms < 24 * 3_600_000)
        out.push({
          ...base, ...owner, key: `deadline:${d.id}:${d.design_deadline}`, category: 'deadline', severity: ms < 0 ? 'critical' : 'high',
          title: ms < 0 ? `Design ${d.id} is past its deadline` : `Design ${d.id} due within 24 h`, nextAction: ms < 0 ? 'Share the draft or agree a new date with the client.' : 'Finish and share the draft.',
          dueAt: d.design_deadline, evidence: [`Deadline ${when(d.design_deadline)}`, `Stage: ${d.stage.replace(/_/g, ' ')}`], operationalImpact: 'Late designs delay the tattoo appointment.',
          revenueImpact: outstanding || null,
        });
    }
    // Overdue revision: in revision for more than 2 working days.
    if (d.stage === 'revision' && workingMinutesBetween(d.stage_since, nowIso) > 2 * 690)
      out.push({
        ...base, ...owner, key: `revision:${d.id}:${d.stage_since}`, category: 'revision_overdue', severity: 'medium', title: `Revision on ${d.id} open for over 2 working days`,
        nextAction: 'Share the revised version.', dueAt: addWorkingMinutes(d.stage_since, 3 * 690).toISOString(), evidence: [`In revision since ${when(d.stage_since)}`], operationalImpact: 'Client momentum drops with every extra day.',
      });
    // Pending client approval for more than 3 days.
    if ((d.stage === 'first_draft_shared' || d.stage === 'client_feedback') && now.getTime() - Date.parse(d.stage_since) > 3 * 86_400_000)
      out.push({
        ...base, ownerRole: 'studio_manager', key: `approval:${d.id}:${d.stage_since}`, category: 'pending_approval', severity: 'medium', title: `${d.client_name ?? 'Client'} has not responded to ${d.id} for 3+ days`,
        nextAction: 'Follow up with the client about the shared design.', dueAt: new Date(now.getTime() + 86_400_000).toISOString(),
        evidence: [`Shared on ${when(d.stage_since)}`], operationalImpact: 'Approval is the gate to booking the tattoo.', revenueImpact: outstanding || null,
      });
    // High-value client at risk.
    const overdue = d.design_deadline && Date.parse(d.design_deadline) < now.getTime();
    if (d.value_band === 'high_value' && (d.open_escalations > 0 || overdue || waitingMin >= 120)) {
      const signals = [d.open_escalations ? `${d.open_escalations} open escalation(s)` : null, overdue ? 'design overdue' : null, waitingMin >= 120 ? 'reply SLA breached' : null].filter(Boolean) as string[];
      out.push({
        ...base, ownerRole: 'studio_manager', artistId: d.artist_id, key: `hv:${d.id}`, category: 'high_value_risk', severity: 'critical', title: `High-value client ${d.client_name ?? d.id} at risk`,
        nextAction: 'Call the client today and agree the next step.', dueAt: new Date(now.getTime() + 4 * 3_600_000).toISOString(), evidence: signals,
        operationalImpact: 'Risk of cancellation or refund on a high-value tattoo.', revenueImpact: Number(d.tattoo_value),
      });
    }
  }

  // Appointment conflict: booked in the next 3 days but the design is not approved.
  const appts = await db.query<{ id: string; design_id: string; studio_code: string; starts_at: string; data_source: string; expected_revenue: string }>(
    `select a.id, a.design_id, a.studio_code, a.starts_at, a.data_source::text, a.expected_revenue::text from appointments a join designs d on d.id = a.design_id
      where a.state in ('reserved','pending_confirmation','confirmed') and a.starts_at between $1 and $2 and d.approved_at is null`,
    [nowIso, new Date(now.getTime() + 3 * 86_400_000).toISOString()],
  );
  for (const raw of appts) {
    const a = { ...raw, starts_at: iso(raw.starts_at)! };
    out.push({
      key: `apptconflict:${a.id}`, category: 'appointment_conflict', severity: 'high', ownerRole: 'studio_manager', studioCode: a.studio_code, designId: a.design_id, appointmentId: a.id,
      title: `Tattoo ${a.id} on ${when(a.starts_at)} but design not approved`, nextAction: 'Get the design approved or reschedule the appointment.', dueAt: a.starts_at,
      evidence: [`Appointment starts ${when(a.starts_at)}`, 'Design has no approved version'], operationalImpact: 'Station and artist time may be wasted.', revenueImpact: Number(a.expected_revenue) || null, dataSource: a.data_source,
    });
  }

  // Quality escalations still open.
  const esc = await db.query<{ id: number; design_id: string; studio_code: string; issue: string; owner_role: Role; resolution_due: string; data_source: string }>(
    `select id, design_id, studio_code, issue, owner_role, resolution_due, data_source::text from escalations where status in ('open','acknowledged','reopened') and issue in ('creative_quality','customer_dissatisfaction')`,
  );
  for (const e of esc)
    out.push({
      key: `quality:${e.id}`, category: 'quality_escalation', severity: 'high', ownerRole: e.owner_role, studioCode: e.studio_code, designId: e.design_id, title: `Quality escalation on ${e.design_id}`,
      nextAction: 'Review the design with the artist and reply to the client.', dueAt: iso(e.resolution_due), evidence: [`Escalation #${e.id}: ${e.issue.replace(/_/g, ' ')}`], operationalImpact: 'Client experience at risk.', dataSource: e.data_source,
    });

  // Missed aftercare check-ins.
  const ac = await db.query<{ id: number; design_id: string; studio_code: string; day: number; due: string; data_source: string }>(
    `select c.id, c.design_id, d.studio_code, c.day, to_char(c.due,'YYYY-MM-DD') as due, d.data_source::text from aftercare_checkins c join designs d on d.id = c.design_id where c.status = 'due' and c.due < $1::date`,
    [istDate(now)],
  );
  for (const c of ac)
    out.push({
      key: `aftercare:${c.id}`, category: 'aftercare_missed', severity: 'medium', ownerRole: 'studio_manager', studioCode: c.studio_code, designId: c.design_id, title: `Day ${c.day} aftercare check-in missed for ${c.design_id}`,
      nextAction: 'Contact the client and record how the tattoo is healing.', dueAt: new Date(now.getTime() + 86_400_000).toISOString(), evidence: [`Due ${c.due}`], operationalImpact: 'Missed aftercare raises complaint and touch-up risk.', dataSource: c.data_source,
    });

  // Client joined the design space but nobody has welcomed them (30 min grace).
  const wel = await db.query<{ design_id: string; studio_code: string; artist_id: string | null; artist_user: string | null; client_joined_at: string; data_source: string }>(
    `select c.design_id, d.studio_code, d.artist_id, a.user_id as artist_user, c.client_joined_at, d.data_source::text from chat_sync c join designs d on d.id = c.design_id left join artists a on a.id = d.artist_id
      where c.welcome_status in ('pending','failed') and c.client_joined_at < $1 and d.archived_at is null`,
    [new Date(now.getTime() - 30 * 60_000).toISOString()],
  );
  for (const w of wel)
    out.push({
      key: `welcome:${w.design_id}`, category: 'welcome_pending', severity: 'medium', ownerRole: w.artist_id ? 'artist' : 'studio_manager', ownerUser: w.artist_user, artistId: w.artist_id,
      studioCode: w.studio_code, designId: w.design_id, title: `Client joined ${w.design_id} but has not been welcomed`, nextAction: 'Send the welcome message in the design space.',
      dueAt: new Date(new Date(w.client_joined_at).getTime() + 2 * 3_600_000).toISOString(), evidence: [`Joined ${when(w.client_joined_at)}`, 'No staff message since'], operationalImpact: 'First impressions set the tone for the whole design.', dataSource: w.data_source,
    });

  const sys: Ctx = { db, user: SYSTEM, now, req: new Request('http://system/') };
  // Artist overloaded (operational capacity signal).
  const board = await artistsBoard(sys, { days: 7 });
  const studioDs = new Map((await db.query<{ code: string; data_source: string }>(`select code, data_source::text from studios`)).map((s) => [s.code, s.data_source]));
  for (const a of board.filter((b) => b.workload === 'overloaded' || b.workload === 'intervention'))
    out.push({
      key: `overload:${a.id}:${isoWeek(now)}`, category: 'artist_overloaded', severity: a.workload === 'intervention' ? 'high' : 'medium', ownerRole: 'studio_manager', studioCode: a.studioCode, artistId: a.id,
      title: `${a.name} is ${a.workload === 'intervention' ? 'well over' : 'over'} capacity this week`, nextAction: 'Move a design to an artist with spare hours or extend a deadline.', dueAt: new Date(now.getTime() + 86_400_000).toISOString(),
      evidence: [`${a.pendingDesignHours} pending design hours`, `${a.freeHoursNext} free hours in the next 7 days`], operationalImpact: 'Deadlines and quality slip when artists are overloaded.', dataSource: studioDs.get(a.studioCode) ?? 'live',
    });

  // Recovery opportunities without an open recovery action (top 30).
  const rec = await recoveryList(sys, { limit: 30 });
  for (const c of rec.candidates.filter((c) => !c.openAction && c.expectedRecoverable >= 5000))
    out.push({
      key: `recovery:${c.designId}`, category: 'recovery', severity: c.expectedRecoverable >= 50_000 ? 'high' : 'medium', ownerRole: 'studio_manager', studioCode: c.studioCode, designId: c.designId,
      title: `${inr(c.expectedRecoverable)} recoverable on ${c.designId}`, nextAction: c.action, dueAt: new Date(now.getTime() + 2 * 86_400_000).toISOString(),
      evidence: [c.reason, `Outstanding ${inr(c.outstanding)} × likelihood ${Math.round(c.probability * 100)}%`, `Idle ${c.ageDays} days`], operationalImpact: 'Revenue blocked in the design pipeline.', revenueImpact: c.expectedRecoverable,
      dataSource: rec.dataSources.length === 1 ? rec.dataSources[0] : 'simulated',
    });

  // Studio revenue gap: month-to-date received vs M1 target to date, gap over 20%.
  const today = istDate(now);
  const month = today.slice(0, 7);
  const gaps = await db.query<{ studio_code: string; target: string; received: string; data_source: string }>(
    `select t.studio_code, sum(t.target)::text as target, s.data_source::text,
            coalesce((select sum(case when p.kind = 'refund' then -p.amount else p.amount end) from payments p where p.studio_code = t.studio_code and p.received_at >= ($1 || '-01')::date and p.received_at < ($2::date + 1)), 0)::text as received
       from revenue_targets t join studios s on s.code = t.studio_code
      where t.scenario = 'M1' and t.day >= ($1 || '-01')::date and t.day <= $2::date group by t.studio_code, s.data_source`,
    [month, today],
  );
  for (const g of gaps) {
    const target = Number(g.target);
    const gap = target - Number(g.received);
    if (target > 0 && gap / target > 0.2)
      out.push({
        key: `revgap:${g.studio_code}:${month}`, category: 'revenue_gap', severity: gap / target > 0.4 ? 'high' : 'medium', ownerRole: 'studio_manager', studioCode: g.studio_code,
        title: `${g.studio_code} is ${Math.round((gap / target) * 100)}% behind its M1 target this month`, nextAction: 'Work the recovery list and fill open slots with approved designs.',
        dueAt: new Date(now.getTime() + 2 * 86_400_000).toISOString(), evidence: [`M1 target to date ${inr(target)}`, `Received ${inr(Number(g.received))}`], operationalImpact: 'Month target at risk.', revenueImpact: gap, dataSource: g.data_source,
      });
  }
  return out;
}

/** Upserts candidates, auto-resolves cleared problems, reopens wrongly closed ones. Idempotent. */
export async function refreshActions(db: Db, now = new Date()) {
  const cands = await collectCandidates(db, now);
  const keys = new Set(cands.map((c) => c.key));
  let created = 0, updated = 0, reopened = 0, autoResolved = 0;
  await db.tx(async (t) => {
    const existing = new Map(
      (await t.query<{ id: string; source_key: string; status: string; resolved_at: string | null }>(`select id, source_key, status, resolved_at from actions where source_key = any($1) or status in ('open','in_progress')`, [[...keys]])).map((r) => [r.source_key, r]),
    );
    for (const c of cands) {
      const e = existing.get(c.key);
      const vals = [c.category, c.severity, c.ownerRole, c.ownerUser ?? null, c.studioCode, c.designId ?? null, c.appointmentId ?? null, c.artistId ?? null, c.title, c.nextAction, c.dueAt ?? null, JSON.stringify(c.evidence), c.operationalImpact, c.revenueImpact ?? null, c.dataSource];
      if (!e) {
        const r = await t.query<{ id: string }>(
          `insert into actions(source_key, category, severity, owner_role, owner_user, studio_code, design_id, appointment_id, artist_id, title, next_action, due_at, evidence, operational_impact, revenue_impact, data_source)
           values ($16,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15::data_source) on conflict (source_key) do nothing returning id`,
          [...vals, c.key],
        );
        if (r[0]) await t.query(`insert into action_history(action_id, event) values ($1,'created')`, [r[0].id]), created++;
      } else if (e.status === 'open' || e.status === 'in_progress') {
        await t.query(`update actions set severity = $2, title = $3, evidence = $4::jsonb, revenue_impact = $5, updated_at = now() where id = $1`, [e.id, c.severity, c.title, JSON.stringify(c.evidence), c.revenueImpact ?? null]);
        updated++;
      } else if (e.status === 'auto_resolved') {
        await t.query(`update actions set status = 'open', resolved_at = null, resolution = null, severity = $2, updated_at = now() where id = $1`, [e.id, c.severity]);
        await t.query(`insert into action_history(action_id, event, note) values ($1,'reopened','The problem came back.')`, [e.id]);
        reopened++;
      } else if (e.resolved_at && now.getTime() - Date.parse(e.resolved_at) > 86_400_000) {
        await t.query(`update actions set status = 'open', resolved_at = null, resolution = null, updated_at = now() where id = $1`, [e.id]);
        await t.query(`insert into action_history(action_id, event, note) values ($1,'reopened','The problem is still present 24 hours after it was closed.')`, [e.id]);
        reopened++;
      }
    }
    for (const e of existing.values())
      if ((e.status === 'open' || e.status === 'in_progress') && !keys.has(e.source_key)) {
        await t.query(`update actions set status = 'auto_resolved', resolved_at = now(), resolution = 'Condition cleared.', updated_at = now() where id = $1`, [e.id]);
        await t.query(`insert into action_history(action_id, event, note) values ($1,'auto_resolved','Condition cleared.')`, [e.id]);
        autoResolved++;
      }
  });
  return { candidates: cands.length, created, updated, reopened, autoResolved };
}

export type ActionRow = {
  id: string; category: string; severity: Severity; ownerRole: Role; ownerUser: string | null; studioCode: string; designId: string | null; appointmentId: string | null;
  artistId: string | null; title: string; nextAction: string; dueAt: string | null; evidence: string[]; operationalImpact: string | null; revenueImpact: number | null;
  status: string; resolution: string | null; dataSource: string; createdAt: string; resolvedAt: string | null; overdue: boolean;
};

const SEV = `case a.severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end`;
const MANAGERS: Role[] = ['system_admin', 'director', 'director_artistry', 'director_revenue', 'design_ops_manager', 'design_head', 'artist_manager', 'cluster_manager', 'studio_manager', 'team_leader'];

/** The caller's prioritised queue. Artists see only their own; managers see their studios (mine=1 narrows to their role). */
export async function listActions(ctx: Ctx, q: { status?: string; mine?: boolean; studio?: string; category?: string; limit?: number }) {
  const params: unknown[] = [];
  const where: string[] = [];
  const scope = MATRIX[ctx.user.role].view ?? 'none';
  if (!(scope === 'all' || ctx.user.studioCodes.includes('*'))) {
    if (scope === 'cluster') where.push(`s.cluster_id = any($${params.push(ctx.user.clusterIds)})`);
    else if (scope === 'studio' || scope === 'own') where.push(`a.studio_code = any($${params.push(ctx.user.studioCodes)})`);
    else where.push('false');
  }
  if (ctx.user.role === 'artist') where.push(`(a.owner_user = $${params.push(ctx.user.id)} or a.artist_id in (select id from artists where user_id = $${params.length}))`, `a.category not in ('revenue_gap','recovery','high_value_risk')`);
  else if (!MANAGERS.includes(ctx.user.role)) where.push(`a.owner_role = $${params.push(ctx.user.role)}`);
  else if (q.mine) where.push(`(a.owner_role = $${params.push(ctx.user.role)} or a.owner_user = $${params.push(ctx.user.id)})`);
  if (q.status === 'closed') where.push(`a.status in ('resolved','dismissed','auto_resolved')`);
  else if (q.status) where.push(`a.status = $${params.push(q.status)}`);
  else where.push(`a.status in ('open','in_progress')`);
  if (q.studio) where.push(`a.studio_code = $${params.push(q.studio)}`);
  if (q.category) where.push(`a.category = $${params.push(q.category)}`);
  const showMoney = can(ctx.user, 'view_financials');
  const rows = await ctx.db.query<ActionRow>(
    `select a.id, a.category, a.severity, a.owner_role as "ownerRole", a.owner_user as "ownerUser", a.studio_code as "studioCode", a.design_id as "designId", a.appointment_id as "appointmentId",
            a.artist_id as "artistId", a.title, a.next_action as "nextAction", a.due_at as "dueAt", a.evidence, a.operational_impact as "operationalImpact", a.revenue_impact as "revenueImpact",
            a.status, a.resolution, a.data_source as "dataSource", a.created_at as "createdAt", a.resolved_at as "resolvedAt", (a.due_at < now() and a.status in ('open','in_progress')) as overdue
       from actions a join studios s on s.code = a.studio_code where ${where.join(' and ') || 'true'}
      order by ${SEV}, a.due_at nulls last, a.created_at limit ${Math.min(q.limit ?? 100, 300)}`,
    params,
  );
  return rows.map((r) => ({ ...r, categoryLabel: CATEGORIES[r.category as keyof typeof CATEGORIES] ?? r.category, revenueImpact: showMoney && r.revenueImpact !== null ? Number(r.revenueImpact) : null }));
}

export async function getAction(ctx: Ctx, id: string) {
  const list = await listActions(ctx, { status: undefined, limit: 300 }).then(async (open) => (open.find((a) => a.id === id) ? open : listActions(ctx, { status: 'closed', limit: 300 })));
  const a = list.find((x) => x.id === id);
  if (!a) throw notFound('Action not found.');
  const history = await ctx.db.query(`select h.event, h.note, h.at, u.name as "by" from action_history h left join users u on u.id = h.by_user where h.action_id = $1 order by h.id`, [id]);
  return { ...a, history };
}

export async function updateAction(ctx: Ctx, id: string, input: { status?: string; note?: string; ownerUser?: string }) {
  const a = (await ctx.db.query<{ id: string; studio_code: string; owner_user: string | null; artist_id: string | null; status: string }>(`select id, studio_code, owner_user, artist_id, status from actions where id = $1`, [id]))[0];
  if (!a) throw notFound('Action not found.');
  const own = a.owner_user === ctx.user.id || (!!a.artist_id && (await ctx.db.query(`select 1 from artists where id = $1 and user_id = $2`, [a.artist_id, ctx.user.id])).length > 0);
  if (!own) {
    try {
      assertCan(ctx.user, 'edit', { studioCode: a.studio_code });
    } catch {
      throw notFound('Action not found.');
    }
  }
  if (input.ownerUser !== undefined) {
    if (!MANAGERS.includes(ctx.user.role)) throw new HttpError(403, 'Only managers can reassign actions.');
    const u = (await ctx.db.query<{ id: string; studio_codes: string[] }>(`select id, studio_codes from users where id = $1 and active`, [input.ownerUser]))[0];
    if (!u || !(u.studio_codes.includes('*') || u.studio_codes.includes(a.studio_code))) throw badRequest('Choose an active person who works in this studio.');
    await ctx.db.query(`update actions set owner_user = $2, updated_at = now() where id = $1`, [id, u.id]);
    await ctx.db.query(`insert into action_history(action_id, event, by_user, note) values ($1,'reassigned',$2,$3)`, [id, ctx.user.id, input.note ?? null]);
  }
  if (input.status !== undefined) {
    if (!['in_progress', 'resolved', 'dismissed', 'open'].includes(input.status)) throw badRequest('Status must be open, in_progress, resolved or dismissed.');
    if ((input.status === 'resolved' || input.status === 'dismissed') && !input.note?.trim()) throw badRequest('Say what was done (or why it is not needed).');
    if (input.status === 'dismissed' && ctx.user.role === 'artist') throw new HttpError(403, 'Only managers can dismiss actions.');
    const closing = input.status === 'resolved' || input.status === 'dismissed';
    await ctx.db.query(`update actions set status = $2, resolution = $3, resolved_at = case when $4 then now() else null end, updated_at = now() where id = $1`, [id, input.status, closing ? input.note!.trim() : null, closing]);
    await ctx.db.query(`insert into action_history(action_id, event, by_user, note) values ($1,$2,$3,$4)`, [id, input.status === 'in_progress' ? 'started' : input.status, ctx.user.id, input.note ?? null]);
  }
  await audit(ctx, 'action.update', id, 'ok', { status: input.status, reassigned: input.ownerUser !== undefined });
  return { ok: true };
}

/** Accountability: how fast and how reliably actions are closed, by category (managers only). */
export async function actionStats(ctx: Ctx, q: { days?: number }) {
  if (!MANAGERS.includes(ctx.user.role)) throw new HttpError(403, 'Managers only.');
  const all = await listActions(ctx, { status: undefined, limit: 300 });
  const closed = await listActions(ctx, { status: 'closed', limit: 300 });
  const since = Date.now() - (q.days ?? 30) * 86_400_000;
  const recent = closed.filter((a) => Date.parse(String(a.resolvedAt)) >= since);
  const onTime = recent.filter((a) => !a.dueAt || Date.parse(String(a.resolvedAt)) <= Date.parse(String(a.dueAt)));
  const hours = recent.map((a) => (Date.parse(String(a.resolvedAt)) - Date.parse(String(a.createdAt))) / 3_600_000).sort((a, b) => a - b);
  return {
    open: all.length,
    overdue: all.filter((a) => a.overdue).length,
    bySeverity: Object.fromEntries(['critical', 'high', 'medium', 'low'].map((s) => [s, all.filter((a) => a.severity === s).length])),
    byCategory: Object.entries(CATEGORIES).map(([k, label]) => ({ category: k, label, open: all.filter((a) => a.category === k).length })).filter((c) => c.open),
    closedInPeriod: recent.length,
    closedOnTimePct: recent.length ? Math.round((onTime.length / recent.length) * 100) : null,
    medianHoursToClose: hours.length ? Math.round(hours[Math.floor(hours.length / 2)] * 10) / 10 : null,
    autoResolved: recent.filter((a) => a.status === 'auto_resolved').length,
  };
}
