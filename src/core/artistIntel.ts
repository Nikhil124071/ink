/**
 * Artist Intelligence (R4): skill coverage and gaps, normalised scorecards, operational
 * capacity signals and staffing forecasts. Pure functions; every result carries the reasons
 * behind it. Only manager-validated skill levels count as verified; anything else is reported
 * as unverified and never used to claim expertise.
 */
import type { Complexity } from './domain';
import { EFFORT_HOURS } from './allocation';

export type SkillRow = { artistId: string; studioCode: string; skill: string; level: number; validated: boolean };

export type SkillCoverage = {
  skill: string;
  verifiedArtists: number; // validated level >= 3
  specialists: number; // validated level >= 4
  unverifiedClaims: number; // any level without validation
  demand: number; // designs requested in the window
  /** Demand per verified artist; null when there is demand but nobody verified. */
  loadPerArtist: number | null;
  status: 'covered' | 'thin' | 'gap' | 'no_demand';
  reason: string;
};

/** Coverage of every catalogue skill for a set of artists (a studio, a cluster or the organisation). */
export function skillCoverage(catalog: string[], skills: SkillRow[], demand: Record<string, number>): SkillCoverage[] {
  return catalog.map((skill) => {
    const rows = skills.filter((s) => s.skill === skill);
    const verified = new Set(rows.filter((s) => s.validated && s.level >= 3).map((s) => s.artistId)).size;
    const specialists = new Set(rows.filter((s) => s.validated && s.level >= 4).map((s) => s.artistId)).size;
    const unverified = rows.filter((s) => !s.validated).length;
    const d = demand[skill] ?? 0;
    const per = verified ? Math.round((d / verified) * 10) / 10 : d ? null : 0;
    let status: SkillCoverage['status'];
    let reason: string;
    if (!d && !verified) [status, reason] = ['no_demand', 'No requests and no verified artists in this period.'];
    else if (!verified) [status, reason] = ['gap', `${d} request(s) but no artist with a verified level of 3 or more.`];
    else if (per !== null && per > 8) [status, reason] = ['thin', `${d} request(s) across ${verified} verified artist(s): ${per} each.`];
    else if (!d) [status, reason] = ['no_demand', `${verified} verified artist(s); no requests in this period.`];
    else [status, reason] = ['covered', `${verified} verified artist(s), ${specialists} specialist(s), for ${d} request(s).`];
    if (unverified) reason += ` ${unverified} unverified level(s) are not counted.`;
    return { skill, verifiedArtists: verified, specialists, unverifiedClaims: unverified, demand: d, loadPerArtist: per, status, reason };
  });
}

/** Artists outside `studioCode` with a verified level >= 4 in `skill`, for cross-studio support. */
export function specialistsFor(skill: string, skills: SkillRow[], studioCode?: string) {
  return skills
    .filter((s) => s.skill === skill && s.validated && s.level >= 4 && s.studioCode !== studioCode)
    .sort((a, b) => b.level - a.level)
    .map((s) => ({ artistId: s.artistId, studioCode: s.studioCode, level: s.level }));
}

// ── Scorecard normalisation ─────────────────────────────────────────────────

export type ScoreInputs = {
  approvedDesigns: { complexity: Complexity; onTime: boolean; firstDraft: boolean; revisions: number }[];
  availableHours: number; // working hours in the period (shift minus leave and week-offs)
  replyChecks: number; // reply SLA checks in the period
  replyBreaches: number;
  stars: number[]; // private client ratings (1-5)
  trainingCompleted: number;
  trainingAssigned: number;
};

export type ScoreLine = { metric: string; value: number | null; unit: string; explanation: string };

/**
 * Complexity-weighted, hours-normalised scorecard. A complex design counts 7x a small one
 * (by estimated effort), and productivity is per 40 available hours, so a part-time artist
 * or one back from leave is not penalised for fewer hours.
 */
export function normalisedScorecard(x: ScoreInputs): { lines: ScoreLine[]; sampleWarning: string | null } {
  const n = x.approvedDesigns.length;
  const weight = (c: Complexity) => EFFORT_HOURS[c] / EFFORT_HOURS.small;
  const W = x.approvedDesigns.reduce((s, d) => s + weight(d.complexity), 0);
  const wPct = (f: (d: ScoreInputs['approvedDesigns'][number]) => boolean) =>
    W ? Math.round((x.approvedDesigns.reduce((s, d) => s + (f(d) ? weight(d.complexity) : 0), 0) / W) * 100) : null;
  const effortHours = x.approvedDesigns.reduce((s, d) => s + EFFORT_HOURS[d.complexity], 0);
  const lines: ScoreLine[] = [
    { metric: 'On-time delivery', value: wPct((d) => d.onTime), unit: '%', explanation: `Approved by the deadline, weighted by complexity across ${n} design(s).` },
    { metric: 'First-draft approval', value: wPct((d) => d.firstDraft), unit: '%', explanation: 'Approved on version 1, weighted by complexity.' },
    { metric: 'Revisions per design', value: n ? Math.round((x.approvedDesigns.reduce((s, d) => s + d.revisions, 0) / n) * 10) / 10 : null, unit: '', explanation: 'Versions before approval, minus one.' },
    { metric: 'Reply SLA compliance', value: x.replyChecks ? Math.round(((x.replyChecks - x.replyBreaches) / x.replyChecks) * 100) : null, unit: '%', explanation: `${x.replyBreaches} of ${x.replyChecks} client conversation(s) had a breach of the 2-working-hour reply rule.` },
    { metric: 'Productivity', value: x.availableHours ? Math.round((effortHours / x.availableHours) * 40 * 10) / 10 : null, unit: 'effort h / 40 h', explanation: `${effortHours} estimated design hours delivered in ${Math.round(x.availableHours)} available hours.` },
    { metric: 'Client rating', value: x.stars.length ? Math.round((x.stars.reduce((a, b) => a + b, 0) / x.stars.length) * 10) / 10 : null, unit: '/5', explanation: `${x.stars.length} private rating(s).` },
    { metric: 'Training progress', value: x.trainingAssigned ? Math.round((x.trainingCompleted / x.trainingAssigned) * 100) : null, unit: '%', explanation: `${x.trainingCompleted} of ${x.trainingAssigned} training plan(s) assessed.` },
  ];
  return { lines, sampleWarning: n < 5 ? 'Fewer than 5 approved designs: treat these numbers as early signals only.' : null };
}

// ── Capacity and overload (operational signals, not medical assessments) ────

export type CapacityInput = {
  scheduledHours7: number; // shift hours in the next 7 days
  tattooHours7: number;
  pendingDesignHours: number;
  consecutiveWorkDays: number;
  deadlinesNext48h: number;
};

export type CapacitySignal = { level: 'normal' | 'approaching' | 'overloaded' | 'intervention'; utilisation: number; reasons: string[] };

export function capacitySignal(x: CapacityInput): CapacitySignal {
  const committed = x.tattooHours7 + x.pendingDesignHours;
  const utilisation = x.scheduledHours7 ? Math.round((committed / x.scheduledHours7) * 100) : committed ? 999 : 0;
  const reasons: string[] = [];
  let score = 0;
  if (utilisation >= 100) (score += 2), reasons.push(`Committed work is ${utilisation}% of scheduled hours this week.`);
  else if (utilisation >= 85) (score += 1), reasons.push(`Committed work is ${utilisation}% of scheduled hours this week.`);
  if (x.consecutiveWorkDays >= 10) (score += 2), reasons.push(`${x.consecutiveWorkDays} working days in a row without a rest day.`);
  else if (x.consecutiveWorkDays >= 7) (score += 1), reasons.push(`${x.consecutiveWorkDays} working days in a row.`);
  if (x.deadlinesNext48h >= 3) (score += 1), reasons.push(`${x.deadlinesNext48h} design deadlines in the next 48 hours.`);
  const level = score >= 4 ? 'intervention' : score >= 2 ? 'overloaded' : score === 1 ? 'approaching' : 'normal';
  if (!reasons.length) reasons.push(`Committed work is ${utilisation}% of scheduled hours.`);
  return { level, utilisation, reasons };
}

/** Pairs overloaded artists with same-skill artists who have spare hours (own studio first). */
export function redistribution(
  board: { id: string; studioCode: string; level: CapacitySignal['level']; spareHours: number; crossStudio: boolean; skills: string[]; clusterId?: string }[],
) {
  const out: { from: string; to: string; hours: number; crossStudio: boolean; reason: string }[] = [];
  const spare = new Map(board.map((b) => [b.id, b.spareHours]));
  for (const o of board.filter((b) => b.level === 'overloaded' || b.level === 'intervention')) {
    const cands = board
      .filter((c) => c.id !== o.id && c.level === 'normal' && (spare.get(c.id) ?? 0) >= 4 && c.skills.some((s) => o.skills.includes(s)) && (c.studioCode === o.studioCode || (c.crossStudio && c.clusterId === o.clusterId)))
      .sort((a, b) => Number(b.studioCode === o.studioCode) - Number(a.studioCode === o.studioCode) || (spare.get(b.id) ?? 0) - (spare.get(a.id) ?? 0));
    const c = cands[0];
    if (!c) continue;
    const hours = Math.min(8, spare.get(c.id) ?? 0);
    spare.set(c.id, (spare.get(c.id) ?? 0) - hours);
    const shared = c.skills.filter((s) => o.skills.includes(s)).slice(0, 2).join(', ');
    out.push({ from: o.id, to: c.id, hours, crossStudio: c.studioCode !== o.studioCode, reason: `Shares ${shared}; has ${hours}+ spare hours this week.` });
  }
  return out;
}

// ── Staffing forecast ───────────────────────────────────────────────────────

export type StudioDemand = {
  studioCode: string;
  clusterId: string;
  /** Design-effort hours requested per week, oldest first (e.g. last 12 weeks). */
  weeklyDemandHours: number[];
  /** Design hours the current roster can give per week (free hours x design share). */
  weeklyCapacityHours: number;
  artists: number;
  missingSkills: string[];
};

export type Forecast = {
  studioCode: string;
  horizonDays: number;
  demandHours: number;
  capacityHours: number;
  gapHours: number;
  kind: 'none' | 'scheduling' | 'training' | 'hiring';
  artistsNeeded: number;
  reasons: string[];
};

const HOURS_PER_ARTIST_WEEK = 20; // design share of one full-time artist's week (configurable)

/** Linear-trend forecast per horizon; separates real hiring needs from scheduling problems. */
export function staffingForecast(studios: StudioDemand[], horizons = [30, 60, 90, 180]): Forecast[] {
  const out: Forecast[] = [];
  const spareByCluster = new Map<string, number>();
  const trendOf = (w: number[]) => {
    const n = w.length;
    if (n < 4) return { base: w.reduce((a, b) => a + b, 0) / Math.max(n, 1), slope: 0 };
    const xm = (n - 1) / 2;
    const ym = w.reduce((a, b) => a + b, 0) / n;
    const slope = w.reduce((s, y, i) => s + (i - xm) * (y - ym), 0) / w.reduce((s, _, i) => s + (i - xm) ** 2, 0);
    return { base: ym + slope * (n - 1 - xm), slope: Math.max(-ym / 26, Math.min(ym / 26, slope)) }; // trend capped at ±100% over 6 months
  };
  for (const s of studios) {
    const { base } = trendOf(s.weeklyDemandHours);
    spareByCluster.set(s.clusterId, (spareByCluster.get(s.clusterId) ?? 0) + Math.max(0, s.weeklyCapacityHours - base));
  }
  for (const s of studios) {
    const { base, slope } = trendOf(s.weeklyDemandHours);
    for (const h of horizons) {
      const weeks = h / 7;
      const demand = Math.round(weeks * base + (slope * weeks * (weeks + 1)) / 2);
      const capacity = Math.round(weeks * s.weeklyCapacityHours);
      const gap = Math.max(0, demand - capacity);
      const otherSpare = Math.round(((spareByCluster.get(s.clusterId) ?? 0) - Math.max(0, s.weeklyCapacityHours - base)) * weeks);
      const reasons = [`Demand trend ${base.toFixed(1)} h/week (${slope >= 0 ? '+' : ''}${slope.toFixed(2)} h/week each week) vs capacity ${s.weeklyCapacityHours} h/week.`];
      let kind: Forecast['kind'] = 'none';
      let artistsNeeded = 0;
      if (gap > 0 && otherSpare >= gap) {
        kind = 'scheduling';
        reasons.push(`Gap of ${gap} h can be covered by spare capacity in the same cluster (${otherSpare} h): redistribute before hiring.`);
      } else if (gap > 0 && s.missingSkills.length && gap <= weeks * HOURS_PER_ARTIST_WEEK * 0.5) {
        kind = 'training';
        reasons.push(`Gap of ${gap} h is concentrated in ${s.missingSkills.join(', ')}: train existing artists first.`);
      } else if (gap > 0) {
        kind = 'hiring';
        artistsNeeded = Math.ceil(Math.round(((gap - Math.max(0, otherSpare)) / (weeks * HOURS_PER_ARTIST_WEEK)) * 10) / 10); // rounded to 0.1 first so 3.0001 stays 3
        reasons.push(`Gap of ${gap} h exceeds spare cluster capacity (${Math.max(0, otherSpare)} h): about ${artistsNeeded} more artist(s).`);
        if (s.missingSkills.length) reasons.push(`Prefer candidates with ${s.missingSkills.join(', ')}.`);
      }
      out.push({ studioCode: s.studioCode, horizonDays: h, demandHours: demand, capacityHours: capacity, gapHours: gap, kind, artistsNeeded: Math.max(0, artistsNeeded), reasons });
    }
  }
  return out;
}

// ── Training ────────────────────────────────────────────────────────────────

/** Training recommendations come only from evidence: a verified gap, a quality pattern or an SLA pattern. */
export function trainingRecommendations(x: {
  artistId: string;
  skills: { skill: string; level: number; validated: boolean; trainingNeeded: boolean }[];
  studioGaps: string[];
  qualityFailures: { check: string; count: number }[];
  revisionsPerDesign: number | null;
  replyBreaches: number;
}) {
  const recs: { topic: string; skill?: string; reason: string; evidence: string }[] = [];
  for (const s of x.skills.filter((s) => s.trainingNeeded)) recs.push({ topic: `${s.skill} technique`, skill: s.skill, reason: 'Flagged by a validating manager.', evidence: `Validated level ${s.level}/5` });
  for (const g of x.studioGaps) {
    const has = x.skills.find((s) => s.skill === g && s.validated);
    if (has && has.level >= 2 && has.level < 4) recs.push({ topic: `${g} development`, skill: g, reason: 'Studio has unmet demand in this skill and this artist has a verified base.', evidence: `Validated level ${has.level}/5; studio gap` });
  }
  for (const q of x.qualityFailures.filter((q) => q.count >= 2)) recs.push({ topic: `Quality: ${q.check}`, reason: 'Repeated quality-gate failures.', evidence: `${q.count} failures on "${q.check}"` });
  if (x.revisionsPerDesign !== null && x.revisionsPerDesign >= 2) recs.push({ topic: 'Briefing and first-draft accuracy', reason: 'High revision count.', evidence: `${x.revisionsPerDesign} revisions per design` });
  if (x.replyBreaches >= 3) recs.push({ topic: 'Client communication rhythm', reason: 'Repeated reply SLA breaches.', evidence: `${x.replyBreaches} breaches` });
  return recs;
}
