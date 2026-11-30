/** OAuth client ID of the "Aliens Intelligence" Google Cloud app (public, not a secret). */
export const GOOGLE_CLIENT_ID =
  process.env.GOOGLE_CLIENT_ID ?? '281462450638-autvfl8tdvr52ki0j78kpg9k9r1i0bpe.apps.googleusercontent.com';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Checks the caller's Google access token was issued to this app. The Google app is
 * "Internal", so only people in the studio's Workspace can get such a token.
 */
export async function requireStaff(req: Request): Promise<{ token: string; userId: string; email?: string }> {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Sign in with Google first.');
  const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
  if (!res.ok) throw new HttpError(401, 'Your Google sign-in has expired. Sign in again.');
  const info = (await res.json()) as { aud?: string; azp?: string; sub?: string; email?: string };
  if (info.aud !== GOOGLE_CLIENT_ID && info.azp !== GOOGLE_CLIENT_ID) throw new HttpError(403, 'This sign-in is not for this app.');
  if (!info.sub) throw new HttpError(401, 'Sign in again.');
  return { token, userId: `users/${info.sub}`, email: info.email };
}

export async function google<T>(token: string, url: string): Promise<T> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status === 401 ? 401 : 502, body?.error?.message ?? `Google returned ${res.status}`);
  return body as T;
}

export function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

export function handleError(e: unknown) {
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  console.error(e);
  return json({ error: 'Something went wrong on the server.' }, 500);
}
