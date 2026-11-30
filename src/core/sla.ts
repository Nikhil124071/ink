/**
 * SLA and escalation rules (§13, §14). Deterministic business rules: AI never decides
 * who is overdue or who gets escalated.
 *
 * ESCALATION_RULES is migrated verbatim from the previous ADI SLA_Rules tab.
 * Limits are in WORKING minutes (see workingTime.ts).
 */
import type { EscalationIssue, Role, WaitingOn } from './domain';
import { addWorkingMinutes, DEFAULT_CALENDAR, workingMinutesBetween, type WorkCalendar } from './workingTime';

export type EscalationRule = {
  issue: EscalationIssue;
  label: string;
  primaryOwner: Role;
  escalationOwner: Role;
  responseLimitMin: number;
  resolutionLimitMin: number;
};

export const ESCALATION_RULES: EscalationRule[] = [
  { issue: 'delayed_artist_response', label: 'Delayed artist responses', primaryOwner: 'team_leader', escalationOwner: 'studio_manager', responseLimitMin: 60, resolutionLimitMin: 240 },
  { issue: 'delayed_design_delivery', label: 'Delayed design delivery', primaryOwner: 'team_leader', escalationOwner: 'design_ops_manager', responseLimitMin: 120, resolutionLimitMin: 480 },
  { issue: 'creative_quality', label: 'Creative quality concerns', primaryOwner: 'lead_designer', escalationOwner: 'director_artistry', responseLimitMin: 240, resolutionLimitMin: 960 },
  { issue: 'incomplete_brief', label: 'Incomplete briefs', primaryOwner: 'team_leader', escalationOwner: 'studio_manager', responseLimitMin: 120, resolutionLimitMin: 480 },
  { issue: 'artist_availability', label: 'Artist availability', primaryOwner: 'artist_manager', escalationOwner: 'design_ops_manager', responseLimitMin: 120, resolutionLimitMin: 480 },
  { issue: 'artist_workload', label: 'Artist workload', primaryOwner: 'artist_manager', escalationOwner: 'design_ops_manager', responseLimitMin: 240, resolutionLimitMin: 960 },
  { issue: 'customer_dissatisfaction', label: 'Customer dissatisfaction', primaryOwner: 'studio_manager', escalationOwner: 'cluster_manager', responseLimitMin: 60, resolutionLimitMin: 480 },
  { issue: 'appointment_conflict', label: 'Appointment conflicts', primaryOwner: 'studio_manager', escalationOwner: 'cluster_manager', responseLimitMin: 60, resolutionLimitMin: 240 },
  { issue: 'high_value_risk', label: 'High-value tattoo risks', primaryOwner: 'cluster_manager', escalationOwner: 'design_ops_manager', responseLimitMin: 30, resolutionLimitMin: 240 },
  { issue: 'cancellation_refund_risk', label: 'Cancellation and refund risks', primaryOwner: 'cluster_manager', escalationOwner: 'design_ops_manager', responseLimitMin: 60, resolutionLimitMin: 480 },
  { issue: 'repeated_sop_violation', label: 'Repeated SOP violations', primaryOwner: 'lead_designer', escalationOwner: 'director_artistry', responseLimitMin: 480, resolutionLimitMin: 1440 },
];

export const ruleFor = (issue: EscalationIssue) => {
  const r = ESCALATION_RULES.find((x) => x.issue === issue);
  if (!r) throw new Error(`No SLA rule for ${issue}`);
  return r;
};

/** §13: an artist reply overdue by two working hours notifies artist, SM and Design Ops. */
export const ARTIST_REPLY_LIMIT_MIN = 120;
/** Early warning to the artist alone, before the breach. */
export const ARTIST_REPLY_WARN_MIN = 60;

export type ReplyStatus = 'ok' | 'warning' | 'breached';

export type ReplyAssessment = {
  waitingOn: WaitingOn;
  waitingWorkingMin: number;
  status: ReplyStatus;
  /** Who must be told now (deterministic; not every manager). */
  notify: Role[];
  /** When the breach happens / happened. */
  breachAt?: string;
};

/**
 * Who owes a reply and how late it is, in working minutes.
 * `lastClientAt` / `lastStaffAt` are the latest HUMAN messages; AI auto-replies never
 * count as staff replies (the timer keeps running).
 */
export function assessReply(
  lastClientAt: string | undefined,
  lastStaffAt: string | undefined,
  now: string | number,
  cal: WorkCalendar = DEFAULT_CALENDAR,
): ReplyAssessment {
  const c = lastClientAt ? Date.parse(lastClientAt) : NaN;
  const s = lastStaffAt ? Date.parse(lastStaffAt) : NaN;
  if (Number.isNaN(c) || (!Number.isNaN(s) && s >= c)) {
    return { waitingOn: Number.isNaN(c) && Number.isNaN(s) ? 'none' : 'client', waitingWorkingMin: 0, status: 'ok', notify: [] };
  }
  const waited = workingMinutesBetween(c, now, cal);
  const breachAt = addWorkingMinutes(c, ARTIST_REPLY_LIMIT_MIN, cal).toISOString();
  if (waited >= ARTIST_REPLY_LIMIT_MIN)
    return { waitingOn: 'artist', waitingWorkingMin: waited, status: 'breached', notify: ['artist', 'studio_manager', 'design_ops_manager'], breachAt };
  if (waited >= ARTIST_REPLY_WARN_MIN) return { waitingOn: 'artist', waitingWorkingMin: waited, status: 'warning', notify: ['artist'], breachAt };
  return { waitingOn: 'artist', waitingWorkingMin: waited, status: 'ok', notify: [], breachAt };
}

/**
 * Which level an open escalation should be at now.
 * Level 0 = primary owner until the response limit passes unacknowledged;
 * level 1 = escalation owner. Resolution overdue is reported separately.
 */
export function escalationState(
  issue: EscalationIssue,
  createdAt: string,
  acknowledgedAt: string | undefined,
  now: string | number,
  cal: WorkCalendar = DEFAULT_CALENDAR,
) {
  const rule = ruleFor(issue);
  const elapsed = workingMinutesBetween(createdAt, now, cal);
  const responseOverdue = !acknowledgedAt && elapsed > rule.responseLimitMin;
  const resolutionOverdue = elapsed > rule.resolutionLimitMin;
  const level = responseOverdue || resolutionOverdue ? 1 : 0;
  return {
    level,
    ownerRole: level === 0 ? rule.primaryOwner : rule.escalationOwner,
    responseDue: addWorkingMinutes(createdAt, rule.responseLimitMin, cal).toISOString(),
    resolutionDue: addWorkingMinutes(createdAt, rule.resolutionLimitMin, cal).toISOString(),
    responseOverdue,
    resolutionOverdue,
  };
}
