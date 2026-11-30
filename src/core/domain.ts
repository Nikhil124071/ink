/**
 * Aliens Intelligence V2 — shared domain model.
 *
 * Used by the browser app and the server (api/). Mirrors db/migrations/0001_init.sql.
 * Every operational record carries `dataSource` so simulated rows can never be shown
 * or reported as live ones.
 */

export type DataSource = 'live' | 'simulated' | 'test';

export type StudioCategory = 'A+' | 'A' | 'B+' | 'B';

export type Studio = {
  code: string; // e.g. BLR
  name: string;
  clusterId: string;
  category?: StudioCategory;
  active: boolean;
  timezone: string; // IANA, e.g. Asia/Kolkata
  dataSource: DataSource;
};

/** Roles from the directive (§40). Order is not authority; see permissions.ts. */
export const ROLES = [
  'system_admin',
  'director',
  'director_artistry',
  'director_revenue',
  'design_ops_manager',
  'design_head',
  'artist_manager',
  'cluster_manager',
  'studio_manager',
  'team_leader',
  'lead_designer',
  'artist',
  'ces',
  'client',
] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  system_admin: 'System Administrator',
  director: 'Director',
  director_artistry: 'Director of Artistry',
  director_revenue: 'Director of Revenue',
  design_ops_manager: 'Design Ops Manager',
  design_head: 'Design Head',
  artist_manager: 'Artist Manager',
  cluster_manager: 'Cluster Manager',
  studio_manager: 'Studio Manager',
  team_leader: 'Team Leader',
  lead_designer: 'Lead Designer',
  artist: 'Artist',
  ces: 'CES',
  client: 'Client',
};

export type User = {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** Studios this user may act on. Cross-studio roles get ['*']. */
  studioCodes: string[];
  clusterIds: string[];
  active: boolean;
};

/** Design lifecycle (§10). */
export const DESIGN_STAGES = [
  'consultation_completed',
  'business_booked',
  'request_raised',
  'artist_assigned',
  'briefing',
  'in_progress',
  'first_draft_shared',
  'client_feedback',
  'revision',
  'approved',
  'appointment_confirmed',
  'tattoo_completed',
  'aftercare',
  'closed',
  'cancelled',
] as const;
export type DesignStage = (typeof DESIGN_STAGES)[number];

export type Complexity = 'small' | 'medium' | 'large' | 'complex';
export type Urgency = 'normal' | 'priority' | 'express' | 'escalated';
export type ValueBand = 'standard' | 'high_value';

/** Who the design is waiting on right now (§13). */
export type WaitingOn = 'artist' | 'client' | 'studio_manager' | 'design_team' | 'external' | 'none';

export type Design = {
  id: string; // DS-xxxx
  studioCode: string;
  clientId: string;
  studioManagerId?: string;
  artistId?: string;
  category: string; // style / category, e.g. "Japanese"
  complexity: Complexity;
  urgency: Urgency;
  valueBand: ValueBand;
  coverUp: boolean;
  multiSession: boolean;
  placement?: string;
  tattooValue: number; // INR
  advanceReceived: number; // INR
  designDeadline?: string; // ISO
  tattooDate?: string; // ISO date
  stage: DesignStage;
  stageSince: string; // ISO
  lastClientMessageAt?: string;
  lastArtistMessageAt?: string;
  waitingOn: WaitingOn;
  chatSpace?: string; // spaces/...
  crmPotentialId?: string;
  dataSource: DataSource;
  createdAt: string;
};

export const balanceOutstanding = (d: Pick<Design, 'tattooValue' | 'advanceReceived'>) =>
  Math.max(0, d.tattooValue - d.advanceReceived);

export type Artist = {
  id: string;
  userId?: string;
  name: string;
  studioCode: string;
  level: 'intern' | 'junior' | 'senior' | 'expert' | 'pro';
  weeklyHours: number;
  weeklyOff: Weekday[];
  crossStudio: boolean;
  skills: Partial<Record<string, 1 | 2 | 3 | 4 | 5>>;
  active: boolean;
  dataSource: DataSource;
};

export type Weekday = 'Sun' | 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';

export type EscalationIssue =
  | 'delayed_artist_response'
  | 'delayed_design_delivery'
  | 'creative_quality'
  | 'incomplete_brief'
  | 'artist_availability'
  | 'artist_workload'
  | 'customer_dissatisfaction'
  | 'appointment_conflict'
  | 'high_value_risk'
  | 'cancellation_refund_risk'
  | 'repeated_sop_violation';

export type Escalation = {
  id: string;
  designId: string;
  studioCode: string;
  issue: EscalationIssue;
  level: number; // 0 = primary owner, 1 = escalation owner, ...
  ownerRole: Role;
  ownerUserId?: string;
  status: 'open' | 'acknowledged' | 'resolved' | 'reopened';
  responseDue: string;
  resolutionDue: string;
  rootCause?: string;
  createdAt: string;
  dataSource: DataSource;
};

export type AppointmentState =
  | 'proposed'
  | 'reserved'
  | 'pending_confirmation'
  | 'confirmed'
  | 'rescheduled'
  | 'cancelled'
  | 'completed';

export type Appointment = {
  id: string;
  idempotencyKey: string;
  studioCode: string;
  artistId: string;
  station?: string;
  designId: string;
  clientId: string;
  start: string; // ISO
  end: string; // ISO
  expectedRevenue: number;
  state: AppointmentState;
  holdUntil?: string;
  version: number;
  dataSource: DataSource;
};
