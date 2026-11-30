import { describe, expect, it } from 'vitest';
import type { User } from '../src/core/domain';
import { recommendArtists } from '../src/core/allocation';
import { can } from '../src/core/permissions';
import { generateFixtures } from '../src/core/simulator';
import { assessReply, escalationState, ESCALATION_RULES } from '../src/core/sla';
import { addWorkingMinutes, DEFAULT_CALENDAR, isOpenAt, workingMinutesBetween } from '../src/core/workingTime';

// 2026-11-30 is a Monday. IST = UTC+5:30, so 10:00 IST = 04:30Z and 21:30 IST = 16:00Z.
const IST = (d: string, hm: string) => new Date(`${d}T${hm}:00+05:30`).toISOString();

describe('working time (10:00–21:30 IST, Sunday off)', () => {
  it('counts only open hours on a working day', () => {
    expect(workingMinutesBetween(IST('2026-11-30', '09:00'), IST('2026-11-30', '11:00'))).toBe(60);
    expect(workingMinutesBetween(IST('2026-11-30', '21:00'), IST('2026-11-30', '23:00'))).toBe(30);
  });
  it('skips the night and Sunday', () => {
    // Sat 21:00 -> Mon 10:30 = 30 min Sat + 0 Sun + 30 min Mon
    expect(workingMinutesBetween(IST('2026-11-28', '21:00'), IST('2026-11-30', '10:30'))).toBe(60);
  });
  it('skips configured holidays', () => {
    const cal = { ...DEFAULT_CALENDAR, holidays: ['2026-11-30'] };
    expect(workingMinutesBetween(IST('2026-11-30', '10:00'), IST('2026-11-30', '12:00'), cal)).toBe(0);
  });
  it('adds working minutes across a closed night', () => {
    expect(addWorkingMinutes(IST('2026-11-30', '21:00'), 60).toISOString()).toBe(IST('2026-12-01', '10:30'));
  });
  it('adds across Sunday', () => {
    expect(addWorkingMinutes(IST('2026-11-28', '21:00'), 60).toISOString()).toBe(IST('2026-11-30', '10:30'));
  });
  it('knows when the studio is open', () => {
    expect(isOpenAt(IST('2026-11-30', '10:00'))).toBe(true);
    expect(isOpenAt(IST('2026-11-30', '21:30'))).toBe(false);
    expect(isOpenAt(IST('2026-11-29', '12:00'))).toBe(false); // Sunday
  });
});

describe('reply SLA (2 working hours)', () => {
  const now = IST('2026-11-30', '13:00');
  it('is ok when staff replied after the client', () => {
    expect(assessReply(IST('2026-11-30', '10:00'), IST('2026-11-30', '10:05'), now).status).toBe('ok');
  });
  it('warns the artist after 1 working hour', () => {
    const a = assessReply(IST('2026-11-30', '11:30'), undefined, now);
    expect(a.status).toBe('warning');
    expect(a.notify).toEqual(['artist']);
  });
  it('breaches after 2 working hours and notifies artist, SM and Design Ops only', () => {
    const a = assessReply(IST('2026-11-30', '10:30'), IST('2026-11-30', '10:00'), now);
    expect(a.status).toBe('breached');
    expect(a.notify).toEqual(['artist', 'studio_manager', 'design_ops_manager']);
  });
  it('does not count overnight hours (client wrote at 21:15)', () => {
    const a = assessReply(IST('2026-11-30', '21:15'), undefined, IST('2026-12-01', '11:00'));
    expect(a.waitingWorkingMin).toBe(75);
    expect(a.status).toBe('warning');
  });
});

describe('escalation rules (migrated from ADI SLA_Rules)', () => {
  it('has all 11 rules', () => expect(ESCALATION_RULES).toHaveLength(11));
  it('moves to the escalation owner when the response limit passes unacknowledged', () => {
    const s = escalationState('customer_dissatisfaction', IST('2026-11-30', '10:00'), undefined, IST('2026-11-30', '11:30'));
    expect(s.level).toBe(1);
    expect(s.ownerRole).toBe('cluster_manager');
  });
  it('stays with the primary owner once acknowledged within limits', () => {
    const s = escalationState('customer_dissatisfaction', IST('2026-11-30', '10:00'), IST('2026-11-30', '10:20'), IST('2026-11-30', '11:30'));
    expect(s.level).toBe(0);
    expect(s.ownerRole).toBe('studio_manager');
  });
});

describe('permissions (server-enforced matrix)', () => {
  const u = (role: User['role'], studios: string[], extra: Partial<User> = {}): User => ({
    id: 'u1', email: 'x@example.com', name: 'X', role, studioCodes: studios, clusterIds: [], active: true, ...extra,
  });
  it('studio manager sees own studio only', () => {
    expect(can(u('studio_manager', ['BLR']), 'view', { studioCode: 'BLR' })).toBe(true);
    expect(can(u('studio_manager', ['BLR']), 'view', { studioCode: 'HYD' })).toBe(false);
  });
  it('artist sees only designs assigned to them', () => {
    expect(can(u('artist', ['BLR']), 'view', { studioCode: 'BLR', ownerIds: ['u1'] })).toBe(true);
    expect(can(u('artist', ['BLR']), 'view', { studioCode: 'BLR', ownerIds: ['u2'] })).toBe(false);
  });
  it('artist and client cannot see financials', () => {
    expect(can(u('artist', ['BLR']), 'view_financials')).toBe(false);
    expect(can(u('client', []), 'view_financials')).toBe(false);
  });
  it('cluster manager limited to their cluster', () => {
    const cm = u('cluster_manager', [], { clusterIds: ['south'] });
    expect(can(cm, 'assign', { studioCode: 'BLR', clusterId: 'south' })).toBe(true);
    expect(can(cm, 'assign', { studioCode: 'BOM', clusterId: 'west' })).toBe(false);
  });
  it('inactive users can do nothing', () => {
    expect(can(u('director', ['*'], { active: false }), 'view', { studioCode: 'BLR' })).toBe(false);
  });
  it('only admin-level roles manage users', () => {
    expect(can(u('studio_manager', ['BLR']), 'manage_users')).toBe(false);
    expect(can(u('system_admin', ['*']), 'manage_users')).toBe(true);
  });
});

describe('simulator fixtures', () => {
  const f = generateFixtures();
  it('creates 14 studios, 140 artists, 600 designs', () => {
    expect([f.studios.length, f.artists.length, f.designs.length]).toEqual([14, 140, 600]);
  });
  it('marks every record as simulated with a Sim name', () => {
    expect([...f.studios, ...f.artists, ...f.designs].every((x) => x.dataSource === 'simulated')).toBe(true);
    expect(f.artists.every((a) => a.name.startsWith('Sim '))).toBe(true);
  });
  it('is deterministic', () => {
    expect(generateFixtures().designs[17]).toEqual(f.designs[17]);
  });
});

describe('allocation', () => {
  const f = generateFixtures();
  const loads = f.artists.map((a, i) => ({ artistId: a.id, pendingDesignHours: i % 7, freeHours: 10 + (i % 5) * 4, onTimeRate: 0.8 }));
  const req = { studioCode: 'SIM01', category: 'Japanese', complexity: 'large' as const, urgency: 'normal' as const, valueBand: 'high_value' as const, coverUp: false };
  const recs = recommendArtists(req, f.artists, loads);
  it('returns ranked recommendations with reasons', () => {
    expect(recs.length).toBeGreaterThan(0);
    expect(recs.every((r) => r.reasons.length + r.warnings.length > 0)).toBe(true);
  });
  it('ranks eligible own-studio artists before cross-studio ones', () => {
    const firstCross = recs.findIndex((r) => r.crossStudio);
    const lastOwn = recs.map((r) => !r.crossStudio && r.eligible).lastIndexOf(true);
    if (firstCross !== -1 && lastOwn !== -1) expect(lastOwn).toBeLessThan(firstCross);
  });
  it('never marks an under-levelled artist eligible for complex work', () => {
    const complex = recommendArtists({ ...req, complexity: 'complex' }, f.artists, loads, 50);
    const byId = new Map(f.artists.map((a) => [a.id, a]));
    expect(complex.filter((r) => r.eligible).every((r) => ['expert', 'pro'].includes(byId.get(r.artistId)!.level))).toBe(true);
  });
});

import { redactSecrets } from '../src/core/redact';
describe('secret redaction for exported Apps Script', () => {
  it('removes keys, tokens, webhooks and secret-named values; keeps ordinary code', () => {
    const src = [
      "const GEMINI_KEY = 'AIzaSyA1234567890abcdefghijklmnopqrstuv';",
      'var apiKey = "my-super-secret-value";',
      "headers: { Authorization: 'Bearer ya29.a0AfH6SMBabcdefghijklmnopqrstuvwxyz' }",
      "const hook = 'https://chat.googleapis.com/v1/spaces/AAAA/messages?key=k&token=t';",
      '-----BEGIN PRIVATE KEY-----\nMIIEv\n-----END PRIVATE KEY-----',
      "function onOpen() { SpreadsheetApp.getUi().createMenu('ADI'); }",
    ].join('\n');
    const r = redactSecrets(src);
    expect(r.source).not.toMatch(/AIzaSy|my-super-secret|ya29\.|token=t|MIIEv/);
    expect(r.source).toContain("function onOpen() { SpreadsheetApp.getUi().createMenu('ADI'); }");
    expect(r.redactions).toBeGreaterThanOrEqual(5);
  });
});
