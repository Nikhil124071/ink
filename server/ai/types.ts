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
