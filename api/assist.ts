import { assist } from '../server/ai/gateway';
import type { Turn } from '../server/ai/types';
import { google, handleError, HttpError, json, requireStaff } from './_lib/google';

/**
 * POST /api/assist  { space: "spaces/..." }
 * Reads a Google Chat space's recent messages (as the signed-in staff member) and returns
 * the client's mood and three reply drafts through the provider-independent AI gateway.
 * Real client chats go to an AI provider only when AI_REAL_DATA_APPROVED=true.
 */

type ChatMessage = { name: string; sender?: { name?: string; type?: string }; createTime: string; text?: string; attachment?: unknown[] };

// Same space + same latest message = same answer: avoid paying twice.
const cache = new Map<string, { at: number; body: unknown }>();

export async function POST(req: Request) {
  try {
    const { token, userId } = await requireStaff(req);
    const { space } = (await req.json().catch(() => ({}))) as { space?: string };
    if (!space || !/^spaces\/[\w-]+$/.test(space)) throw new HttpError(400, 'Missing or invalid space.');

    const q = new URLSearchParams({ pageSize: '30', orderBy: 'createTime desc' });
    const { messages = [] } = await google<{ messages?: ChatMessage[] }>(token, `https://chat.googleapis.com/v1/${space}/messages?${q}`);
    if (!messages.length) return json({ mood: null, drafts: [], provider: 'none' });

    const key = `${space}|${messages[0].name}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < 30 * 60_000) return json(hit.body);

    // Identity stays out of the prompt: only roles, times and text.
    const turns: Turn[] = messages.reverse().map((m) => ({
      who: m.sender?.type === 'BOT' ? 'app' : m.sender?.name === userId ? 'artist' : 'client',
      at: m.createTime,
      text: (m.text ?? '').slice(0, 2000) || (m.attachment?.length ? '[sent a file]' : ''),
    }));

    const out = await assist(turns, { realClientData: true, purpose: 'chat_assist' });
    const body = { mood: out.mood, drafts: out.drafts, provider: out.provider, model: out.model, note: out.note ?? null };
    cache.set(key, { at: Date.now(), body });
    if (cache.size > 2000) cache.clear();
    return json(body);
  } catch (e) {
    return handleError(e);
  }
}
