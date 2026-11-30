/**
 * Artist allocation (§11). Deterministic scoring with a written reason for every
 * point, so a manager can see why and override with a recorded reason.
 * Own-studio artists are ranked before cross-studio ones.
 */
import type { Artist, Complexity, Design, Urgency } from './domain';

/** Estimated design effort in hours, by complexity (configurable later from the DB). */
export const EFFORT_HOURS: Record<Complexity, number> = { small: 2, medium: 4, large: 8, complex: 14 };

export type ArtistLoad = {
  artistId: string;
  /** Design hours already assigned and not yet done. */
  pendingDesignHours: number;
  /** Free design hours in the planning window (calendar minus tattoos, leave, offs). */
  freeHours: number;
  /** 0..1 rolling quality signals; undefined = no history yet. */
  onTimeRate?: number;
  firstDraftApprovalRate?: number;
  consecutiveWorkDays?: number;
};

export type Recommendation = {
  artistId: string;
  artistName: string;
  studioCode: string;
  crossStudio: boolean;
  score: number; // 0..100
  reasons: string[];
  warnings: string[];
  estimatedReadyHours: number;
  eligible: boolean;
};

type Request = Pick<Design, 'studioCode' | 'category' | 'complexity' | 'urgency' | 'valueBand' | 'coverUp'> & { multiSession?: boolean };

const LEVEL_RANK: Record<Artist['level'], number> = { intern: 1, junior: 2, senior: 3, expert: 4, pro: 5 };
const MIN_LEVEL: Record<Complexity, number> = { small: 1, medium: 2, large: 3, complex: 4 };
const URGENCY_WEIGHT: Record<Urgency, number> = { normal: 1, priority: 1.3, express: 1.6, escalated: 1.6 };

export function recommendArtists(req: Request, artists: Artist[], loads: ArtistLoad[], limit = 5): Recommendation[] {
  const effort = EFFORT_HOURS[req.complexity];
  const recs = artists
    .filter((a) => a.active && (a.studioCode === req.studioCode || a.crossStudio))
    .map((a): Recommendation => {
      const load = loads.find((l) => l.artistId === a.id) ?? { artistId: a.id, pendingDesignHours: 0, freeHours: 0 };
      const reasons: string[] = [];
      const warnings: string[] = [];
      const cross = a.studioCode !== req.studioCode;
      let score = 0;
      let eligible = true;

      // Skill in the requested style (0-35)
      const skill = a.skills[req.category] ?? 0;
      score += skill * 7;
      if (skill >= 4) reasons.push(`Strong in ${req.category} (${skill}/5)`);
      else if (skill >= 2) reasons.push(`Has ${req.category} experience (${skill}/5)`);
      else warnings.push(`No recorded ${req.category} skill`);
      if (req.coverUp) {
        const cu = a.skills['Cover-up'] ?? 0;
        score += cu * 2;
        if (cu < 3) warnings.push('Limited cover-up experience');
      }

      // Level vs complexity (hard gate)
      if (LEVEL_RANK[a.level] < MIN_LEVEL[req.complexity]) {
        eligible = false;
        warnings.push(`${a.level} level is below what a ${req.complexity} design needs`);
      } else score += 10;

      // Capacity (0-30): can they absorb this design?
      const spare = load.freeHours - load.pendingDesignHours;
      if (spare >= effort * 2) {
        score += 30;
        reasons.push(`${Math.round(spare)} free design hours`);
      } else if (spare >= effort) {
        score += 18;
        reasons.push(`Enough time (${Math.round(spare)} h free)`);
      } else {
        warnings.push(`Only ${Math.max(0, Math.round(spare))} h free for a ${effort} h design`);
        score += Math.max(0, spare) * 2;
      }

      // Quality history (0-20)
      if (load.onTimeRate !== undefined) {
        score += load.onTimeRate * 10;
        if (load.onTimeRate >= 0.9) reasons.push(`${Math.round(load.onTimeRate * 100)}% on time`);
        if (load.onTimeRate < 0.7) warnings.push(`On time only ${Math.round(load.onTimeRate * 100)}%`);
      }
      if (load.firstDraftApprovalRate !== undefined) score += load.firstDraftApprovalRate * 10;

      // Workload protection (§19)
      if ((load.consecutiveWorkDays ?? 0) >= 6) {
        score -= 10;
        warnings.push(`${load.consecutiveWorkDays} working days in a row`);
      }

      // Multi-session work: the same artist must hold several sessions, so continuity and headroom matter.
      if (req.multiSession) {
        if (cross) {
          score -= 6;
          warnings.push('Multi-session tattoo: a cross-studio artist means repeated travel');
        }
        if (spare < effort * 1.5) warnings.push('Little headroom for a multi-session project');
        else reasons.push('Has headroom for several sessions');
      }
      // Urgency: express and escalated work favour whoever can start soonest.
      if ((req.urgency === 'express' || req.urgency === 'escalated') && spare >= effort) {
        score += 5;
        reasons.push(`Can start ${req.urgency} work now`);
      }

      if (cross) {
        score -= 8;
        reasons.push(`Cross-studio from ${a.studioCode}`);
      }
      if (req.valueBand === 'high_value' && LEVEL_RANK[a.level] >= 4) {
        score += 5;
        reasons.push('Senior enough for a high-value tattoo');
      }

      const queueHours = load.pendingDesignHours + effort;
      const dailyDesignHours = Math.max(1, load.freeHours / 5);
      const estimatedReadyHours = Math.round((queueHours / dailyDesignHours) * 8 / URGENCY_WEIGHT[req.urgency]);

      return {
        artistId: a.id,
        artistName: a.name,
        studioCode: a.studioCode,
        crossStudio: cross,
        score: Math.max(0, Math.min(100, Math.round(score))),
        reasons,
        warnings,
        estimatedReadyHours,
        eligible,
      };
    });

  return recs
    .sort((x, y) => Number(y.eligible) - Number(x.eligible) || Number(x.crossStudio) - Number(y.crossStudio) || y.score - x.score)
    .slice(0, limit);
}
