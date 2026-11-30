/** Registered-space Chat monitoring, against a mocked Chat API and a real (PGlite) database. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../server/db';
import { freshDb } from './helpers/db';
import { seedSimulated } from '../server/seed';
import { runChatSync, syncSpace, type ChatMsg, type FetchPage } from '../server/chat/sync';

// Monday 30 Nov 2026, 15:00 IST.
const NOW = new Date('2026-11-30T09:30:00Z');
const at = (minsAgo: number) => new Date(NOW.getTime() - minsAgo * 60_000).toISOString();
const msg = (space: string, n: number, minsAgo: number, who: 'client' | 'staff' | 'bot'): ChatMsg => ({
  name: `${space}/messages/${n}`,
  createTime: at(minsAgo),
  sender: who === 'bot' ? { name: 'users/app', type: 'BOT' } : { name: who === 'client' ? 'users/client1' : 'users/artist1', type: 'HUMAN' },
});

let db: Db;
beforeAll(async () => {
  db = await freshDb();
  await seedSimulated(db, { designs: 150 });
}, 120_000);

const classify = async (id: string) => (id === 'users/client1' ? 'client' : 'staff') as 'client' | 'staff';

/** A fake Chat API: messages per space, served in pages of `size`, honouring `after`. */
function fakeChat(data: Record<string, ChatMsg[]>, size = 2, calls: { space: string; after?: string }[] = []): FetchPage {
  return async (space, { after, pageToken }) => {
    calls.push({ space, after });
    const all = (data[space] ?? []).filter((m) => !after || m.createTime > after).sort((a, b) => a.createTime.localeCompare(b.createTime));
    const start = Number(pageToken ?? 0);
    const slice = all.slice(start, start + size);
    return { messages: slice, nextPageToken: start + size < all.length ? String(start + size) : undefined };
  };
}

async function link(id: string, space: string) {
  await db.query(`update designs set chat_space = $2, last_client_message_at = null, last_artist_message_at = null where id = $1`, [id, space]);
}

describe('single space', () => {
  it('reads all pages, ignores app messages, and saves a checkpoint', async () => {
    await link('SIM-DS0001', 'spaces/A');
    const data = { 'spaces/A': [msg('spaces/A', 1, 300, 'staff'), msg('spaces/A', 2, 200, 'client'), msg('spaces/A', 3, 190, 'bot'), msg('spaces/A', 4, 180, 'client'), msg('spaces/A', 5, 170, 'bot')] };
    const r = await syncSpace(db, 'SIM-DS0001', 'spaces/A', fakeChat(data, 2), classify, NOW);
    expect(r.newMessages).toBe(5);
    const s = (await db.query<{ last_message_name: string }>(`select last_message_name from chat_sync where design_id = 'SIM-DS0001'`))[0];
    expect(s.last_message_name).toBe('spaces/A/messages/5');
  });
  it('treats an AI auto-reply as no reply: the SLA breaches and escalates once', async () => {
    // Client waited 180 working minutes; only the app answered.
    const d = (await db.query<{ last_client_message_at: string }>(`select last_client_message_at from designs where id = 'SIM-DS0001'`))[0];
    expect(new Date(d.last_client_message_at).toISOString()).toBe(at(180));
    const esc = await db.query(`select issue, owner_role from escalations where design_id = 'SIM-DS0001'`);
    expect(esc).toEqual([{ issue: 'delayed_artist_response', owner_role: 'team_leader' }]);
  });
  it('is incremental: a second run asks only for newer messages and adds nothing', async () => {
    const calls: { space: string; after?: string }[] = [];
    const data = { 'spaces/A': [msg('spaces/A', 1, 300, 'staff'), msg('spaces/A', 5, 170, 'bot')] };
    const r = await syncSpace(db, 'SIM-DS0001', 'spaces/A', fakeChat(data, 2, calls), classify, NOW);
    expect(calls[0].after).toBe(at(170));
    expect(r.newMessages).toBe(0);
  });
  it('never duplicates the escalation or notification on later runs', async () => {
    await syncSpace(db, 'SIM-DS0001', 'spaces/A', fakeChat({}), classify, NOW);
    const n = await db.query<{ to_role: string | null }>(`select to_role from notifications where design_id = 'SIM-DS0001' and status <> 'marker' order by to_role`);
    expect(n.map((x) => x.to_role).sort()).toEqual(['artist', 'design_ops_manager', 'studio_manager']); // exactly these, once each
  });
  it('stops the alarm once a person replies', async () => {
    await link('SIM-DS0002', 'spaces/B');
    const data = { 'spaces/B': [msg('spaces/B', 1, 300, 'client'), msg('spaces/B', 2, 10, 'staff')] };
    const r = await syncSpace(db, 'SIM-DS0002', 'spaces/B', fakeChat(data), classify, NOW);
    expect(r.breached).toBe(false);
  });
});

describe('scheduled run', () => {
  it('covers every registered space (well past 40) and records failures without stopping', async () => {
    const ids = (await db.query<{ id: string }>(`select id from designs where stage not in ('closed','cancelled') and chat_space is null order by id limit 120`)).map((r) => r.id);
    const data: Record<string, ChatMsg[]> = {};
    for (const [i, id] of ids.entries()) {
      await link(id, `spaces/S${i}`);
      data[`spaces/S${i}`] = [msg(`spaces/S${i}`, 1, 30, 'client'), msg(`spaces/S${i}`, 2, 20, 'staff')];
    }
    const flaky: FetchPage = async (space, o) => {
      if (space === 'spaces/S7') throw new Error('Chat 403: not a member');
      return fakeChat(data)(space, o);
    };
    const r = await runChatSync(db, flaky, classify, { now: NOW });
    expect(r.registered).toBeGreaterThanOrEqual(120);
    expect(r.synced).toBeGreaterThanOrEqual(119);
    expect(r.failed).toBe(1);
    const bad = await db.query<{ status: string; failures: number }>(`select status, failures from chat_sync where space = 'spaces/S7'`);
    expect(bad[0]).toEqual({ status: 'error', failures: 1 });
  });
  it('skips archived and closed designs', async () => {
    await db.query(`update designs set archived_at = now() where chat_space = 'spaces/S0'`);
    const calls: { space: string }[] = [];
    await runChatSync(db, fakeChat({}, 2, calls), classify, { now: NOW });
    expect(calls.some((c) => c.space === 'spaces/S0')).toBe(false);
  });
});
