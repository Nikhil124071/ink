/**
 * Data retention (R8). Runs at most once a day from the scheduled job and records what it did.
 *
 *   audit_log             kept (append-only, never purged by the application)
 *   rate_limits           1 day
 *   notifications         180 days after sending or failure
 *   calendar_sync_log     365 days
 *   report_runs           400 days
 *   lobby_checkins        client first name / initials blanked after 30 days (counts kept)
 *   simulated calendar    events removed 30 days after they end
 * Message text from Google Chat is never stored, so there is nothing to purge for it.
 */
import type { Db } from './db';

export const RETENTION = { rateLimitsDays: 1, notificationsDays: 180, calendarLogDays: 365, reportRunsDays: 400, lobbyNameDays: 30, simCalendarDays: 30 } as const;

export async function runRetention(db: Db, now = new Date(), force = false) {
  if (!force) {
    const last = (await db.query<{ t: string | null }>(`select max(run_at)::text t from retention_runs`))[0]?.t;
    if (last && now.getTime() - new Date(last).getTime() < 20 * 3_600_000) return { skipped: 'ran in the last 20 hours' };
  }
  const n = async (sql: string, days: number) => (await db.query(sql, [new Date(now.getTime() - days * 86_400_000).toISOString()])).length;
  const detail = {
    rateLimits: await n(`delete from rate_limits where window_start < $1 returning 1`, RETENTION.rateLimitsDays),
    notifications: await n(`delete from notifications where status in ('sent','failed','marker') and created_at < $1 returning 1`, RETENTION.notificationsDays),
    calendarLog: await n(`delete from calendar_sync_log where at < $1 returning 1`, RETENTION.calendarLogDays),
    reportRuns: await n(`delete from report_runs where generated_at < $1 returning 1`, RETENTION.reportRunsDays),
    lobbyNamesBlanked: await n(`update lobby_checkins set client_label = '—' where checked_in_at < $1 and client_label <> '—' returning 1`, RETENTION.lobbyNameDays),
    simCalendar: await n(`delete from sim_calendar_events where ends_at < $1 returning 1`, RETENTION.simCalendarDays),
  };
  await db.query(`insert into retention_runs(run_at, detail) values ($1, $2::jsonb)`, [now.toISOString(), JSON.stringify(detail)]);
  return detail;
}
