import { useEffect, useState } from 'react';
import { listMessages, listSpaces, type ChatMessage, type ChatSpace } from './chatApi';
import { isAuthError, useGoogleChat } from './GoogleChatProvider';

import { assessReply } from '../core/sla';

/**
 * Urgency uses the shared SLA engine (src/core/sla.ts): 2 WORKING hours without a human
 * reply = breach (red), 1 working hour = warning (orange). Working hours are
 * 10:00–21:30 IST, Sundays off, so a message sent at 9 PM is not "late" by morning.
 */
const MAX_SPACES = 40;
const REFRESH_MS = 60_000;

export type InboxItem = {
  space: ChatSpace;
  last?: ChatMessage;
  /** Last message came from another person, so someone on the team owes a reply. */
  waiting: boolean;
  waitingMin: number;
  /** Working minutes the sender has waited (counts only studio hours). */
  waitingWorkingMin: number;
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
          const sla = waiting && last ? assessReply(last.createTime, undefined, now) : undefined;
          return {
            space,
            last,
            waiting,
            waitingMin,
            waitingWorkingMin: sla?.waitingWorkingMin ?? 0,
            status: !sla ? 'ok' : sla.status === 'breached' ? 'urgent' : 'due',
          };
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
