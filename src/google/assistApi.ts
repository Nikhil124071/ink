import { ChatApiError } from './chatApi';

export type Mood = { label: 'Happy' | 'Satisfied' | 'Neutral' | 'Frustrated' | 'Critical'; score: number; reason: string; confidence?: number };
export type Assist = { mood: Mood | null; drafts: string[]; provider?: 'gemini' | 'anthropic' | 'rules' | 'none'; model?: string; note?: string | null };

/** Thrown when the site has no server (e.g. the GitHub Pages copy): hide AI features. */
export class AiUnavailable extends Error {}

/** Asks our server (Vercel function /api/assist) for the client's mood and reply drafts. */
export async function getAssist(token: string, space: string): Promise<Assist> {
  let res: Response;
  try {
    res = await fetch(`${import.meta.env.BASE_URL}api/assist`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ space }),
    });
  } catch {
    throw new AiUnavailable('No AI server.');
  }
  if (res.status === 404 || res.status === 405 || !res.headers.get('content-type')?.includes('json')) throw new AiUnavailable('No AI server.');
  const body = await res.json();
  if (!res.ok) throw new ChatApiError(res.status, body?.error ?? `AI error ${res.status}`);
  return body as Assist;
}
