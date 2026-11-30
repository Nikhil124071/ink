/**
 * Scheduled Chat monitoring run. Called by a scheduler (Supabase pg_cron, Vercel Cron or
 * GitHub Actions) with `Authorization: Bearer <CRON_SECRET>`. Never callable by browsers.
 */
import { timingSafeEqual } from 'node:crypto';
import { getDb } from '../../server/db';
import { googleClassifier, googleFetchPage, googleListMembers, monitorConfigured } from '../../server/chat/googleServiceAuth';
import { runChatSync } from '../../server/chat/sync';

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET ?? '';
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!secret || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) return json({ error: 'Forbidden' }, 403);
  if (!monitorConfigured()) return json({ error: 'Chat monitoring is not configured (GOOGLE_SA_KEY, CHAT_MONITOR_EMAIL).' }, 503);
  const db = await getDb();
  // Join tracking only with the membership scope granted; app posting of the welcome is not enabled (staff send it).
  return json(await runChatSync(db, googleFetchPage, googleClassifier(), { listMembers: process.env.CHAT_MEMBERSHIP_SCOPE === 'true' ? googleListMembers : undefined }));
}
export const POST = GET;
