/** Scheduled: delivers queued alerts (in-app + studio staff Chat webhooks), expires booking holds, syncs calendars and refreshes the Action Centre. */
import { timingSafeEqual } from 'node:crypto';
import { getDb } from '../../server/db';
import { dispatch } from '../../server/notify';
import { expireHolds } from '../../server/appointments';
import { refreshActions } from '../../server/actions';
import { calendarAdapter, syncPending } from '../../server/calendar';
import { runScheduledReports } from '../../server/reports';
import { runRetention } from '../../server/retention';

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET ?? '';
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!secret || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) return json({ error: 'Forbidden' }, 403);
  const db = await getDb();
  const cal = calendarAdapter(db);
  return json({ holds: await expireHolds(db), calendar: cal ? await syncPending(db, cal) : 'off', notifications: await dispatch(db), actions: await refreshActions(db), reports: await runScheduledReports(db), retention: await runRetention(db) });
}
export const POST = GET;
