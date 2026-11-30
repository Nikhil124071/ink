/**
 * Appointment registry (§24, §25), migrated from the old ADI Appointments module.
 * Behaviour mirrors the old Live_Tests A1–A18 and calendar tests; see tests/appointments.test.ts.
 *
 * States: reserved (tentative hold) → pending_confirmation → confirmed → completed
 *         reserved / pending → expired (hold elapsed) · any active → cancelled · confirmed/reserved → rescheduled (new record)
 */
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Complexity, Role, Weekday } from '../src/core/domain';
import { assertCan } from '../src/core/permissions';
import { addDays, earliestFeasibleDate, reversePlan, weekdayOf } from '../src/core/reversePlan';
import type { Db } from './db';
import { audit, badRequest, HttpError, notFound, type Ctx } from './http';
import { scheduleAftercare } from './journey';
import { calendarAdapter, externalConflict, syncAppointment } from './calendar';

/** Best effort: mirror the change to the calendar now; if it fails, the scheduled job retries. */
async function afterChange(db: Db, id: string) {
  const cal = calendarAdapter(db);
  if (!cal) return;
  try {
    await syncAppointment(db, cal, id);
  } catch {
    /* recorded in calendar_links by syncAppointment; retried by syncPending */
  }
}

const ACTIVE = ['reserved', 'pending_confirmation', 'confirmed'];
/** Roles allowed to cancel a CONFIRMED appointment (old rule A13: not the Studio Manager). */
const CAN_CANCEL_CONFIRMED: Role[] = ['cluster_manager', 'design_ops_manager', 'director', 'director_revenue', 'system_admin'];
export const SESSION_HOURS: Record<Complexity, number> = { small: 2, medium: 3, large: 5, complex: 6 };
const DEFAULT_HOLD_HOURS = 24;

const ist = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`);
const istDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const istTime = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(11, 16);

export const Slot = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD.'),
  start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Start time must be HH:MM.'),
  end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'End time must be HH:MM.'),
});

type Row = {
  id: string;
  studio_code: string;
  cluster_id: string | null;
  artist_id: string;
  station: string | null;
  design_id: string;
  starts_at: string;
  ends_at: string;
  expected_revenue: string;
  state: string;
  hold_until: string | null;
  version: number;
  data_source: string;
};

function present(r: Row) {
  const s = new Date(r.starts_at);
  const e = new Date(r.ends_at);
  return {
    id: r.id,
    studioCode: r.studio_code,
    artistId: r.artist_id,
    station: r.station,
    designId: r.design_id,
    date: istDate(s),
    start: istTime(s),
    end: istTime(e),
    expectedRevenue: Number(r.expected_revenue),
    state: r.state,
    holdUntil: r.hold_until ? new Date(r.hold_until).toISOString() : null,
    dataSource: r.data_source,
  };
}

async function load(ctx: Ctx, id: string) {
  const r = (await ctx.db.query<Row>(`select a.*, s.cluster_id from appointments a join studios s on s.code = a.studio_code where a.id = $1`, [id]))[0];
  if (!r) throw notFound('Appointment not found.');
  try {
    assertCan(ctx.user, 'view', { studioCode: r.studio_code, clusterId: r.cluster_id ?? undefined });
  } catch {
    throw notFound('Appointment not found.');
  }
  return r;
}

function validateSlot(slot: z.infer<typeof Slot>, now: Date) {
  const s = ist(slot.date, slot.start);
  const e = ist(slot.date, slot.end);
  if (Number.isNaN(s.getTime()) || istDate(s) !== slot.date) throw badRequest('That date does not exist.');
  if (!(e > s)) throw badRequest('End time must be after the start time.');
  if (s < now) throw badRequest('That time has already passed.');
  return { s, e };
}

async function artistWorks(db: Db, artistId: string, date: string) {
  const a = (await db.query<{ weekly_off: Weekday[]; studio_code: string; active: boolean }>(`select weekly_off, studio_code, active from artists where id = $1`, [artistId]))[0];
  if (!a?.active) throw badRequest('Unknown or inactive artist.');
  if (a.weekly_off.includes(weekdayOf(date))) throw badRequest(`That is the artist's weekly off (${weekdayOf(date)}).`);
  const leave = await db.query(`select 1 from leave where artist_id = $1 and $2::date between from_day and to_day`, [artistId, date]);
  if (leave.length) throw badRequest('The artist is on leave that day.');
  return a;
}

function overlapMessage(e: unknown, slot: { date: string }, artistId: string, station?: string | null) {
  const err = e as { message?: string; code?: string; constraint_name?: string };
  const m = `${err.constraint_name ?? ''} ${err.message ?? ''}`;
  if (m.includes('no_artist_overlap')) return new HttpError(409, `This slot is no longer free: artist overlap ${artistId} ${slot.date}.`);
  if (m.includes('no_station_overlap')) return new HttpError(409, `This slot is no longer free: station overlap ${station} ${slot.date}.`);
  // 23P01 exclusion violation, 40P01 deadlock, 40001 serialization: another booking won the race.
  if (['23P01', '40P01', '40001'].includes(err.code ?? '')) return new HttpError(409, `This slot is no longer free (${slot.date}). Pick another time.`);
  return null;
}

async function createTasks(db: Db, apptId: string, designId: string, artistId: string, date: string) {
  const a = (await db.query<{ weekly_off: Weekday[] }>(`select weekly_off from artists where id = $1`, [artistId]))[0];
  const hol = (await db.query<{ day: string }>(`select to_char(day,'YYYY-MM-DD') as day from holidays`)).map((h) => h.day);
  // Steps the design has already passed are recorded as done, never as overdue work.
  const stage = (await db.query<{ stage: string }>(`select stage from designs where id = $1`, [designId]))[0]?.stage ?? '';
  const passed: Record<string, string[]> = {
    approved: ['Draft', 'Quality review', 'Client presentation', 'Revision', 'Final approval'],
    appointment_confirmed: ['Draft', 'Quality review', 'Client presentation', 'Revision', 'Final approval'],
    first_draft_shared: ['Draft', 'Quality review', 'Client presentation'],
    client_feedback: ['Draft', 'Quality review', 'Client presentation'],
    revision: ['Draft', 'Quality review', 'Client presentation'],
  };
  for (const t of reversePlan(date, a.weekly_off, hol))
    await db.query(`insert into design_tasks(appointment_id, design_id, step, due, mandatory, owner_role, state) values ($1,$2,$3,$4,$5,$6,$7)`, [
      apptId, designId, t.step, t.due, t.mandatory, t.owner, (passed[stage] ?? []).includes(t.step) ? 'done' : 'open',
    ]);
}
const cancelTasks = (db: Db, apptId: string) => db.query(`update design_tasks set state = 'cancelled', updated_at = now() where appointment_id = $1 and state = 'open'`, [apptId]);

async function history(db: Db, apptId: string, action: string, from: string | null, to: string | null, by: string | null, detail?: string) {
  await db.query(`insert into appointment_history(appointment_id, action, from_state, to_state, by_user, detail) values ($1,$2,$3,$4,$5,$6)`, [apptId, action, from, to, by, detail ?? null]);
}

/** Releases holds whose time has passed (old apExpiryTick). Safe to run any time. */
export async function expireHolds(db: Db, now = new Date()) {
  const rows = await db.query<{ id: string; state: string }>(
    `update appointments set state = 'expired', updated_at = now() where state in ('reserved','pending_confirmation') and hold_until < $1 returning id, 'reserved' as state`,
    [now.toISOString()],
  );
  for (const r of rows) {
    await cancelTasks(db, r.id);
    await history(db, r.id, 'expire', 'reserved', 'expired', null, 'Reservation expired');
    await afterChange(db, r.id); // C11: the calendar hold is released too
  }
  return { expired: rows.length };
}

const Reserve = Slot.extend({
  designId: z.string().min(3),
  artistId: z.string().min(2),
  station: z.string().max(20).optional(),
  holdHours: z.number().min(0.01).max(168).optional(),
  idempotencyKey: z.string().min(8).max(100),
});

export async function reserve(ctx: Ctx, input: unknown) {
  const p = Reserve.safeParse(input);
  if (!p.success) throw badRequest(p.error.issues.map((i) => i.message).join(' '));
  const b = p.data;
  const existing = (await ctx.db.query<Row>(`select a.*, null as cluster_id from appointments a where idempotency_key = $1`, [b.idempotencyKey]))[0];
  if (existing) return { created: false, appointment: present(existing) }; // A2: retry with the same key
  const { s, e } = validateSlot(b, ctx.now); // A6–A8
  const design = (await ctx.db.query<{ studio_code: string; cluster_id: string | null; client_id: string; tattoo_value: string; data_source: string; archived_at: string | null }>(
    `select d.studio_code, s.cluster_id, d.client_id, d.tattoo_value, d.data_source, d.archived_at from designs d join studios s on s.code = d.studio_code where d.id = $1`,
    [b.designId],
  ))[0];
  if (!design || design.archived_at) throw notFound('Design not found.');
  try {
    assertCan(ctx.user, 'view', { studioCode: design.studio_code, clusterId: design.cluster_id ?? undefined, ownerIds: [] });
  } catch {
    throw notFound('Design not found.');
  }
  assertCan(ctx.user, 'assign', { studioCode: design.studio_code, clusterId: design.cluster_id ?? undefined });
  await artistWorks(ctx.db, b.artistId, b.date);
  await expireHolds(ctx.db, ctx.now); // A17: an elapsed hold never blocks a new reservation
  const cal = calendarAdapter(ctx.db);
  if (cal) {
    const busy = await externalConflict(ctx.db, cal, b.artistId, design.studio_code, s.toISOString(), e.toISOString()); // C6
    if (busy) throw new HttpError(409, `The artist's calendar already has an event in that time (${busy.summary}).`);
  }

  const id = `APT-${istDate(ctx.now).slice(2).replace(/-/g, '')}-${randomBytes(3).toString('hex').toUpperCase()}`;
  try {
    await ctx.db.tx(async (t) => {
      await t.query(
        `insert into appointments(id, idempotency_key, studio_code, artist_id, station, design_id, client_id, starts_at, ends_at, expected_revenue, state, hold_until, created_by, data_source)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'reserved',$11,$12,$13)`,
        [id, b.idempotencyKey, design.studio_code, b.artistId, b.station ?? null, b.designId, design.client_id, s.toISOString(), e.toISOString(),
          Number(design.tattoo_value), new Date(ctx.now.getTime() + (b.holdHours ?? DEFAULT_HOLD_HOURS) * 3_600_000).toISOString(), ctx.user.id, design.data_source],
      );
      await history(t, id, 'reserve', null, 'reserved', ctx.user.id);
      await createTasks(t, id, b.designId, b.artistId, b.date); // A12a
    });
  } catch (err) {
    const again = (await ctx.db.query<Row>(`select a.*, null as cluster_id from appointments a where idempotency_key = $1`, [b.idempotencyKey]))[0];
    if (again) return { created: false, appointment: present(again) };
    throw overlapMessage(err, b, b.artistId, b.station) ?? err; // A3, A4
  }
  await audit(ctx, 'appointment.reserve', id, 'ok');
  await afterChange(ctx.db, id);
  return { created: true, appointment: present((await ctx.db.query<Row>(`select a.*, null as cluster_id from appointments a where id = $1`, [id]))[0]) };
}

async function transition(ctx: Ctx, id: string, from: string[], to: string, action: string, extra: (t: Db, r: Row) => Promise<void> = async () => {}, detail?: string) {
  const r = await load(ctx, id);
  assertCan(ctx.user, 'assign', { studioCode: r.studio_code, clusterId: r.cluster_id ?? undefined });
  await expireHolds(ctx.db, ctx.now);
  const fresh = (await ctx.db.query<Row>(`select a.*, null as cluster_id from appointments a where id = $1`, [id]))[0];
  if (!from.includes(fresh.state)) throw badRequest(`An appointment cannot go from ${fresh.state.replace(/_/g, ' ')} to ${to.replace(/_/g, ' ')}.`); // A10
  await ctx.db.tx(async (t) => {
    const n = await t.query(`update appointments set state = $2, version = version + 1, updated_at = now() where id = $1 and state = $3 returning id`, [id, to, fresh.state]);
    if (!n.length) throw new HttpError(409, 'The appointment changed a moment ago. Refresh and try again.');
    await history(t, id, action, fresh.state, to, ctx.user.id, detail);
    await extra(t, fresh);
  });
  await audit(ctx, `appointment.${action}`, id, 'ok');
  await afterChange(ctx.db, id);
  return present((await ctx.db.query<Row>(`select a.*, null as cluster_id from appointments a where id = $1`, [id]))[0]);
}

export const requestConfirmation = (ctx: Ctx, id: string) =>
  transition(ctx, id, ['reserved'], 'pending_confirmation', 'request_confirmation', (t) => t.query(`update appointments set confirmation_requested_at = now() where id = $1`, [id]).then(() => {}));

/** A12: confirmed only after a confirmation request AND written evidence (client reply, payment note). */
export function confirm(ctx: Ctx, id: string, evidence?: string) {
  if (!evidence?.trim()) throw badRequest('Add the evidence of the client confirming (their reply or the payment note).');
  return transition(ctx, id, ['pending_confirmation'], 'confirmed', 'confirm', async (t, r) => {
    await t.query(`update appointments set confirmation_evidence = $2, hold_until = null where id = $1`, [id, evidence.trim()]);
    const moved = await t.query(`update designs set tattoo_date = $2::date, stage = 'appointment_confirmed', stage_since = now() where id = $1 and stage = 'approved' returning id`, [r.design_id, istDate(new Date(r.starts_at))]);
    if (!moved.length) await t.query(`update designs set tattoo_date = $2::date where id = $1`, [r.design_id, istDate(new Date(r.starts_at))]);
    else await t.query(`insert into stage_history(design_id, from_stage, to_stage, by_user, reason) values ($1,'approved','appointment_confirmed',$2,$3)`, [r.design_id, ctx.user.id, `Appointment ${id} confirmed`]);
  }, evidence.trim().slice(0, 200));
}

export async function cancel(ctx: Ctx, id: string, reason?: string) {
  if (!reason?.trim()) throw badRequest('Give a reason for cancelling.');
  const r = await load(ctx, id);
  if (r.state === 'confirmed' && !CAN_CANCEL_CONFIRMED.includes(ctx.user.role)) throw new HttpError(403, 'A confirmed appointment can only be cancelled by a Cluster Manager or above.'); // A13
  return transition(ctx, id, ACTIVE, 'cancelled', 'cancel', async (t) => {
    await t.query(`update appointments set cancel_reason = $2 where id = $1`, [id, reason.trim()]);
    await cancelTasks(t, id); // A13a, A14
  }, reason.trim());
}

export async function complete(ctx: Ctx, id: string) {
  return transition(ctx, id, ['confirmed'], 'completed', 'complete', async (t, r) => {
    const prev = (await t.query<{ stage: string }>(`select stage from designs where id = $1`, [r.design_id]))[0]?.stage;
    const moved = await t.query(`update designs set stage = 'tattoo_completed', stage_since = now() where id = $1 and stage in ('appointment_confirmed','approved') returning id`, [r.design_id]);
    if (moved.length) await t.query(`insert into stage_history(design_id, from_stage, to_stage, by_user, reason) values ($1,$2,'tattoo_completed',$3,$4)`, [r.design_id, prev, ctx.user.id, `Appointment ${id} completed`]);
    await t.query(`update design_tasks set state = 'done', updated_at = now() where appointment_id = $1 and state = 'open'`, [id]);
    await scheduleAftercare(t, r.design_id, istDate(ctx.now)); // Day 0 / 7 / 45 / 60
  });
}

/** A11: rescheduling creates a NEW record; the old one is marked rescheduled and its tasks cancelled. */
export async function reschedule(ctx: Ctx, id: string, input: unknown) {
  const p = Slot.extend({ artistId: z.string().optional(), station: z.string().optional(), idempotencyKey: z.string().min(8) }).safeParse(input);
  if (!p.success) throw badRequest(p.error.issues.map((i) => i.message).join(' '));
  const r = await load(ctx, id);
  if (!['reserved', 'pending_confirmation', 'confirmed'].includes(r.state)) throw badRequest('Only an active appointment can be rescheduled.');
  // Release the old slot first, so the new one may overlap it.
  await transition(ctx, id, ['reserved', 'pending_confirmation', 'confirmed'], 'rescheduled', 'reschedule', (t) => cancelTasks(t, id).then(() => {}));
  try {
    const res = await reserve(ctx, { designId: r.design_id, artistId: p.data.artistId ?? r.artist_id, station: p.data.station ?? r.station ?? undefined, date: p.data.date, start: p.data.start, end: p.data.end, idempotencyKey: p.data.idempotencyKey });
    await ctx.db.query(`update appointments set rescheduled_to = $2 where id = $1`, [id, res.appointment.id]);
    return res.appointment;
  } catch (e) {
    // New slot failed: put the old appointment back as it was.
    await ctx.db.query(`update appointments set state = $2, updated_at = now() where id = $1`, [id, r.state]);
    await afterChange(ctx.db, id);
    await ctx.db.query(`update design_tasks set state = 'open' where appointment_id = $1 and state = 'cancelled'`, [id]);
    await history(ctx.db, id, 'reschedule_reverted', 'rescheduled', r.state, ctx.user.id);
    throw e;
  }
}

/** C9: give the appointment to another artist (same time). Overlap and schedule rules still apply. */
export async function reassign(ctx: Ctx, id: string, input: { artistId?: string; reason?: string }) {
  const r = await load(ctx, id);
  assertCan(ctx.user, 'assign', { studioCode: r.studio_code, clusterId: r.cluster_id ?? undefined });
  if (!ACTIVE.includes(r.state)) throw badRequest('Only an active appointment can be reassigned.');
  if (!input.artistId || input.artistId === r.artist_id) throw badRequest('Choose a different artist.');
  if (!input.reason?.trim()) throw badRequest('Give a reason for the change of artist.');
  const date = istDate(new Date(r.starts_at));
  await artistWorks(ctx.db, input.artistId, date);
  const cal = calendarAdapter(ctx.db);
  if (cal) {
    const busy = await externalConflict(ctx.db, cal, input.artistId, r.studio_code, new Date(r.starts_at).toISOString(), new Date(r.ends_at).toISOString());
    if (busy) throw new HttpError(409, `The new artist's calendar already has an event in that time (${busy.summary}).`);
  }
  try {
    await ctx.db.tx(async (t) => {
      await t.query(`update appointments set artist_id = $2, version = version + 1, updated_at = now() where id = $1`, [id, input.artistId]);
      await history(t, id, 'reassign', r.state, r.state, ctx.user.id, `${r.artist_id} → ${input.artistId}: ${input.reason!.trim().slice(0, 150)}`);
    });
  } catch (err) {
    throw overlapMessage(err, { date }, input.artistId) ?? err;
  }
  await audit(ctx, 'appointment.reassign', id, 'ok', { from: r.artist_id, to: input.artistId });
  await afterChange(ctx.db, id);
  return present((await ctx.db.query<Row>(`select a.*, null as cluster_id from appointments a where id = $1`, [id]))[0]);
}

export async function listAppointments(ctx: Ctx, q: { studio?: string; from?: string; to?: string; designId?: string; artistId?: string }) {
  const params: unknown[] = [];
  const where: string[] = [];
  if (q.designId) where.push(`a.design_id = $${params.push(q.designId)}`);
  if (q.artistId) where.push(`a.artist_id = $${params.push(q.artistId)}`);
  if (q.studio) where.push(`a.studio_code = $${params.push(q.studio)}`);
  if (q.from) where.push(`a.starts_at >= $${params.push(ist(q.from, '00:00').toISOString())}`);
  if (q.to) where.push(`a.starts_at < $${params.push(ist(addDays(q.to, 1), '00:00').toISOString())}`);
  const rows = await ctx.db.query<Row>(
    `select a.*, s.cluster_id from appointments a join studios s on s.code = a.studio_code ${where.length ? `where ${where.join(' and ')}` : ''} order by a.starts_at limit 500`,
    params,
  );
  return rows
    .filter((r) => {
      try {
        assertCan(ctx.user, 'view', { studioCode: r.studio_code, clusterId: r.cluster_id ?? undefined });
        return true;
      } catch {
        return false;
      }
    })
    .map(present);
}

// ── Appointment recommendation (§24) ────────────────────────────────────────

export type SlotSuggestion = { artistId: string; artistName: string; date: string; start: string; end: string; station: string | null; score: number; reasons: string[]; warnings: string[]; tradeoff?: string; targetGap: number | null };
export type SlotPrefs = { days?: number; prefer?: 'weekday' | 'weekend' | 'morning' | 'evening'; notBefore?: string };
const MAX_TATTOO_HOURS_PER_DAY = 8; // artist rest: never plan more tattoo time than this in a day

/**
 * Suggests tattoo slots for a design: the assigned artist first, then other eligible artists
 * of the studio. Respects each artist's weekly off, leave, existing bookings, station
 * capacity, studio hours, the reverse-planning lead time, and favours days with the largest
 * revenue-target gap. Deterministic: same data, same answer.
 */
export async function recommendSlots(ctx: Ctx, designId: string, opts: SlotPrefs = {}) {
  const d = (await ctx.db.query<{ studio_code: string; cluster_id: string | null; artist_id: string | null; complexity: Complexity; stage: string; tattoo_value: string }>(
    `select d.studio_code, s.cluster_id, d.artist_id, d.complexity, d.stage, d.tattoo_value from designs d join studios s on s.code = d.studio_code where d.id = $1 and d.archived_at is null`,
    [designId],
  ))[0];
  if (!d) throw notFound('Design not found.');
  const target = { studioCode: d.studio_code, clusterId: d.cluster_id ?? undefined };
  try {
    assertCan(ctx.user, 'view', target);
  } catch {
    throw notFound('Design not found.'); // never confirm another studio's IDs exist
  }
  assertCan(ctx.user, 'assign', target);
  const hours = SESSION_HOURS[d.complexity];
  const today = istDate(ctx.now);
  const artists = await ctx.db.query<{ id: string; name: string; weekly_off: Weekday[] }>(
    `select id, name, weekly_off from artists where active and studio_code = $1 and (id = $2 or level in ('senior','expert','pro')) order by (id = $2) desc, id limit 6`,
    [d.studio_code, d.artist_id],
  );
  const stations = (await ctx.db.query<{ code: string }>(`select code from stations where studio_code = $1 and active order by code`, [d.studio_code])).map((r) => r.code);
  const until = addDays(today, opts.days ?? 21);
  const busy = await ctx.db.query<{ artist_id: string; station: string | null; starts_at: string; ends_at: string }>(
    `select artist_id, station, starts_at, ends_at from appointments where studio_code = $1 and state in ('reserved','pending_confirmation','confirmed') and starts_at < $2`,
    [d.studio_code, ist(until, '23:59').toISOString()],
  );
  const leave = await ctx.db.query<{ artist_id: string; from_day: string; to_day: string }>(`select artist_id, to_char(from_day,'YYYY-MM-DD') from_day, to_char(to_day,'YYYY-MM-DD') to_day from leave where to_day >= $1`, [today]);
  const targets = await ctx.db.query<{ day: string; target: string }>(`select to_char(day,'YYYY-MM-DD') as day, target from revenue_targets where studio_code = $1 and scenario = 'M1' and day between $2 and $3`, [d.studio_code, today, until]);
  const booked = new Map<string, number>();
  for (const b of await ctx.db.query<{ day: string; v: string }>(`select to_char(starts_at at time zone 'Asia/Kolkata','YYYY-MM-DD') as day, sum(expected_revenue)::text as v from appointments where studio_code = $1 and state in ('reserved','pending_confirmation','confirmed') group by 1`, [d.studio_code]))
    booked.set(b.day, Number(b.v));
  const gap = (day: string) => {
    const t = targets.find((x) => x.day === day);
    return t ? Number(t.target) - (booked.get(day) ?? 0) : null;
  };

  const overlaps = (aS: number, aE: number, bS: string, bE: string) => aS < Date.parse(bE) && Date.parse(bS) < aE;
  const out: SlotSuggestion[] = [];
  const designReady = ['approved', 'appointment_confirmed'].includes(d.stage);
  for (const a of artists) {
    const first = designReady ? addDays(today, 1) : earliestFeasibleDate(today, a.weekly_off);
    for (let day = first; day <= until; day = addDays(day, 1)) {
      if (opts.notBefore && day < opts.notBefore) continue; // client not available before this date
      if (a.weekly_off.includes(weekdayOf(day))) continue;
      if (leave.some((l) => l.artist_id === a.id && day >= l.from_day && day <= l.to_day)) continue;
      const dayStart = ist(day, '00:00').getTime();
      const dayEnd = dayStart + 86_400_000;
      const hoursOn = (artistId: string, from: number, to: number) => busy.filter((b) => b.artist_id === artistId && Date.parse(b.starts_at) < to && Date.parse(b.ends_at) > from).reduce((h, b) => h + (Date.parse(b.ends_at) - Date.parse(b.starts_at)) / 3_600_000, 0);
      const artistHours = hoursOn(a.id, dayStart, dayEnd);
      if (artistHours + hours > MAX_TATTOO_HOURS_PER_DAY) continue; // never overload an artist to fill a target
      const neighbours = [hoursOn(a.id, dayStart - 86_400_000, dayStart), hoursOn(a.id, dayEnd, dayEnd + 86_400_000)].filter((h) => h >= 5).length;
      const studioHours = busy.filter((b) => Date.parse(b.starts_at) < dayEnd && Date.parse(b.ends_at) > dayStart).reduce((h, b) => h + (Date.parse(b.ends_at) - Date.parse(b.starts_at)) / 3_600_000, 0);
      const studioLoad = stations.length ? studioHours / (stations.length * 11.5) : 0;
      const weekend = ['Sat', 'Sun'].includes(weekdayOf(day));
      for (const startH of opts.prefer === 'evening' ? [16, 14, 11] : [11, 14, 16]) {
        const endMin = startH * 60 + hours * 60;
        if (endMin > 21 * 60 + 30) continue;
        const start = `${String(startH).padStart(2, '0')}:00`;
        const end = `${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}`;
        const s = ist(day, start).getTime();
        const e = ist(day, end).getTime();
        if (busy.some((b) => b.artist_id === a.id && overlaps(s, e, b.starts_at, b.ends_at))) continue;
        const station = stations.length ? stations.find((st) => !busy.some((b) => b.station === st && overlaps(s, e, b.starts_at, b.ends_at))) : null;
        if (stations.length && !station) continue;
        const reasons: string[] = [];
        const warnings: string[] = [];
        let score = 100;
        if (artistHours > 0) {
          score -= 5;
          warnings.push(`Artist already has ${Math.round(artistHours * 10) / 10} h of tattoos that day`);
        }
        if (neighbours === 2) {
          score -= 10;
          warnings.push('Long sessions on both neighbouring days: little rest');
        }
        if (studioLoad >= 0.8) {
          score -= 10;
          warnings.push(`Studio stations ${Math.round(studioLoad * 100)}% booked that day`);
        }
        if (opts.prefer === 'weekend') score += weekend ? 10 : -10;
        if (opts.prefer === 'weekday') score += weekend ? -10 : 10;
        if (opts.prefer === 'morning' && startH === 11) score += 8;
        if (opts.prefer === 'evening' && startH === 16) score += 8;
        if (opts.prefer && ((opts.prefer === 'weekend' && weekend) || (opts.prefer === 'weekday' && !weekend) || (opts.prefer === 'morning' && startH === 11) || (opts.prefer === 'evening' && startH === 16))) reasons.push(`Matches the client's ${opts.prefer} preference`);
        if (a.id === d.artist_id) reasons.push('Assigned artist');
        else score -= 15;
        const wait = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
        score -= wait * 2;
        reasons.push(designReady ? `In ${wait} days` : `In ${wait} days, after the 6 planning steps`);
        const g = gap(day);
        if (g !== null) {
          if (g > 0) {
            score += Math.min(20, Math.round((g / Math.max(1, g + Number(d.tattoo_value))) * 20));
            reasons.push(`Day still ₹${Math.round(g).toLocaleString('en-IN')} short of its M1 target`);
          } else reasons.push('Day target already met');
        }
        out.push({ artistId: a.id, artistName: a.name, date: day, start, end, station: station ?? null, score: Math.max(0, score), reasons, warnings, targetGap: g });
        break; // one slot per artist per day keeps choices varied
      }
    }
  }
  out.sort((x, y) => y.score - x.score || x.date.localeCompare(y.date));
  // Explain each option against the best one: earlier/later, artist, target contribution, rest.
  const best = out[0];
  for (const o of out.slice(1, 10)) {
    const days = Math.round((Date.parse(o.date) - Date.parse(best.date)) / 86_400_000);
    const parts = [days === 0 ? 'Same day' : days > 0 ? `${days} day(s) later` : `${-days} day(s) earlier`];
    if (o.artistId !== best.artistId) parts.push(o.artistId === d.artist_id ? 'with the assigned artist' : `with ${o.artistName} instead of ${best.artistName}`);
    if ((o.targetGap ?? 0) > (best.targetGap ?? 0)) parts.push('helps a day further behind its target');
    if ((o.targetGap ?? 0) < (best.targetGap ?? 0)) parts.push('on a day already closer to its target');
    if (o.warnings.length > best.warnings.length) parts.push('more strain on the artist or studio');
    if (o.warnings.length < best.warnings.length) parts.push('less strain on the artist or studio');
    o.tradeoff = parts.join(', ') + '.';
  }
  return {
    designId,
    sessionHours: hours,
    rules: `At most ${MAX_TATTOO_HOURS_PER_DAY} tattoo hours per artist per day; weekly offs, leave, stations and studio hours respected; revenue gaps are a tie-breaker, never a reason to overload.`,
    recommended: out.slice(0, 3),
    alternatives: out.slice(3, 10),
  };
}
