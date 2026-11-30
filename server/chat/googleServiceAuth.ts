/**
 * Server-side Google access for background monitoring, without any person's browser token.
 * A service account with domain-wide delegation acts as ONE dedicated monitor account
 * (CHAT_MONITOR_EMAIL) that is a member of every design space. Scopes are read-only.
 *
 *   GOOGLE_SA_KEY        the service account JSON key (server secret, Vercel env only)
 *   CHAT_MONITOR_EMAIL   e.g. adi-monitor@yourdomain
 */
import { createSign } from 'node:crypto';
import type { Classify, FetchPage, ListMembers } from './sync';

const BASE_SCOPES = ['https://www.googleapis.com/auth/chat.messages.readonly', 'https://www.googleapis.com/auth/chat.spaces.readonly', 'https://www.googleapis.com/auth/directory.readonly'];
/**
 * Join tracking needs a 4th read-only scope. It is requested ONLY when CHAT_MEMBERSHIP_SCOPE=true,
 * i.e. after the administrator has added it to the delegation; requesting an ungranted scope would
 * make Google refuse the whole token and stop all monitoring.
 */
export const scopes = (env = process.env) => [...BASE_SCOPES, ...(env.CHAT_MEMBERSHIP_SCOPE === 'true' ? ['https://www.googleapis.com/auth/chat.memberships.readonly'] : [])];
let cached: { token: string; until: number } | null = null;

export function monitorConfigured(env = process.env) {
  return !!env.GOOGLE_SA_KEY && !!env.CHAT_MONITOR_EMAIL;
}

async function accessToken(env = process.env): Promise<string> {
  if (cached && cached.until > Date.now() + 60_000) return cached.token;
  const key = JSON.parse(env.GOOGLE_SA_KEY!) as { client_email: string; private_key: string };
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: key.client_email, sub: env.CHAT_MONITOR_EMAIL, scope: scopes(env).join(' '), aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = createSign('RSA-SHA256').update(unsigned).sign(key.private_key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  const body = (await res.json()) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !body.access_token) throw new Error(`Monitor sign-in failed: ${body.error_description ?? res.status}`);
  cached = { token: body.access_token, until: Date.now() + (body.expires_in ?? 3600) * 1000 };
  return cached.token;
}

export const googleFetchPage: FetchPage = async (space, { after, pageToken }) => {
  const q = new URLSearchParams({ pageSize: '100', orderBy: 'createTime asc' });
  if (after) q.set('filter', `createTime > "${after}"`);
  if (pageToken) q.set('pageToken', pageToken);
  const res = await fetch(`https://chat.googleapis.com/v1/${space}/messages?${q}`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
  const body = (await res.json()) as { messages?: { name: string; createTime: string; sender?: { name?: string; type?: string } }[]; nextPageToken?: string; error?: { message?: string } };
  if (!res.ok) throw new Error(`Chat ${res.status}: ${body.error?.message ?? ''}`);
  // Only what the SLA needs leaves this function: names, times, senders. No text.
  return { messages: (body.messages ?? []).map((m) => ({ name: m.name, createTime: m.createTime, sender: m.sender })), nextPageToken: body.nextPageToken };
};

/** Staff = a profile in the Workspace directory; anyone else in a design space is the client. */
export function googleClassifier(): Classify {
  const memo = new Map<string, 'staff' | 'client'>();
  return async (chatUserId) => {
    const hit = memo.get(chatUserId);
    if (hit) return hit;
    const res = await fetch(`https://people.googleapis.com/v1/${chatUserId.replace('users/', 'people/')}?personFields=emailAddresses&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE`, {
      headers: { Authorization: `Bearer ${await accessToken()}` },
    });
    const kind = res.ok ? 'staff' : 'client';
    memo.set(chatUserId, kind);
    return kind;
  };
}

/** Members of a space with join times (needs CHAT_MEMBERSHIP_SCOPE=true). */
export const googleListMembers: ListMembers = async (space) => {
  const out: { member: string; createTime: string; type?: string }[] = [];
  let page: string | undefined;
  do {
    const q = new URLSearchParams({ pageSize: '100' });
    if (page) q.set('pageToken', page);
    const res = await fetch(`https://chat.googleapis.com/v1/${space}/members?${q}`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
    const body = (await res.json()) as { memberships?: { createTime: string; member?: { name?: string; type?: string } }[]; nextPageToken?: string; error?: { message?: string } };
    if (!res.ok) throw new Error(`Chat members ${res.status}: ${body.error?.message ?? ''}`);
    for (const m of body.memberships ?? []) if (m.member?.name) out.push({ member: m.member.name, createTime: m.createTime, type: m.member.type === 'BOT' ? 'BOT' : 'HUMAN' });
    page = body.nextPageToken;
  } while (page);
  return out;
};
