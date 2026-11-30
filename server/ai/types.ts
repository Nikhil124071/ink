import { z } from 'zod';

/** One chat message, already stripped of identity: who spoke, when, what. */
export type Turn = { who: 'client' | 'artist' | 'staff' | 'app'; at: string; text: string };

// Kept free of numeric/length bounds: not every provider's structured output accepts them.
// normalize() enforces the limits after parsing.
export const AssistSchema = z.object({
  mood: z.object({
    label: z.enum(['Happy', 'Satisfied', 'Neutral', 'Frustrated', 'Critical']),
    score: z.number().describe('Client happiness 0-100'),
    reason: z.string().describe('One short sentence for the team, citing what the client said'),
    confidence: z.number().describe('How sure, 0-1'),
  }),
  drafts: z.array(z.string()).describe('Exactly three reply drafts, different in approach'),
});
export type AssistResult = z.infer<typeof AssistSchema>;

export function normalize(r: AssistResult): AssistResult {
  const drafts = r.drafts.map((d) => d.trim().slice(0, 600)).filter(Boolean).slice(0, 3);
  if (!drafts.length) throw new Error('No drafts returned.');
  return {
    mood: {
      label: r.mood.label,
      score: Math.round(Math.max(0, Math.min(100, r.mood.score))),
      reason: r.mood.reason.trim().slice(0, 300),
      confidence: Math.max(0, Math.min(1, r.mood.confidence)),
    },
    drafts,
  };
}

export type ProviderName = 'gemini' | 'anthropic' | 'rules';

export type ProviderCall = {
  system: string;
  user: string;
  timeoutMs: number;
};

export type ProviderOutput = { result: AssistResult; model: string; inputTokens: number; outputTokens: number };

export interface Provider {
  name: ProviderName;
  model: string;
  available(): boolean;
  assist(call: ProviderCall): Promise<ProviderOutput>;
}

/**
 * Commitment guard (R8, prompt-injection defence). Whatever the model was told inside the chat,
 * a draft may not commit the studio to a time, date, amount, discount, refund or free work that the
 * conversation itself does not contain. Such phrases become "[____]", which the draft sheet forces a
 * person to fill in before anything can be sent.
 */
// Times, dates and amounts may be repeated if the client wrote them. Refunds, discounts and free work
// are never promised in a draft, whatever the chat says: a person decides those.
const NEVER = /\b(full|partial)?\s?refund(ed|s)?\b|\bmoney back\b|\bfree of (cost|charge)\b|\bfor free\b|\bno (extra )?charge\b|\bdiscount(ed)?\b|\b\d{1,3}\s?%\s?(off|discount)?/gi;
const COMMITMENT = /\b\d{1,2}(:\d{2})?\s?(am|pm)\b|\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|today)\b|\b\d{1,2}(st|nd|rd|th)?\s(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|₹\s?[\d,]+|\brs\.?\s?[\d,]+|\b\d{1,3}\s?%\s?(off|discount)?|\b(full|partial)?\s?refund(ed|s)?\b|\bmoney back\b|\bfree of (cost|charge)\b|\bfor free\b|\bno (extra )?charge\b|\bdiscount(ed)?\b/gi;

export function guardCommitments(drafts: string[], chat: string): { drafts: string[]; guarded: number } {
  const said = chat.toLowerCase();
  let guarded = 0;
  const out = drafts.map((d) =>
    d.replace(NEVER, () => (guarded++, '[____]')).replace(COMMITMENT, (m) => {
      if (m === '[____]') return m;
      if (said.includes(m.toLowerCase().trim())) return m;
      guarded++;
      return '[____]';
    }),
  );
  return { drafts: out, guarded };
}
