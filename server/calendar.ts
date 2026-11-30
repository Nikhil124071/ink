/**
 * Appointment → calendar synchronisation (R5), migrated from the old ADI calendar tests C1–C16.
 *
 * Design: the appointment registry is the source of truth. sync() compares what each
 * appointment SHOULD look like on the calendar with what we last wrote (calendar_links) and
 * makes the minimum change: create, update, move (artist/calendar changed) or delete. It is
 * idempotent and safe to repeat (C5): before creating it searches the calendar for an event
 * already tagged with the appointment id, so a crash between "create" and "save link" cannot
 * produce a duplicate. Every write is logged (calendar_sync_log).
 *
 * Safety (C16): writes go only to the configured TEST calendar unless the owner has approved
 * writing to operational calendars (CALENDAR_WRITE_APPROVED=true). Live Zoho stays off; the
 * Zoho side is the simulator only (C4, C15).
 */
import { createHash, randomBytes } from 'node:crypto';
import { isProduction, type Db } from './db';

export type CalEvent = { id: string; summary: string; start: string; end: string; status: string; appointmentId: string | null };
export type CalendarAdapter = {
  provider: 'google' | 'sim';
  list(calendarId: string, from: string, to: string): Promise<CalEvent[]>;
  create(calendarId: string, e: Omit<CalEvent, 'id'>): Promise<string>;
  update(calendarId: string, id: string, e: Omit<CalEvent, 'id'>): Promise<void>;
  remove(calendarId: string, id: string): Promise<void>;
};

// ── Simulated calendar (development and tests) ──────────────────────────────

export function simCalendar(db: Db): CalendarAdapter {
  const iso = (v: unknown) => new Date(v as string).toISOString();
  return {
    provider: 'sim',
    async list(cal, from, to) {
      const rows = await db.query<{ event_id: string; summary: string; starts_at: string; ends_at: string; status: string; appointment_ref: string | null }>(
        `select event_id, summary, starts_at, ends_at, status, appointment_ref from sim_calendar_events where calendar_id = $1 and starts_at < $3 and ends_at > $2 order by starts_at`,
        [cal, from, to],
      );
      return rows.map((r) => ({ id: r.event_id, summary: r.summary, start: iso(r.starts_at), end: iso(r.ends_at), status: r.status, appointmentId: r.appointment_ref }));
    },
    async create(cal, e) {
      const id = `sim_${randomBytes(6).toString('hex')}`;
      await db.query(`insert into sim_calendar_events(calendar_id, event_id, summary, starts_at, ends_at, status, appointment_ref) values ($1,$2,$3,$4,$5,$6,$7)`, [cal, id, e.summary, e.start, e.end, e.status, e.appointmentId]);
      return id;
    },
    async update(cal, id, e) {
      const r = await db.query(`update sim_calendar_events set summary = $3, starts_at = $4, ends_at = $5, status = $6 where calendar_id = $1 and event_id = $2 returning event_id`, [cal, id, e.summary, e.start, e.end, e.status]);
      if (!r.length) throw Object.assign(new Error('Event not found'), { status: 404 });
    },
    async remove(cal, id) {
      await db.query(`delete from sim_calendar_events where calendar_id = $1 and event_id = $2`, [cal, id]);
    },
  };
}

// ── Google Calendar (REST). Not exercised against a live calendar until the owner provides one. ──

export function googleCalendar(getToken: () => Promise<string>, fetcher: typeof fetch = fetch): CalendarAdapter {
  const base = 'https://www.googleapis.com/calendar/v3/calendars';
  const req = async (url: string, init: RequestInit = {}) => {
    const res = await fetcher(url, { ...init, headers: { authorization: `Bearer ${await getToken()}`, 'content-type': 'application/json', ...(init.headers ?? {}) } });
    if (res.status === 404 || res.status === 410) throw Object.assign(new Error('Event not found'), { status: 404 });
    if (!res.ok) throw Object.assign(new Error(`Google Calendar ${res.status}`), { status: res.status });
    return res.status === 204 ? null : res.json();
  };
  const body = (e: Omit<CalEvent, 'id'>) =>
    JSON.stringify({
      summary: e.summary,
      start: { dateTime: e.start },
      end: { dateTime: e.end },
      status: e.status === 'tentative' ? 'tentative' : 'confirmed',
      transparency: 'opaque',
      extendedProperties: { private: { adiAppointmentId: e.appointmentId ?? '' } },
    });
  return {
    provider: 'google',
    async list(cal, from, to) {
      const out: CalEvent[] = [];
      let page: string | undefined;
      do {
        const u = new URL(`${base}/${encodeURIComponent(cal)}/events`);
        u.searchParams.set('timeMin', from);
        u.searchParams.set('timeMax', to);
        u.searchParams.set('singleEvents', 'true');
        u.searchParams.set('maxResults', '250');
        if (page) u.searchParams.set('pageToken', page);
        const r = (await req(u.toString())) as { items?: { id: string; summary?: string; status?: string; start?: { dateTime?: string }; end?: { dateTime?: string }; extendedProperties?: { private?: Record<string, string> } }[]; nextPageToken?: string };
        for (const i of r.items ?? [])
          if (i.status !== 'cancelled' && i.start?.dateTime && i.end?.dateTime)
            out.push({ id: i.id, summary: i.summary ?? '', start: new Date(i.start.dateTime).toISOString(), end: new Date(i.end.dateTime).toISOString(), status: i.status ?? 'confirmed', appointmentId: i.extendedProperties?.private?.adiAppointmentId || null });
        page = r.nextPageToken;
      } while (page);
      return out;
    },
    async create(cal, e) {
      return ((await req(`${base}/${encodeURIComponent(cal)}/events`, { method: 'POST', body: body(e) })) as { id: string }).id;
    },
    async update(cal, id, e) {
      await req(`${base}/${encodeURIComponent(cal)}/events/${encodeURIComponent(id)}`, { method: 'PUT', body: body(e) });
    },
    async remove(cal, id) {
      try {
        await req(`${base}/${encodeURIComponent(cal)}/events/${encodeURIComponent(id)}`, { method: 'DELETE' });
      } catch (e) {
        if ((e as { status?: number }).status !== 404) throw e; // already gone is fine
      }
    },
  };
}

// ── Configuration and the C16 guard ─────────────────────────────────────────

export type CalendarConfig = { testCalendarId: string; writeApproved: boolean };
export const calendarConfig = (env: NodeJS.ProcessEnv = process.env): CalendarConfig => ({
  testCalendarId: env.CALENDAR_TEST_ID ?? 'adi-test-calendar',
  writeApproved: env.CALENDAR_WRITE_APPROVED === 'true',
});

/** The calendar an appointment belongs on: the artist's, then the studio's, then the test calendar. */
async function targetCalendar(db: Db, artistId: string, studioCode: string, cfg: CalendarConfig) {
  if (!cfg.writeApproved) return cfg.testCalendarId; // C16: only the dedicated test calendar
  const r = (await db.query<{ a: string | null; s: string | null }>(`select a.calendar_id as a, s.calendar_id as s from artists a, studios s where a.id = $1 and s.code = $2`, [artistId, studioCode]))[0];
  return r?.a ?? r?.s ?? cfg.testCalendarId;
}

// ── Desired state ───────────────────────────────────────────────────────────

type Appt = { id: string; state: string; starts_at: string; ends_at: string; artist_id: string; artist_name: string; station: string | null; studio_code: string; design_id: string; expected_revenue: string; data_source: string };
const desiredState = (s: string) => (s === 'reserved' || s === 'pending_confirmation' ? 'tentative' : s === 'confirmed' ? 'confirmed' : s === 'completed' ? 'completed' : 'removed');
const summaryOf = (a: Appt) => `${a.state === 'confirmed' || a.state === 'completed' ? '' : '[Hold] '}${a.design_id} · ${a.artist_name}${a.station ? ` · ${a.station}` : ''} (${a.id})`; // no client name or contact on calendars
const hashOf = (a: Appt, cal: string) => createHash('sha256').update([desiredState(a.state), new Date(a.starts_at).toISOString(), new Date(a.ends_at).toISOString(), a.artist_id, a.station ?? '', cal].join('|')).digest('hex').slice(0, 16);

async function log(db: Db, row: { appointmentId: string | null; provider: string; calendarId: string; op: string; externalId?: string | null; result: string; detail?: string }) {
  await db.query(`insert into calendar_sync_log(appointment_id, provider, calendar_id, op, external_id, result, detail) values ($1,$2,$3,$4,$5,$6,$7)`, [
    row.appointmentId, row.provider, row.calendarId, row.op, row.externalId ?? null, row.result, row.detail?.slice(0, 300) ?? null,
  ]);
}

/** Brings one appointment's calendar event in line with the registry. Idempotent. */
export async function syncAppointment(db: Db, cal: CalendarAdapter, id: string, cfg = calendarConfig()) {
  const a = (await db.query<Appt>(
    `select ap.id, ap.state::text, ap.starts_at, ap.ends_at, ap.artist_id, ar.name as artist_name, ap.station, ap.studio_code, ap.design_id, ap.expected_revenue::text, ap.data_source::text
       from appointments ap join artists ar on ar.id = ap.artist_id where ap.id = $1`,
    [id],
  ))[0];
  if (!a) return { op: 'skipped' as const };
  const link = (await db.query<{ calendar_id: string; external_id: string | null; synced_hash: string | null; synced_state: string | null }>(`select calendar_id, external_id, synced_hash, synced_state from calendar_links where appointment_id = $1 and provider = $2`, [id, cal.provider]))[0];
  const want = desiredState(a.state);
  const calendarId = await targetCalendar(db, a.artist_id, a.studio_code, cfg);
  const hash = hashOf(a, calendarId);
  const ev = { summary: summaryOf(a), start: new Date(a.starts_at).toISOString(), end: new Date(a.ends_at).toISOString(), status: want === 'tentative' ? 'tentative' : 'confirmed', appointmentId: a.id };
  const save = (externalId: string | null, state: string, calId = calendarId) =>
    db.query(
      `insert into calendar_links(appointment_id, provider, calendar_id, external_id, synced_state, synced_hash, synced_at, attempts, last_error) values ($1,$2,$3,$4,$5,$6,now(),0,null)
       on conflict (appointment_id, provider) do update set calendar_id = $3, external_id = $4, synced_state = $5, synced_hash = $6, synced_at = now(), attempts = 0, last_error = null`,
      [id, cal.provider, calId, externalId, state, hash],
    );
  let op: 'none' | 'create' | 'update' | 'move' | 'delete' = 'none';
  try {
    if (want === 'removed') {
      if (link?.external_id) {
        await cal.remove(link.calendar_id, link.external_id); // C10, C11
        op = 'delete';
        await log(db, { appointmentId: id, provider: cal.provider, calendarId: link.calendar_id, op, externalId: link.external_id, result: 'ok', detail: a.state });
      }
      if (!link || link.synced_state !== 'removed') await save(null, 'removed', link?.calendar_id ?? calendarId);
    } else if (link?.external_id && link.synced_hash === hash) {
      op = 'none'; // C5: nothing changed
    } else if (link?.external_id && link.calendar_id !== calendarId) {
      await cal.remove(link.calendar_id, link.external_id); // C9: artist moved to another calendar
      const nid = await cal.create(calendarId, ev);
      op = 'move';
      await save(nid, want);
      await log(db, { appointmentId: id, provider: cal.provider, calendarId, op, externalId: nid, result: 'ok', detail: `from ${link.calendar_id}` });
    } else if (link?.external_id) {
      try {
        await cal.update(calendarId, link.external_id, ev); // C7, C9 (same calendar)
        op = 'update';
        await save(link.external_id, want);
      } catch (e) {
        if ((e as { status?: number }).status !== 404) throw e;
        const nid = await cal.create(calendarId, ev); // deleted by hand on the calendar: recreate
        op = 'create';
        await save(nid, want);
      }
      await log(db, { appointmentId: id, provider: cal.provider, calendarId, op, externalId: link.external_id, result: 'ok' });
    } else {
      // C5: look for an event already tagged with this appointment before creating one.
      const existing = (await cal.list(calendarId, ev.start, ev.end)).find((x) => x.appointmentId === id);
      const nid = existing ? existing.id : await cal.create(calendarId, ev); // C1, C2
      if (existing) await cal.update(calendarId, existing.id, ev);
      op = existing ? 'update' : 'create';
      await save(nid, want); // C3: external id stored
      await log(db, { appointmentId: id, provider: cal.provider, calendarId, op, externalId: nid, result: 'ok', detail: existing ? 'adopted existing tagged event' : undefined });
    }
    await zohoSimAppointment(db, a); // C4, C15
    return { op };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    await db.query(
      `insert into calendar_links(appointment_id, provider, calendar_id, attempts, last_error) values ($1,$2,$3,1,$4)
       on conflict (appointment_id, provider) do update set attempts = calendar_links.attempts + 1, last_error = $4`,
      [id, cal.provider, calendarId, msg],
    );
    await log(db, { appointmentId: id, provider: cal.provider, calendarId, op: 'sync', result: 'error', detail: msg });
    return { op: 'error' as const, error: msg };
  }
}

/** C4/C15: mirror the appointment to the Zoho SIMULATOR (never live Zoho). */
async function zohoSimAppointment(db: Db, a: Appt) {
  const status = { reserved: 'Tentative', pending_confirmation: 'Tentative', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', rescheduled: 'Rescheduled', expired: 'Expired' }[a.state] ?? a.state;
  await db.query(
    `insert into zoho_sim_records(module, external_id, payload, modified_at) values ('Appointments', $1, $2, now())
     on conflict (module, external_id) do update set payload = $2, modified_at = now() where zoho_sim_records.payload->>'status' is distinct from $3`,
    [a.id, JSON.stringify({ status, adi_design_id: a.design_id, artist_id: a.artist_id, starts_at: new Date(a.starts_at).toISOString(), amount: a.state === 'completed' ? Number(a.expected_revenue) : null }), status],
  );
}

/**
 * Syncs every appointment whose calendar link is missing, stale or failed (outbox by comparison).
 * Runs from the scheduled job and after each booking change; a failure is retried next run.
 */
export async function syncPending(db: Db, cal: CalendarAdapter, cfg = calendarConfig(), limit = 200) {
  const due = await db.query<{ id: string }>(
    `select ap.id from appointments ap left join calendar_links l on l.appointment_id = ap.id and l.provider = $1
      where ap.updated_at > now() - interval '120 days'
        and (l.appointment_id is null or l.last_error is not null or l.synced_at < ap.updated_at
             or (l.synced_state = 'removed') <> (ap.state not in ('reserved','pending_confirmation','confirmed','completed')))
        and coalesce(l.attempts, 0) < 8
      order by ap.updated_at limit $2`,
    [cal.provider, limit],
  );
  const out = { checked: due.length, create: 0, update: 0, move: 0, delete: 0, none: 0, error: 0, skipped: 0 };
  for (const r of due) {
    const res = await syncAppointment(db, cal, r.id, cfg);
    out[res.op as keyof typeof out]++;
  }
  return out;
}

/** C6: is the artist already busy on their calendar (an event we did not create) in this slot? */
export async function externalConflict(db: Db, cal: CalendarAdapter, artistId: string, studioCode: string, start: string, end: string, cfg = calendarConfig()) {
  const calendarId = await targetCalendar(db, artistId, studioCode, cfg);
  const events = await cal.list(calendarId, start, end);
  const name = (await db.query<{ name: string }>(`select name from artists where id = $1`, [artistId]))[0]?.name ?? artistId;
  // An event blocks when it is not one of ours, and (on a shared test calendar) names this artist or is a manual busy block.
  const ours = new Set((await db.query<{ external_id: string }>(`select external_id from calendar_links where provider = $1 and external_id is not null`, [cal.provider])).map((r) => r.external_id));
  const hit = events.find((e) => !ours.has(e.id) && !e.appointmentId && (calendarId !== cfg.testCalendarId || e.summary.includes(name) || /busy/i.test(e.summary)));
  if (hit) await log(db, { appointmentId: null, provider: cal.provider, calendarId, op: 'conflict_check', externalId: hit.id, result: 'ok', detail: `blocked by "${hit.summary}"` });
  return hit ? { summary: hit.summary } : null;
}

/** C12–C14: compare calendar and registry in a window; optionally repair. */
export async function reconcileCalendar(db: Db, cal: CalendarAdapter, opts: { from: string; to: string; repair?: boolean }, cfg = calendarConfig()) {
  const calendars = cfg.writeApproved
    ? [...new Set([cfg.testCalendarId, ...(await db.query<{ c: string }>(`select distinct calendar_id as c from calendar_links where provider = $1`, [cal.provider])).map((r) => r.c)])]
    : [cfg.testCalendarId];
  const orphan: { calendarId: string; eventId: string; appointmentId: string }[] = [];
  const missing: string[] = [];
  const tagged = new Map<string, { calendarId: string; eventId: string }>();
  for (const c of calendars)
    for (const e of await cal.list(c, opts.from, opts.to)) {
      if (!e.appointmentId) continue; // not ours
      const a = (await db.query<{ state: string }>(`select state::text from appointments where id = $1`, [e.appointmentId]))[0];
      if (!a || desiredState(a.state) === 'removed' || tagged.has(e.appointmentId)) orphan.push({ calendarId: c, eventId: e.id, appointmentId: e.appointmentId });
      else tagged.set(e.appointmentId, { calendarId: c, eventId: e.id });
    }
  const should = await db.query<{ id: string }>(`select id from appointments where state in ('reserved','pending_confirmation','confirmed','completed') and starts_at < $2 and ends_at > $1`, [opts.from, opts.to]);
  for (const s of should) if (!tagged.has(s.id)) missing.push(s.id);
  if (opts.repair) {
    for (const o of orphan) {
      await cal.remove(o.calendarId, o.eventId);
      await log(db, { appointmentId: o.appointmentId, provider: cal.provider, calendarId: o.calendarId, op: 'reconcile_delete', externalId: o.eventId, result: 'ok' });
    }
    for (const m of missing) {
      await db.query(`update calendar_links set external_id = null, synced_hash = null where appointment_id = $1 and provider = $2`, [m, cal.provider]);
      await syncAppointment(db, cal, m, cfg);
      await log(db, { appointmentId: m, provider: cal.provider, calendarId: cfg.testCalendarId, op: 'reconcile_create', result: 'ok' });
    }
  }
  return { calendars, orphan: orphan.map((o) => o.appointmentId), missing, repaired: !!opts.repair };
}

/** The adapter for this environment: the simulator unless a Google token source is configured. */
export function calendarAdapter(db: Db, env: NodeJS.ProcessEnv = process.env, getToken?: () => Promise<string>): CalendarAdapter | null {
  const mode = env.CALENDAR_MODE ?? (isProduction() ? 'off' : 'sim');
  if (mode === 'google' && getToken) return googleCalendar(getToken);
  if (mode === 'sim') return simCalendar(db);
  return null; // production without a configured calendar: registry only
}
