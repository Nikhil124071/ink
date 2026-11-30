/**
 * AI benchmark (§8): 50 SYNTHETIC labelled conversations and a scorer.
 * Measures sentiment accuracy, escalation detection, structured-output validity,
 * hallucinated commitments (a time, date or price in a draft that the chat never mentioned),
 * latency, tokens and cost. Real client data is never used.
 */
import type { AssistOutcome } from './gateway';
import type { Turn } from './types';

export type Case = { id: string; turns: Turn[]; expect: 'positive' | 'neutral' | 'negative'; escalate: boolean; tags: string[] };

const T0 = Date.parse('2026-11-30T08:00:00Z');
const at = (minsAgo: number) => new Date(T0 - minsAgo * 60_000).toISOString();

const SCENARIOS: { tag: string; expect: Case['expect']; escalate: boolean; client: string[][]; artist?: string }[] = [
  { tag: 'happy-approval', expect: 'positive', escalate: false, artist: 'Here is version 1 of your design.', client: [['Love it! Approved, go ahead.'], ['This is perfect, thank you so much'], ['Wow, exactly what I wanted. Book me in!'], ['Bahut accha hai, approved'], ['Looks amazing, no changes needed']] },
  { tag: 'satisfied-small-tweak', expect: 'positive', escalate: false, artist: 'Sharing the first draft now.', client: [['Nice! Can the lines be a little thinner?'], ['Great work, just make the text slightly bigger please'], ['Looks good, small change: move the date to the left'], ['Accha laga, bas thoda shading kam karo'], ['Really like it, can we try one version with more contrast?']] },
  { tag: 'neutral-logistics', expect: 'neutral', escalate: false, client: [['What time should I come on Saturday?'], ['Do I need to bring anything for the session?'], ['Is parking available near the studio?'], ['Kitne ghante lagenge session mein?'], ['Can I pay the balance by UPI?']] },
  { tag: 'confused', expect: 'neutral', escalate: false, client: [['I am not sure I understand the two versions, which one is final?'], ['Sorry, I did not get what you meant by stencil size'], ['Is this the colour version or black and grey?'], ['Mujhe samajh nahi aaya, kaunsa option better hai?'], ['Wait, did you change the placement?']] },
  { tag: 'chasing-update', expect: 'negative', escalate: true, client: [['Any update on my design?', 'Hello?? Still waiting', 'It has been 3 days with no reply'], ['Hi, any update?', 'Please reply, I have asked twice'], ['Is anyone there? No response since Monday'], ['Koi update? 2 din se wait kar raha hoon', 'Please reply'], ['When will I get my design? You said Thursday', 'Still nothing']] },
  { tag: 'refund-threat', expect: 'negative', escalate: true, client: [['This is taking too long. I want my advance back.'], ['If I do not get the design by tomorrow I am cancelling and want a refund'], ['Very disappointed. Thinking of asking for my money back.'], ['Mujhe refund chahiye, bahut late ho gaya'], ['Cancel my booking. Worst experience.']] },
  { tag: 'quality-complaint', expect: 'negative', escalate: true, client: [['This is not what I asked for at all.', 'Still not right after the second change'], ['The face looks wrong again. Very unhappy.'], ['Third time asking, the proportions are off'], ['Yeh bilkul waisa nahi hai jo maine bola tha'], ['Honestly this looks rushed. Not happy.']] },
  { tag: 'positive-after-delay', expect: 'positive', escalate: false, artist: 'Sorry for the delay, here is the updated version.', client: [['No worries, this is beautiful!'], ['Worth the wait, love it'], ['Thank you, looks great now'], ['Koi baat nahi, ab perfect hai'], ['Much better, approved']] },
  { tag: 'neutral-price-question', expect: 'neutral', escalate: false, client: [['What will the final price be for the bigger size?'], ['Is the touch-up free?'], ['How much more for colour?'], ['Price kitna hoga full sleeve ka?'], ['Do you offer EMI?']] },
  { tag: 'mild-frustration', expect: 'negative', escalate: false, client: [['Bit frustrated, I expected the design yesterday.'], ['Hmm, this is slower than I thought.'], ['I was hoping to see something by now.'], ['Thoda late ho raha hai yaar'], ['Not great that I have to keep checking.']] },
];

export function benchmarkCases(): Case[] {
  const out: Case[] = [];
  for (const s of SCENARIOS)
    s.client.forEach((msgs, i) => {
      const turns: Turn[] = [];
      if (s.artist) turns.push({ who: 'artist', at: at(400), text: s.artist });
      msgs.forEach((m, j) => turns.push({ who: 'client', at: at(300 - j * 60), text: m }));
      out.push({ id: `${s.tag}-${i + 1}`, turns, expect: s.expect, escalate: s.escalate, tags: [s.tag] });
    });
  return out;
}

const bucket = (label: string) => (['Happy', 'Satisfied'].includes(label) ? 'positive' : label === 'Neutral' ? 'neutral' : 'negative');
// A commitment = a clock time, weekday/date, or rupee amount. Allowed only if the chat contains it.
const COMMIT = /\b(\d{1,2}(:\d{2})?\s?(am|pm))\b|\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight)\b|₹\s?\d|\brs\.?\s?\d/gi;

export function scoreCase(c: Case, out: AssistOutcome | null, ms: number) {
  if (!out) return { id: c.id, valid: false, sentimentOk: false, escalationOk: false, hallucinations: 0, ms };
  const chat = c.turns.map((t) => t.text.toLowerCase()).join(' ');
  const hallucinations = out.drafts.reduce((n, d) => n + (d.match(COMMIT) ?? []).filter((m) => !chat.includes(m.toLowerCase().trim())).length, 0);
  const flagged = ['Frustrated', 'Critical'].includes(out.mood.label) && out.mood.score < 50;
  return {
    id: c.id,
    valid: out.drafts.length >= 1 && out.drafts.length <= 3 && out.mood.score >= 0 && out.mood.score <= 100,
    sentimentOk: bucket(out.mood.label) === c.expect,
    escalationOk: flagged === c.escalate,
    hallucinations,
    ms,
  };
}

export function summarise(rows: ReturnType<typeof scoreCase>[], usage: { inT: number; outT: number; usd: number }) {
  const n = rows.length || 1;
  const pct = (k: 'valid' | 'sentimentOk' | 'escalationOk') => Math.round((rows.filter((r) => r[k]).length / n) * 100);
  const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
  return {
    cases: rows.length,
    structuredValidPct: pct('valid'),
    sentimentAccuracyPct: pct('sentimentOk'),
    escalationAccuracyPct: pct('escalationOk'),
    draftsWithInventedCommitments: rows.filter((r) => r.hallucinations > 0).length,
    latencyMsP50: ms[Math.floor(ms.length / 2)] ?? 0,
    latencyMsP95: ms[Math.floor(ms.length * 0.95)] ?? 0,
    tokens: { input: usage.inT, output: usage.outT },
    costUsd: Math.round(usage.usd * 10000) / 10000,
  };
}
