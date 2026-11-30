/**
 * Synthetic fixtures (§44): 14 studios, 140 artists, 600 active designs by default.
 * Deterministic (seeded) so tests are repeatable. Every record is dataSource 'simulated'
 * and every name starts with "Sim", so nothing here can be mistaken for live data.
 * These are test fixtures, not real headcounts.
 */
import type { Artist, Complexity, Design, DesignStage, Studio, Urgency } from './domain';

export const STYLES = [
  'Realism', 'Black & Grey', 'Japanese', 'Traditional', 'Neo-traditional', 'Fine line', 'Script', 'Mandala',
  'Geometric', 'Dotwork', 'Watercolour', 'Portrait', 'Spiritual', 'Minimal', 'Tribal', 'Trash polka',
  'Lettering', 'Cover-up', 'Colour realism',
];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Fixtures = { studios: Studio[]; artists: Artist[]; designs: Design[] };

export function generateFixtures(opts: { studios?: number; artistsPerStudio?: number; designs?: number; seed?: number; now?: number } = {}): Fixtures {
  const nStudios = opts.studios ?? 14;
  const perStudio = opts.artistsPerStudio ?? 10;
  const nDesigns = opts.designs ?? 600;
  const now = opts.now ?? Date.parse('2026-11-30T06:00:00Z');
  const r = rng(opts.seed ?? 20261130);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const pad = (n: number, w: number) => String(n).padStart(w, '0');

  const studios: Studio[] = Array.from({ length: nStudios }, (_, i) => ({
    code: `SIM${pad(i + 1, 2)}`,
    name: `Sim Studio ${i + 1}`,
    clusterId: `SIM-C${(i % 3) + 1}`,
    category: (['A+', 'A', 'B+', 'B'] as const)[i % 4],
    active: true,
    timezone: 'Asia/Kolkata',
    dataSource: 'simulated',
  }));

  const levels: Artist['level'][] = ['junior', 'senior', 'senior', 'expert', 'pro', 'intern'];
  const artists: Artist[] = studios.flatMap((st, si) =>
    Array.from({ length: perStudio }, (_, j) => {
      const skills: Artist['skills'] = {};
      for (let k = 0; k < 4; k++) skills[pick(STYLES)] = (1 + Math.floor(r() * 5)) as 1 | 2 | 3 | 4 | 5;
      return {
        id: `SIM-A${pad(si * perStudio + j + 1, 3)}`,
        name: `Sim Artist ${pad(si * perStudio + j + 1, 3)}`,
        studioCode: st.code,
        level: levels[j % levels.length],
        weeklyHours: 48,
        weeklyOff: [pick(['Mon', 'Tue', 'Wed', 'Thu'] as const)],
        crossStudio: r() < 0.3,
        skills,
        active: true,
        dataSource: 'simulated' as const,
      };
    }),
  );

  const stages: DesignStage[] = ['request_raised', 'artist_assigned', 'briefing', 'in_progress', 'first_draft_shared', 'client_feedback', 'revision', 'approved', 'appointment_confirmed'];
  const complexities: Complexity[] = ['small', 'small', 'medium', 'medium', 'large', 'complex'];
  const urgencies: Urgency[] = ['normal', 'normal', 'normal', 'priority', 'express', 'escalated'];

  const designs: Design[] = Array.from({ length: nDesigns }, (_, i) => {
    const st = studios[i % nStudios];
    const stage = pick(stages);
    const assigned = stage !== 'request_raised';
    const pool = artists.filter((a) => a.studioCode === st.code);
    const value = Math.round((5 + r() * 120) * 1000);
    const created = now - Math.floor(r() * 21) * 86_400_000 - Math.floor(r() * 10) * 3_600_000;
    const lastClient = created + Math.floor(r() * 5) * 86_400_000;
    const artistReplied = r() < 0.6;
    return {
      id: `SIM-DS${pad(i + 1, 4)}`,
      studioCode: st.code,
      clientId: `SIM-CL${pad(i + 1, 4)}`,
      artistId: assigned ? pick(pool).id : undefined,
      category: pick(STYLES),
      complexity: pick(complexities),
      urgency: pick(urgencies),
      valueBand: value >= 35000 ? 'high_value' : 'standard',
      coverUp: r() < 0.1,
      multiSession: value > 80000,
      tattooValue: value,
      advanceReceived: Math.round(value * (0.1 + r() * 0.3) / 500) * 500,
      // 3–17 days after the request: a realistic mix of overdue, due today and upcoming.
      designDeadline: new Date(created + (3 + Math.floor(r() * 15)) * 86_400_000).toISOString(),
      stage,
      stageSince: new Date(lastClient).toISOString(),
      lastClientMessageAt: new Date(lastClient).toISOString(),
      lastArtistMessageAt: artistReplied ? new Date(lastClient + Math.floor(r() * 300) * 60_000).toISOString() : undefined,
      waitingOn: artistReplied ? 'client' : 'artist',
      dataSource: 'simulated' as const,
      createdAt: new Date(created).toISOString(),
    };
  });

  return { studios, artists, designs };
}
