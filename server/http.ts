/**
 * Request plumbing shared by every API endpoint: who is calling, error mapping,
 * rate limiting and JSON responses. Error bodies never include stack traces or PII.
 */
import type { Role, User } from '../src/core/domain';
import { ForbiddenError } from '../src/core/permissions';
import { getDb, isProduction, type Db } from './db';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export const badRequest = (m: string) => new HttpError(400, m);
export const notFound = (m = 'Not found') => new HttpError(404, m);

export type Ctx = { db: Db; user: User; now: Date; req: Request };

const GOOGLE_CLIENT_ID =
  process.env.GOOGLE_CLIENT_ID ?? '281462450638-autvfl8tdvr52ki0j78kpg9k9r1i0bpe.apps.googleusercontent.com';

type TokenInfo = { aud?: string; azp?: string; email?: string; email_verified?: string | boolean; exp?: string };
const tokenCache = new Map<string, { email: string; until: number }>();

/** Verifies a Google access token was issued to THIS app and returns the signed-in email. */
export async function verifyGoogleToken(token: string): Promise<string> {
  const hit = tokenCache.get(token);
  if (hit && hit.until > Date.now()) return hit.email;
  const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
  if (!res.ok) throw new HttpError(401, 'Your Google sign-in has expired. Sign in again.');
  const info = (await res.json()) as TokenInfo;
  if (info.aud !== GOOGLE_CLIENT_ID && info.azp !== GOOGLE_CLIENT_ID) throw new HttpError(403, 'This sign-in is not for this app.');
  if (!info.email || String(info.email_verified) !== 'true') throw new HttpError(403, 'Your Google email is not verified.');
  const until = Math.min(Date.now() + 5 * 60_000, Number(info.exp ?? 0) * 1000 || Date.now() + 60_000);
  tokenCache.set(token, { email: info.email.toLowerCase(), until });
  if (tokenCache.size > 5000) tokenCache.clear();
  return info.email.toLowerCase();
}

/**
 * Resolves the caller to an active user in the users table.
 * Development only: `x-dev-user: <email>` picks a simulated persona. Never honoured in production.
 */
export async function resolveUser(req: Request, db: Db): Promise<User> {
  let email: string | undefined;
  const dev = req.headers.get('x-dev-user');
  if (dev && !isProduction() && process.env.ALLOW_DEV_USERS !== 'false') email = dev.toLowerCase();
  else {
    const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) throw new HttpError(401, 'Sign in with Google first.');
    email = await verifyGoogleToken(token);
  }
  const rows = await db.query<{ id: string; email: string; name: string; role: Role; studio_codes: string[]; cluster_ids: string[]; active: boolean }>(
    `select id, email, name, role, studio_codes, cluster_ids, active from users where lower(email) = $1`,
    [email],
  );
  const u = rows[0];
  if (!u) throw new HttpError(403, 'Your account is not registered in Aliens Intelligence. Ask an administrator to add you.');
  if (!u.active) throw new HttpError(403, 'Your access has been revoked.');
  return { id: u.id, email: u.email, name: u.name, role: u.role, studioCodes: u.studio_codes, clusterIds: u.cluster_ids, active: u.active };
}

/**
 * Distributed rate limit: one counter row per key per minute in the shared database, so every
 * serverless instance sees the same count (R4; replaces the per-instance memory map).
 * The upsert is atomic, so concurrent requests cannot both slip under the limit.
 */
export async function rateLimit(db: Db, key: string, limit = 120, now = new Date()) {
  const window = new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString();
  const r = await db.query<{ hits: number }>(
    `insert into rate_limits(key, window_start, hits) values ($1, $2, 1)
     on conflict (key, window_start) do update set hits = rate_limits.hits + 1 returning hits`,
    [key, window],
  );
  if (Math.random() < 0.01) await db.query(`delete from rate_limits where window_start < now() - interval '10 minutes'`).catch(() => undefined);
  if ((r[0]?.hits ?? 0) > limit) throw new HttpError(429, 'Too many requests. Wait a minute and try again.');
}

export function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

export function errorResponse(e: unknown) {
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  if (e instanceof ForbiddenError) return json({ error: 'You do not have permission for this.' }, 403);
  const status = (e as { status?: number })?.status;
  if (status === 503) return json({ error: (e as Error).message }, 503);
  console.error('[api]', (e as Error)?.name, (e as Error)?.message?.slice(0, 200));
  return json({ error: 'Something went wrong on the server.' }, 500);
}

/** Wraps an endpoint: database, caller, rate limit, errors. */
export function endpoint(fn: (ctx: Ctx) => Promise<Response>, opts: { db?: Db } = {}) {
  return async (req: Request) => {
    try {
      const db = opts.db ?? (await getDb());
      const user = await resolveUser(req, db);
      await rateLimit(db, `user:${user.id}`);
      return await fn({ db, user, now: new Date(), req });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

/** Writes one audit row. Never include message text, contact details or secrets in `detail`. */
export async function audit(ctx: Pick<Ctx, 'db' | 'user'>, action: string, target: string, result: 'ok' | 'denied' | 'error', detail?: Record<string, unknown>) {
  await ctx.db.query(`insert into audit_log(user_id, role, action, target, result, detail) values ($1,$2,$3,$4,$5,$6)`, [
    ctx.user.id,
    ctx.user.role,
    action,
    target,
    result,
    detail ? JSON.stringify(detail) : null,
  ]);
}
