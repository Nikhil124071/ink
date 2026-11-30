/** Shapes returned by the API (server/designs.ts). */
export type DesignDto = {
  id: string;
  studioCode: string;
  clientName: string | null;
  artistId: string | null;
  artistName: string | null;
  category: string;
  complexity: 'small' | 'medium' | 'large' | 'complex';
  urgency: string;
  valueBand: string;
  coverUp: boolean;
  multiSession?: boolean;
  designDeadline: string | null;
  stage: string;
  stageSince: string | null;
  approvalStatus: string;
  chatSpace: string | null;
  sla: { status: 'ok' | 'warning' | 'breached'; waitingOn: string; waitingWorkingMin: number; breachAt: string | null };
  overdue: boolean;
  dataSource: 'live' | 'simulated' | 'test';
  tattooValue?: number;
  advanceReceived?: number;
  balance?: number;
};

export type Recommendation = {
  artistId: string;
  artistName: string;
  studioCode: string;
  crossStudio: boolean;
  score: number;
  reasons: string[];
  warnings: string[];
  estimatedReadyHours: number;
  eligible: boolean;
};

export type Summary = {
  scope: string;
  dataSource: string[];
  activeDesigns: number;
  overdue: number;
  unassigned: number;
  replyBreached: number;
  highValueAtRisk: number;
  byStage: Record<string, number>;
  byStudio: { studioCode: string; active: number; overdue: number; replyBreached: number }[];
  pendingRevenue?: number;
  outstandingBalance?: number;
};

export const stageLabel = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Short Indian-rupee label: ₹62,000 / ₹1.2L / ₹86.4L / ₹2.1Cr */
export function inr(n: number) {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(1)}Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}
