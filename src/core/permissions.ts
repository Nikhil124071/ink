/**
 * Role-based access control (§40). Enforced on the server (api/), mirrored in the UI
 * only to hide buttons a person cannot use. Hiding a button is never the control.
 */
import type { Role, User } from './domain';

export const ACTIONS = [
  'view',
  'create',
  'assign',
  'edit',
  'approve',
  'escalate',
  'export',
  'manage_users',
  'change_config',
  'view_financials',
  'cross_studio',
] as const;
export type Action = (typeof ACTIONS)[number];

type Scope = 'none' | 'own' | 'studio' | 'cluster' | 'all';

/**
 * The permissions matrix. `own` = records assigned to the user (an artist's designs,
 * a client's own design); `studio` / `cluster` = the user's studios / clusters.
 */
export const MATRIX: Record<Role, Partial<Record<Action, Scope>>> = {
  system_admin: { view: 'all', create: 'all', assign: 'all', edit: 'all', approve: 'all', escalate: 'all', export: 'all', manage_users: 'all', change_config: 'all', view_financials: 'all', cross_studio: 'all' },
  director: { view: 'all', create: 'all', assign: 'all', edit: 'all', approve: 'all', escalate: 'all', export: 'all', manage_users: 'all', change_config: 'all', view_financials: 'all', cross_studio: 'all' },
  director_artistry: { view: 'all', assign: 'all', edit: 'all', approve: 'all', escalate: 'all', export: 'all', change_config: 'all', cross_studio: 'all' },
  director_revenue: { view: 'all', escalate: 'all', export: 'all', view_financials: 'all', cross_studio: 'all' },
  design_ops_manager: { view: 'all', create: 'all', assign: 'all', edit: 'all', approve: 'all', escalate: 'all', export: 'all', change_config: 'all', view_financials: 'all', cross_studio: 'all' },
  design_head: { view: 'all', assign: 'all', edit: 'all', approve: 'all', escalate: 'all', export: 'all', cross_studio: 'all' },
  artist_manager: { view: 'all', assign: 'all', edit: 'all', escalate: 'all', cross_studio: 'all' },
  cluster_manager: { view: 'cluster', create: 'cluster', assign: 'cluster', edit: 'cluster', approve: 'cluster', escalate: 'cluster', export: 'cluster', view_financials: 'cluster', cross_studio: 'cluster' },
  studio_manager: { view: 'studio', create: 'studio', assign: 'studio', edit: 'studio', approve: 'studio', escalate: 'studio', export: 'studio', view_financials: 'studio' },
  team_leader: { view: 'studio', edit: 'studio', escalate: 'studio' },
  lead_designer: { view: 'studio', edit: 'studio', approve: 'studio', escalate: 'studio' },
  artist: { view: 'own', edit: 'own', escalate: 'own' },
  ces: { view: 'studio', create: 'studio', escalate: 'studio' },
  client: { view: 'own', approve: 'own' },
};

export type Target = {
  studioCode: string;
  clusterId?: string;
  /** User ids that "own" the record (assigned artist, the client). */
  ownerIds?: string[];
};

/** Can this user do `action` on `target`? Inactive users can do nothing. */
export function can(user: User, action: Action, target?: Target): boolean {
  if (!user.active) return false;
  const scope = MATRIX[user.role][action] ?? 'none';
  if (scope === 'none') return false;
  // No target = "can this role do this at all" (used to show or hide a button).
  if (scope === 'all' || !target) return true;
  switch (scope) {
    case 'cluster':
      return !!target.clusterId && user.clusterIds.includes(target.clusterId);
    case 'studio':
      return user.studioCodes.includes('*') || user.studioCodes.includes(target.studioCode);
    case 'own':
      return !!target.ownerIds?.includes(user.id);
  }
}

/** Throws a 403-style error; use in every server handler. */
export class ForbiddenError extends Error {
  status = 403;
}
export function assertCan(user: User, action: Action, target?: Target) {
  if (!can(user, action, target)) throw new ForbiddenError(`Not allowed: ${action}${target ? ` on ${target.studioCode}` : ''}`);
}
