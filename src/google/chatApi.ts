/**
 * Thin client for the Google Chat REST API (user authentication).
 * Docs: https://developers.google.com/workspace/chat/api/reference/rest
 */

const BASE = 'https://chat.googleapis.com/v1';

export type ChatUser = { name: string; displayName?: string; type?: 'HUMAN' | 'BOT' };

export type ChatSpace = {
  name: string; // "spaces/AAAA..."
  displayName?: string;
  spaceType?: 'SPACE' | 'GROUP_CHAT' | 'DIRECT_MESSAGE';
  lastActiveTime?: string;
  membershipCount?: { joinedDirectHumanUserCount?: number; joinedGroupCount?: number };
  externalUserAllowed?: boolean;
};

export type ChatMessage = {
  name: string;
  sender?: ChatUser;
  createTime: string;
  text?: string;
  formattedText?: string;
  attachment?: { contentName?: string; contentType?: string }[];
};

export class ChatApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path.startsWith('http') ? path : `${BASE}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init?.headers },
  });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      msg = body?.error?.message ?? msg;
    } catch {
      /* not JSON */
    }
    throw new ChatApiError(res.status, msg);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export async function listSpaces(token: string): Promise<ChatSpace[]> {
  const spaces: ChatSpace[] = [];
  let pageToken = '';
  do {
    const q = new URLSearchParams({ pageSize: '100', filter: 'spaceType = "SPACE" OR spaceType = "GROUP_CHAT"' });
    if (pageToken) q.set('pageToken', pageToken);
    const r = await call<{ spaces?: ChatSpace[]; nextPageToken?: string }>(token, `spaces?${q}`);
    spaces.push(...(r.spaces ?? []));
    pageToken = r.nextPageToken ?? '';
  } while (pageToken && spaces.length < 500);
  return spaces.sort((a, b) => (b.lastActiveTime ?? '').localeCompare(a.lastActiveTime ?? ''));
}

export function getSpace(token: string, space: string): Promise<ChatSpace> {
  return call(token, space);
}

/** Latest messages in a space, oldest first. */
export async function listMessages(token: string, space: string, pageSize = 50): Promise<ChatMessage[]> {
  const q = new URLSearchParams({ pageSize: String(pageSize), orderBy: 'createTime desc', showDeleted: 'false' });
  const r = await call<{ messages?: ChatMessage[] }>(token, `${space}/messages?${q}`);
  return (r.messages ?? []).reverse();
}

export function sendMessage(token: string, space: string, text: string): Promise<ChatMessage> {
  return call(token, `${space}/messages`, { method: 'POST', body: JSON.stringify({ text }) });
}

/**
 * Creates a named space and adds people to it (e.g. the artist, studio manager and client).
 * Adding people outside your Workspace domain requires external chat to be allowed by your admin.
 */
export function createSpace(token: string, displayName: string, memberEmails: string[], myEmail?: string | null): Promise<ChatSpace> {
  const myDomain = myEmail?.split('@')[1]?.toLowerCase();
  const external = memberEmails.some((e) => !myDomain || e.split('@')[1]?.toLowerCase() !== myDomain);
  return call(token, 'spaces:setup', {
    method: 'POST',
    body: JSON.stringify({
      space: { spaceType: 'SPACE', displayName, externalUserAllowed: external || undefined },
      memberships: memberEmails.map((email) => ({ member: { name: `users/${email}`, type: 'HUMAN' } })),
    }),
  });
}

/** The signed-in user's Chat id (`users/{account id}`) and email. */
export async function getMe(token: string): Promise<{ id: string; email: string | null }> {
  const r = await call<{ sub: string; email?: string }>(token, 'https://openidconnect.googleapis.com/v1/userinfo');
  return { id: `users/${r.sub}`, email: r.email ?? null };
}

export function spaceUrl(space: string) {
  return `https://chat.google.com/room/${space.replace('spaces/', '')}`;
}
