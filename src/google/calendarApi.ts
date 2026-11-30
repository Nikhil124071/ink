import { ChatApiError } from './chatApi';

export type CalEvent = {
  id: string;
  summary?: string;
  location?: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  eventType?: string;
};

/** Your own events for the next `days` days, soonest first. */
export async function listUpcomingEvents(token: string, days = 7): Promise<CalEvent[]> {
  const now = new Date();
  const q = new URLSearchParams({
    timeMin: now.toISOString(),
    timeMax: new Date(now.getTime() + days * 864e5).toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '50',
  });
  const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok) throw new ChatApiError(res.status, body?.error?.message ?? res.statusText);
  return body.items ?? [];
}
