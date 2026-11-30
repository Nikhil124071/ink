/**
 * Aliens Revenue Intelligence — deterministic definitions (§20). AI never computes money.
 *
 * Per design (every design in the registry is booked business):
 *   booked        = tattoo value agreed at booking
 *   received      = advances + balance payments − refunds (payments ledger only; never estimated)
 *   outstanding   = max(0, booked − received)              for designs not cancelled
 *   realised      = received on designs whose tattoo is completed (service delivered)
 *   blocked       = outstanding on designs still in the design stages (not yet approved)
 *   atRisk        = outstanding on active designs with a risk signal (overdue, reply SLA breached,
 *                   open dissatisfaction/refund escalation)
 *   confirmedAppointments = expected value of future confirmed appointments
 * No amount is counted twice: each design contributes once to booked; payments only via the ledger.
 */

export const DESIGN_STAGES_OPEN = ['request_raised', 'artist_assigned', 'briefing', 'in_progress', 'first_draft_shared', 'client_feedback', 'revision'];
export const DONE_STAGES = ['tattoo_completed', 'aftercare', 'closed'];

export type DesignMoney = {
  id: string;
  studioCode: string;
  stage: string;
  booked: number;
  received: number;
  riskSignal: boolean;
  lastActivity: string; // ISO
  approvedNoAppointment: boolean;
};

export function designMoney(d: DesignMoney) {
  const cancelled = d.stage === 'cancelled';
  const outstanding = cancelled ? 0 : Math.max(0, d.booked - d.received);
  return {
    booked: cancelled ? 0 : d.booked,
    received: d.received,
    outstanding,
    realised: DONE_STAGES.includes(d.stage) ? d.received : 0,
    blocked: DESIGN_STAGES_OPEN.includes(d.stage) ? outstanding : 0,
    atRisk: !cancelled && !DONE_STAGES.includes(d.stage) && d.riskSignal ? outstanding : 0,
  };
}

export function totals(rows: DesignMoney[]) {
  const z = { booked: 0, received: 0, outstanding: 0, realised: 0, blocked: 0, atRisk: 0 };
  for (const r of rows) {
    const m = designMoney(r);
    for (const k of Object.keys(z) as (keyof typeof z)[]) z[k] += m[k];
  }
  return z;
}

// ── Recovery engine (§21, §22) ──────────────────────────────────────────────

export const AGEING = [
  { label: '0–15 days', max: 15 },
  { label: '16–30 days', max: 30 },
  { label: '31–60 days', max: 60 },
  { label: '61–90 days', max: 90 },
  { label: '90+ days', max: Infinity },
] as const;
export const ageBucket = (days: number) => AGEING.find((a) => days <= a.max)!.label;

/** Stage-based likelihood of recovering the money. A transparent rule, not a prediction. */
const STAGE_LIKELIHOOD: Record<string, number> = {
  approved: 0.85,
  appointment_confirmed: 0.9,
  first_draft_shared: 0.65,
  client_feedback: 0.6,
  revision: 0.55,
  in_progress: 0.5,
  briefing: 0.45,
  artist_assigned: 0.45,
  request_raised: 0.4,
  tattoo_completed: 0.75,
  aftercare: 0.7,
};

export type RecoveryCandidate = {
  designId: string;
  studioCode: string;
  clientName: string | null;
  stage: string;
  outstanding: number;
  ageDays: number;
  ageBucket: string;
  probability: number;
  expectedRecoverable: number;
  action: string;
  reason: string;
  priority: number;
};

export function recoveryCandidate(d: DesignMoney & { clientName: string | null; overdue: boolean; waitingOn: string }, now: number): RecoveryCandidate | null {
  const m = designMoney(d);
  if (m.outstanding <= 0 || d.stage === 'cancelled' || d.stage === 'closed') return null;
  const ageDays = Math.max(0, Math.floor((now - Date.parse(d.lastActivity)) / 86_400_000));
  const base = STAGE_LIKELIHOOD[d.stage] ?? 0.4;
  // Older = less likely; every 30 idle days takes 10 points off, floor 0.1.
  const probability = Math.max(0.1, Math.round((base - Math.floor(ageDays / 30) * 0.1) * 100) / 100);
  let action: string;
  let reason: string;
  if (DONE_STAGES.includes(d.stage)) {
    action = 'Collect the balance';
    reason = 'Tattoo done but money still due.';
  } else if (d.stage === 'appointment_confirmed') {
    action = 'Collect the balance at the tattoo appointment';
    reason = 'Appointment confirmed; the balance is due on the day.';
  } else if (d.approvedNoAppointment) {
    action = 'Offer an appointment slot';
    reason = 'Design approved but no appointment booked.';
  } else if (d.waitingOn === 'artist' || d.overdue) {
    action = 'Unblock the design (reassign or escalate)';
    reason = d.overdue ? 'Design deadline passed.' : 'Waiting on the artist.';
  } else if (d.waitingOn === 'client') {
    action = 'Client follow-up call';
    reason = `No movement for ${ageDays} days; waiting on the client.`;
  } else {
    action = 'Review with the Studio Manager';
    reason = `Stalled ${ageDays} days at ${d.stage.replace(/_/g, ' ')}.`;
  }
  const expectedRecoverable = Math.round(m.outstanding * probability);
  return {
    designId: d.id,
    studioCode: d.studioCode,
    clientName: d.clientName,
    stage: d.stage,
    outstanding: m.outstanding,
    ageDays,
    ageBucket: ageBucket(ageDays),
    probability,
    expectedRecoverable,
    action,
    reason,
    priority: expectedRecoverable + (d.riskSignal ? 5000 : 0),
  };
}

// ── Client potential matrix (old ARI) ───────────────────────────────────────

export const HIGH_VALUE = 35_000; // same threshold as the high-value tattoo flag
export function potentialQuadrant(value: number, probability: number) {
  const hv = value >= HIGH_VALUE;
  const likely = probability >= 0.6;
  if (hv && likely) return { quadrant: 'Book now', hint: 'High value, likely: secure the appointment this week.' };
  if (hv) return { quadrant: 'Rescue', hint: 'High value, at risk: senior follow-up and a clear next step.' };
  if (likely) return { quadrant: 'Quick win', hint: 'Lower value, likely: fill open slots.' };
  return { quadrant: 'Nurture', hint: 'Lower value, unlikely: light-touch follow-up.' };
}

// ── Target planning, M1–M5 (§23) ────────────────────────────────────────────

export const SCENARIOS = ['M1', 'M2', 'M3', 'M4', 'M5'] as const;
export type Scenario = (typeof SCENARIOS)[number];

export type TargetDay = { day: string; targets: Partial<Record<Scenario, number>>; actual: number; working: boolean };

/**
 * Month-to-date achievement and a transparent forecast:
 *   forecast = actual so far + (average daily actual on working days so far × remaining working days)
 *              + confirmed appointment value already booked for the remaining days (not double counted:
 *              only the part above the run-rate for those days is added — kept simple: we add booked value
 *              and drop the run-rate on days that already have bookings ≥ run-rate).
 */
export function monthPlan(days: TargetDay[], today: string, bookedAhead: Record<string, number>) {
  const past = days.filter((d) => d.day <= today);
  const future = days.filter((d) => d.day > today && d.working);
  const actual = past.reduce((s, d) => s + d.actual, 0);
  const workedDays = past.filter((d) => d.working).length || 1;
  const runRate = actual / workedDays;
  let forecast = actual;
  for (const d of future) forecast += Math.max(runRate, bookedAhead[d.day] ?? 0);
  const scenarios = SCENARIOS.map((sc) => {
    const month = days.reduce((s, d) => s + (d.targets[sc] ?? 0), 0);
    const toDate = past.reduce((s, d) => s + (d.targets[sc] ?? 0), 0);
    return {
      scenario: sc,
      monthTarget: Math.round(month),
      targetToDate: Math.round(toDate),
      gapToDate: Math.round(toDate - actual),
      remaining: Math.round(Math.max(0, month - actual)),
      requiredPerDay: future.length ? Math.round(Math.max(0, month - actual) / future.length) : 0,
      forecastReaches: month > 0 && forecast >= month,
    };
  }).filter((s) => s.monthTarget > 0);
  return {
    actual: Math.round(actual),
    runRatePerWorkingDay: Math.round(runRate),
    remainingWorkingDays: future.length,
    forecast: Math.round(forecast),
    scenarios,
    highestReachable: [...scenarios].reverse().find((s) => s.forecastReaches)?.scenario ?? null,
  };
}

/** Validates a day-wise target import like the old ADI Target_Log did. */
export function validateTargets(rows: { studio: string; day: string; scenario: string; target: number }[], knownStudios: string[], month: string) {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!rows.length) errors.push('No target rows were found.');
  for (const r of rows) {
    if (!knownStudios.includes(r.studio)) errors.push(`Unknown studio "${r.studio}".`);
    if (!r.day.startsWith(month)) errors.push(`Row date ${r.day} is outside ${month}.`);
    if (!(SCENARIOS as readonly string[]).includes(r.scenario)) errors.push(`Unknown scenario "${r.scenario}".`);
    if (!(r.target >= 0) || !Number.isFinite(r.target)) errors.push(`Invalid target for ${r.studio} on ${r.day}.`);
  }
  // Scenarios must not decrease M1 → M5 for a studio's month.
  const byStudio = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const m = byStudio.get(r.studio) ?? {};
    m[r.scenario] = (m[r.scenario] ?? 0) + r.target;
    byStudio.set(r.studio, m);
  }
  for (const [studio, m] of byStudio)
    for (let i = 1; i < SCENARIOS.length; i++)
      if ((m[SCENARIOS[i]] ?? Infinity) < (m[SCENARIOS[i - 1]] ?? 0)) warnings.push(`${studio}: ${SCENARIOS[i]} is lower than ${SCENARIOS[i - 1]}.`);
  return { ok: errors.length === 0, errors: [...new Set(errors)].slice(0, 50), warnings };
}
