/**
 * Design brief check (migrated from the old ADI "Brief check": long enough, names a placement,
 * names a style or subject, mentions a size). Deterministic; gaps are shown to CES before saving.
 */
const PLACEMENTS = /\b(wrist|forearm|arm|upper arm|sleeve|full arm|shoulder|back|chest|neck|hand|finger|leg|thigh|calf|ankle|foot|rib|ribs|hip|collar ?bone|spine|nape|behind the ear|stomach)\b/i;
const STYLES = /\b(realism|black (and|&) grey|japanese|traditional|neo[- ]?traditional|fine ?line|script|lettering|mandala|geometric|dotwork|watercolou?r|portrait|spiritual|minimal|tribal|trash polka|cover[- ]?up|koi|lotus|rose|lion|wolf|shiva|om|buddha|dragon|phoenix|skull|butterfly|feather|name|quote|flower|floral|animal|mantra)\b/i;
const SIZES = /\b(small|medium|large|big|tiny|full|half|\d+(\.\d+)?\s?(in|inch|inches|cm|mm|")|sleeve)\b/i;

export function briefCheck(brief: string) {
  const text = brief.trim();
  const checks = [
    { ok: text.length >= 40, label: 'Long enough (40+ characters)', gap: 'Describe the idea in a full sentence (40+ characters).' },
    { ok: PLACEMENTS.test(text), label: 'Names a placement', gap: 'Say where on the body.' },
    { ok: STYLES.test(text), label: 'Names a style or subject', gap: 'Name the style or the main subject.' },
    { ok: SIZES.test(text), label: 'Mentions a size', gap: 'Mention the size (small/medium/large or inches).' },
  ];
  return { score: Math.round((checks.filter((c) => c.ok).length / checks.length) * 100), passed: checks.filter((c) => c.ok).map((c) => c.label), gaps: checks.filter((c) => !c.ok).map((c) => c.gap) };
}
