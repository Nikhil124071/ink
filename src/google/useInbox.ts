import { useEffect, useState } from 'react';
import { listMessages, listSpaces, type ChatMessage, type ChatSpace } from './chatApi';
import { isAuthError, useGoogleChat } from './GoogleChatProvider';

/** Same rule as the design: a client waiting 2 hours without a human reply is urgent. */
export const URGENT_AFTER_MIN = 120;
const MAX_SPACES = 40;
const REFRESH_MS = 60_000;

export type InboxItem = {
  space: ChatSpace;
  last?: ChatMessage;
  /** Last message came from another person, so someone on the team owes a reply. */
  waiting: boolean;
  waitingMin: number;
  status: 'urgent' | 'due' | 'ok';
};

export function useInbox() {
  const { token, me, disconnect } = useGoogleChat();
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setItems(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const spaces = (await listSpaces(token)).slice(0, MAX_SPACES);
        const lasts = await Promise.all(spaces.map((s) => listMessages(token, s.name, 1).then((m) => m[0], () => undefined)));
        const now = Date.now();
        const next = spaces.map((space, i): InboxItem => {
          const last = lasts[i];
          const fromOther = !!last && last.sender?.type === 'HUMAN' && !!me && last.sender.name !== me;
          const waitingMin = last ? Math.max(0, Math.round((now - new Date(last.createTime).getTime()) / 60000)) : 0;
          const waiting = fromOther;
          return { space, last, waiting, waitingMin, status: !waiting ? 'ok' : waitingMin >= URGENT_AFTER_MIN ? 'urgent' : 'due' };
        });
        const rank = { urgent: 0, due: 1, ok: 2 } as const;
        next.sort((a, b) => rank[a.status] - rank[b.status] || (b.last?.createTime ?? '').localeCompare(a.last?.createTime ?? ''));
        if (!cancelled) {
          setItems(next);
          setError(null);
        }
      } catch (e) {
        if (isAuthError(e)) disconnect();
        else if (!cancelled) setError((e as Error).message);
      }
    };
    load();
    const id = setInterval(() => document.visibilityState === 'visible' && load(), REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [token, me, disconnect]);

  return { items, error, needReply: items?.filter((i) => i.waiting).length ?? null };
}

export function formatWait(min: number) {
  if (min < 1) return 'now';
  if (min < 60) return `${min}m`;
  if (min < 24 * 60) return `${Math.floor(min / 60)}h ${min % 60}m`;
  return `${Math.floor(min / 1440)}d`;
}
