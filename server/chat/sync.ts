/**
 * Registered-space Chat monitoring (§12, §13).
 *
 * Runs on the server on a schedule, never in a browser. For each design with a linked
 * Chat space it reads only messages newer than the saved checkpoint (page by page),
 * updates the design's last client / staff message times, evaluates the working-hours
 * SLA, and queues at most one escalation + notification per breach (dedupe keys).
 * Message text is read in memory only; it is never stored.
 */
import { assessReply } from '../../src/core/sla';
import type { Db } from '../db';

export type ChatMsg = { name: string; createTime: string; sender?: { name?: string; type?: string } };
export type Page = { messages: ChatMsg[]; nextPageToken?: string };
export type FetchPage = (space: string, opts: { after?: string; pageToken?: string }) => Promise<Page>;
/** Decides whether a Chat user is staff (Workspace) or the client. */
export type Classify = (chatUserId: string) => Promise<'staff' | 'client'>;

export type SpaceResult = { designId: string; newMessages: number; breached: boolean; escalated: boolean; error?: string };

export async function syncSpace(db: Db, designId: string, space: string, fetchPage: FetchPage, classify: Classify, now = new Date()): Promise<SpaceResult> {
  const state = (await db.query<{ latest_message_at: string | null; last_message_name: string | null }>(`select latest_message_at, last_message_name from chat_sync where design_id = $1`, [designId]))[0];
  const after = state?.latest_message_at ? new Date(state.latest_message_at).toISOString() : undefined;
  let pageToken: string | undefined;
  let lastClient: string | undefined;
  let lastStaff: string | undefined;
  let latest = after;
  let latestName = state?.last_message_name ?? undefined;
  let count = 0;
  const seen = new Set<string>(latestName ? [latestName] : []);

  for (let pages = 0; pages < 50; pages++) {
    const page = await fetchPage(space, { after, pageToken });
    for (const m of page.messages) {
      if (seen.has(m.name)) continue; // duplicate at the boundary or across pages
      seen.add(m.name);
      count++;
      if (!latest || m.createTime > latest) {
        latest = m.createTime;
        latestName = m.name;
      }
      if (m.sender?.type === 'BOT') continue; // AI/app replies never stop the SLA clock
      const kind = m.sender?.name ? await classify(m.sender.name) : 'client';
      if (kind === 'client') lastClient = !lastClient || m.createTime > lastClient ? m.createTime : lastClient;
      else lastStaff = !lastStaff || m.createTime > lastStaff ? m.createTime : lastStaff;
    }
    if (!page.nextPageToken) break;
    pageToken = page.nextPageToken;
  }

  const d = (await db.query<{ studio_code: string; last_client_message_at: string | null; last_artist_message_at: string | null }>(
    `update designs set
       last_client_message_at = greatest(last_client_message_at, $2::timestamptz),
       last_artist_message_at = greatest(last_artist_message_at, $3::timestamptz)
     where id = $1 returning studio_code, last_client_message_at, last_artist_message_at`,
    [designId, lastClient ?? null, lastStaff ?? null],
  ))[0];
  await db.query(
    `insert into chat_sync(design_id, space, last_synced_at, latest_message_at, last_message_name, messages_seen, status, last_error, failures)
     values ($1,$2,$3,$4,$5,$6,'ok',null,0)
     on conflict (design_id) do update set last_synced_at = $3, latest_message_at = coalesce($4, chat_sync.latest_message_at),
       last_message_name = coalesce($5, chat_sync.last_message_name), messages_seen = chat_sync.messages_seen + $6, status = 'ok', last_error = null, failures = 0`,
    [designId, space, now.toISOString(), latest ?? null, latestName ?? null, count],
  );

  const iso = (v: string | null) => (v ? new Date(v).toISOString() : undefined);
  const sla = assessReply(iso(d.last_client_message_at), iso(d.last_artist_message_at), now.getTime());
  let escalated = false;
  if (sla.status === 'breached') {
    const dedupe = `${designId}:reply_breach:${iso(d.last_client_message_at)}`;
    const inserted = await db.query<{ id: number }>(
      `insert into notifications(channel, kind, design_id, dedupe_key, status) values ('in_app','reply_breach',$1,$2,'marker') on conflict (dedupe_key) do nothing returning id`,
      [designId, dedupe],
    );
    if (inserted.length) {
      const { addWorkingMinutes } = await import('../../src/core/workingTime');
      const { ruleFor } = await import('../../src/core/sla');
      const rule = ruleFor('delayed_artist_response');
      await db.query(
        `insert into escalations(design_id, studio_code, issue, level, owner_role, response_due, resolution_due, data_source)
         values ($1,$2,'delayed_artist_response',0,$3,$4,$5,(select data_source from designs where id = $1))`,
        [designId, d.studio_code, rule.primaryOwner, addWorkingMinutes(now.getTime(), rule.responseLimitMin).toISOString(), addWorkingMinutes(now.getTime(), rule.resolutionLimitMin).toISOString()],
      );
      await db.query(`insert into sla_events(design_id, kind, waiting_on, working_minutes) values ($1,'reply_breach','artist',$2)`, [designId, sla.waitingWorkingMin]);
      const { queueAlert } = await import('../notify');
      const esc = (await db.query<{ id: number }>(`select id from escalations where design_id = $1 and issue = 'delayed_artist_response' order by id desc limit 1`, [designId]))[0];
      await queueAlert(db, {
        designId,
        studioCode: d.studio_code,
        kind: 'reply_breach',
        roles: sla.notify, // artist, studio manager, design ops — nobody else
        message: `${designId}: the client has waited ${Math.round(sla.waitingWorkingMin / 60 * 10) / 10} working hours for a reply.`,
        dedupe,
        escalationId: esc?.id,
      });
      escalated = true;
    }
  }
  return { designId, newMessages: count, breached: sla.status === 'breached', escalated };
}

/**
 * One scheduled run: every registered active space, least recently synced first, until
 * the time budget is used. The next run continues where this one stopped, so all spaces
 * are covered however many there are.
 */
export async function runChatSync(db: Db, fetchPage: FetchPage, classify: Classify, opts: { budgetMs?: number; now?: Date } = {}) {
  const started = Date.now();
  const budget = opts.budgetMs ?? 45_000;
  const due = await db.query<{ id: string; chat_space: string }>(
    `select d.id, d.chat_space from designs d left join chat_sync c on c.design_id = d.id
      where d.chat_space is not null and d.archived_at is null and d.stage not in ('closed','cancelled')
      order by c.last_synced_at nulls first limit 500`,
  );
  const results: SpaceResult[] = [];
  for (const row of due) {
    if (Date.now() - started > budget) break;
    try {
      results.push(await syncSpace(db, row.id, row.chat_space, fetchPage, classify, opts.now));
    } catch (e) {
      const msg = (e as Error).message.slice(0, 300);
      await db.query(
        `insert into chat_sync(design_id, space, status, last_error, failures, last_synced_at) values ($1,$2,'error',$3,1,now())
         on conflict (design_id) do update set status = 'error', last_error = $3, failures = chat_sync.failures + 1, last_synced_at = now()`,
        [row.id, row.chat_space, msg],
      );
      results.push({ designId: row.id, newMessages: 0, breached: false, escalated: false, error: msg });
    }
  }
  return { registered: due.length, synced: results.filter((r) => !r.error).length, failed: results.filter((r) => r.error).length, escalations: results.filter((r) => r.escalated).length };
}
