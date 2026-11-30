/**
 * Deterministic fallback for mood and reply drafts. Used when AI is switched off, over
 * budget, not approved for real client data, or failing. Never invents facts: every
 * draft that needs a time or detail carries a [blank] the artist must fill in.
 */
import type { AssistResult, Turn } from './types';

const NEGATIVE = [
  [/\b(refund|money back|advance back|cancel(l)?(ing|ed)?|chargeback)\b/i, 30, 'mentions a refund or cancelling'],
  [/\b(disappointed|not happy|unhappy|worst|pathetic|frustrat\w*|angry|upset)\b/i, 20, 'sounds unhappy'],
  [/\b(still waiting|no reply|no response|ignored|any update|how long|it'?s been)\b/i, 15, 'is chasing an update'],
  [/\b(still not right|not what i asked|wrong|again)\b/i, 12, 'unhappy with the design so far'],
  [/\?\s*\?|!{2,}/, 6, 'uses repeated ? or !'],
] as const;
const POSITIVE = [
  [/\b(love|loved|amazing|perfect|great|awesome|thank(s| you)|beautiful|excited)\b/i, 12, 'positive words'],
  [/\b(approve|approved|go ahead|looks good|final)\b/i, 10, 'approving'],
] as const;

export function rulesAssist(turns: Turn[], nowMs: number): AssistResult {
  const clientTurns = turns.filter((t) => t.who === 'client');
  const recent = clientTurns.slice(-6);
  let score = 70;
  const reasons: string[] = [];
  for (const t of recent)
    for (const [re, w, why] of NEGATIVE)
      if (re.test(t.text)) {
        score -= w;
        if (!reasons.includes(why)) reasons.push(why);
      }
  for (const t of recent)
    for (const [re, w] of POSITIVE) if (re.test(t.text)) score += w;

  // Follow-ups without a staff reply in between.
  let chase = 0;
  for (let i = turns.length - 1; i >= 0 && turns[i].who === 'client'; i--) chase++;
  if (chase >= 2) {
    score -= 8 * (chase - 1);
    reasons.push(`${chase} client messages in a row without a reply`);
  }
  const last = turns.at(-1);
  const waitingH = last && last.who === 'client' ? (nowMs - Date.parse(last.at)) / 3_600_000 : 0;
  if (waitingH >= 2) {
    score -= Math.min(20, Math.round(waitingH * 2));
    reasons.push(`waiting about ${Math.round(waitingH)} h`);
  }
  score = Math.max(0, Math.min(100, score));
  const label = score >= 80 ? 'Happy' : score >= 65 ? 'Satisfied' : score >= 50 ? 'Neutral' : score >= 30 ? 'Frustrated' : 'Critical';

  const waiting = last?.who === 'client';
  const asked = waiting && /\?/.test(last!.text);
  const drafts = waiting
    ? [
        "Sorry for the wait. I'm working on your design now and will share the first look by [time] today.",
        asked ? 'Good question. [answer]. I will update you by [time].' : 'Quick question so I get it right: [question]?',
        'Thank you for your patience. Your design is [progress]% done; next update by [time].',
      ]
    : [
        'Hi, a quick update: your design is [progress]% done. I will share it by [time].',
        'Hi, one detail to confirm before I finish: [question]?',
        'Your design is ready for review. Have a look and tell me what you would like changed.',
      ];

  return {
    mood: {
      label,
      score,
      reason: reasons.length ? `Client ${reasons.slice(0, 2).join(' and ')}.` : 'No warning signs in recent messages.',
      confidence: 0.4,
    },
    drafts,
  };
}
