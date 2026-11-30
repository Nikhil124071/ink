/**
 * Notification delivery (§13, §41). Each notification is addressed to a ROLE in a studio and
 * delivered:
 *   - in the app (Alerts) — always, needs no extra permission;
 *   - to the studio's staff-only Google Chat space through an incoming webhook, when configured
 *     (CHAT_WEBHOOKS = {"BLR":"https://chat.googleapis.com/v1/spaces/.../messages?key=...&token=..."}).
 *     A webhook can only post into that one space: no OAuth, no access to client spaces.
 * Failed webhook posts are retried with back-off (1, 5, 15, 60 minutes), then marked failed.
 * dedupe_key makes every alert unique; the same breach never notifies twice.
 */
import type { Db } from './db';

const BACKOFF_MIN = [1, 5, 15, 60];
export type Transport = (studioCode: string | null, text: string) => Promise<'sent' | 'skipped'>;

export function webhookTransport(env = process.env): Transport {
  let hooks: Record<string, string> = {};
  try {
    hooks = JSON.parse(env.CHAT_WEBHOOKS ?? '{}');
  } catch {
    hooks = {};
  }
  return async (studio, text) => {
    const url = (studio && hooks[studio]) || hooks['*'];
    if (!url) return 'skipped';
    if (!/^https:\/\/chat\.googleapis\.com\/v1\/spaces\/[\w-]+\/messages\?/.test(url)) throw new Error('Webhook is not a Google Chat incoming webhook.');
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ text }) });
    if (!res.ok) throw new Error(`Chat webhook ${res.status}`);
    return 'sent';
  };
}

const ROLE_WORDS: Record<string, string> = {
  artist: 'Artist',
  studio_manager: 'Studio Manager',
  design_ops_manager: 'Design Ops',
  cluster_manager: 'Cluster Manager',
  team_leader: 'Team Leader',
  lead_designer: 'Lead Designer',
};

/** Queues one alert per role (deduplicated). Message text never contains client chat content. */
export async function queueAlert(db: Db, a: { designId: string; studioCode: string; kind: string; roles: string[]; message: string; dedupe: string; escalationId?: number }) {
  for (const role of a.roles)
    await db.query(
      `insert into notifications(channel, kind, design_id, studio_code, to_role, message, dedupe_key, status, escalation_id)
       values ('in_app', $1, $2, $3, $4, $5, $6, 'queued', $7) on conflict (dedupe_key) do nothing`,
      [a.kind, a.designId, a.studioCode, role, a.message, `${a.dedupe}:${role}`, a.escalationId ?? null],
    );
}

/**
 * Delivers due alerts in batches of 100 until none are due or the time budget is used (R8: a burst of
 * thousands clears in one scheduled run instead of one batch per run). Failures back off and are retried later.
 */
export async function dispatch(db: Db, transport: Transport = webhookTransport(), now = new Date(), budgetMs = 20_000) {
  const started = Date.now();
  let total = 0;
  let sent = 0;
  let failed = 0;
  for (;;) {
    const due = await db.query<{ id: number; studio_code: string | null; to_role: string | null; message: string | null; attempts: number }>(
      `select id, studio_code, to_role, message, attempts from notifications where status = 'queued' and next_try_at <= $1 order by id limit 100`,
      [now.toISOString()],
    );
    if (!due.length) break;
    total += due.length;
    for (const n of due) {
      try {
        const text = `*${ROLE_WORDS[n.to_role ?? ''] ?? 'Team'}:* ${n.message ?? ''}`;
        const r = await transport(n.studio_code, text);
        await db.query(`update notifications set status = 'sent', sent_at = $2, channel = $3, attempts = attempts + 1, last_error = null where id = $1`, [n.id, now.toISOString(), r === 'sent' ? 'chat' : 'in_app']);
        sent++;
      } catch (e) {
        const attempts = n.attempts + 1;
        const final = attempts > BACKOFF_MIN.length;
        await db.query(`update notifications set attempts = $2, status = $3, next_try_at = $4, last_error = $5 where id = $1`, [
          n.id, attempts, final ? 'failed' : 'queued', new Date(now.getTime() + (BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)] ?? 60) * 60_000).toISOString(), (e as Error).message.slice(0, 300),
        ]);
        failed++;
      }
    }
    if (Date.now() - started > budgetMs) break;
  }
  return { due: total, sent, failed, remaining: (await db.query<{ n: number }>(`select count(*)::int n from notifications where status = 'queued' and next_try_at <= $1`, [now.toISOString()]))[0].n };
}
