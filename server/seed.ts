/**
 * Seeds a development/test database with SIMULATED records only (data_source='simulated',
 * names start with "Sim"). Never run against production: guarded below.
 */
import { generateFixtures } from '../src/core/simulator';
import type { Role } from '../src/core/domain';
import { isProduction, type Db } from './db';

/** Test personas, one per role, used by the dev role switcher and the permission tests. */
export const DEV_USERS: { email: string; name: string; role: Role; studios: string[]; clusters: string[]; artistId?: string }[] = [
  { email: 'admin@sim.aliens.test', name: 'Sim Admin', role: 'system_admin', studios: ['*'], clusters: [] },
  { email: 'director@sim.aliens.test', name: 'Sim Director', role: 'director', studios: ['*'], clusters: [] },
  { email: 'designops@sim.aliens.test', name: 'Sim Design Ops', role: 'design_ops_manager', studios: ['*'], clusters: [] },
  { email: 'revenue@sim.aliens.test', name: 'Sim Revenue Director', role: 'director_revenue', studios: ['*'], clusters: [] },
  { email: 'cm@sim.aliens.test', name: 'Sim Cluster Manager', role: 'cluster_manager', studios: [], clusters: ['SIM-C1'] },
  { email: 'sm@sim.aliens.test', name: 'Sim Studio Manager', role: 'studio_manager', studios: ['SIM01'], clusters: [] },
  { email: 'tl@sim.aliens.test', name: 'Sim Team Leader', role: 'team_leader', studios: ['SIM01'], clusters: [] },
  { email: 'ces@sim.aliens.test', name: 'Sim CES', role: 'ces', studios: ['SIM01', 'SIM02'], clusters: [] },
  { email: 'artist@sim.aliens.test', name: 'Sim Artist 001', role: 'artist', studios: ['SIM01'], clusters: [], artistId: 'SIM-A001' },
  { email: 'artist2@sim.aliens.test', name: 'Sim Artist 002', role: 'artist', studios: ['SIM01'], clusters: [], artistId: 'SIM-A002' },
];

export async function seedSimulated(db: Db, opts: { designs?: number } = {}) {
  if (isProduction()) throw new Error('Refusing to seed simulated data in production.');
  const exists = await db.query<{ n: number }>(`select count(*)::int n from studios where data_source = 'simulated'`);
  if (exists[0].n > 0) return;
  const f = generateFixtures({ designs: opts.designs ?? 600 });

  await db.tx(async (t) => {
    for (const c of ['SIM-C1', 'SIM-C2', 'SIM-C3']) await t.query(`insert into clusters values ($1, $2, 'simulated')`, [c, `Sim cluster ${c.slice(-1)}`]);
    for (const s of f.studios)
      await t.query(`insert into studios(code,name,cluster_id,category,active,data_source) values ($1,$2,$3,$4,true,'simulated')`, [s.code, s.name, s.clusterId, s.category]);
    for (const u of DEV_USERS)
      await t.query(`insert into users(email,name,role,studio_codes,cluster_ids) values ($1,$2,$3,$4,$5)`, [u.email, u.name, u.role, u.studios, u.clusters]);
    for (const a of f.artists) {
      const userId = DEV_USERS.find((u) => u.artistId === a.id)?.email;
      await t.query(
        `insert into artists(id,user_id,name,studio_code,level,weekly_hours,weekly_off,cross_studio,data_source)
         values ($1,(select id from users where email=$2),$3,$4,$5,$6,$7,$8,'simulated')`,
        [a.id, userId ?? null, a.name, a.studioCode, a.level, a.weeklyHours, a.weeklyOff, a.crossStudio],
      );
      for (const [skill, level] of Object.entries(a.skills))
        await t.query(`insert into artist_skills(artist_id,skill,level) values ($1,$2,$3) on conflict do nothing`, [a.id, skill, level]);
    }
    for (const d of f.designs) {
      await t.query(`insert into clients(id,display_name,data_source) values ($1,$2,'simulated')`, [d.clientId, `Sim Client ${d.clientId.slice(-4)}`]);
      await t.query(
        `insert into designs(id,studio_code,client_id,client_name,artist_id,category,complexity,urgency,value_band,cover_up,multi_session,
           tattoo_value,advance_received,design_deadline,stage,stage_since,waiting_on,last_client_message_at,last_artist_message_at,data_source,created_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'simulated',$20)`,
        [d.id, d.studioCode, d.clientId, `Sim Client ${d.clientId.slice(-4)}`, d.artistId ?? null, d.category, d.complexity, d.urgency, d.valueBand,
          d.coverUp, d.multiSession, d.tattooValue, d.advanceReceived, d.designDeadline, d.stage, d.stageSince, d.waitingOn,
          d.lastClientMessageAt, d.lastArtistMessageAt ?? null, d.createdAt],
      );
    }
    const { ESCALATION_RULES } = await import('../src/core/sla');
    for (const r of ESCALATION_RULES)
      await t.query(`insert into sla_rules values ($1,$2,$3,$4,$5,$6) on conflict do nothing`, [r.issue, r.label, r.primaryOwner, r.escalationOwner, r.responseLimitMin, r.resolutionLimitMin]);
  });
}
