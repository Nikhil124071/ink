/** AI gateway tests with SYNTHETIC conversations only (no real client data, no paid calls). */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { assist, costUsd, geminiProvider } from '../server/ai/gateway';
import { rulesAssist } from '../server/ai/rules';
import type { Provider, Turn } from '../server/ai/types';
import type { Db } from '../server/db';
import { freshDb } from './helpers/db';

const NOW = Date.parse('2026-11-30T09:00:00Z');
const t = (who: Turn['who'], minsAgo: number, text: string): Turn => ({ who, at: new Date(NOW - minsAgo * 60_000).toISOString(), text });

const ANGRY: Turn[] = [
  t('artist', 3000, 'Hi, starting your Shiva design this week.'),
  t('client', 400, 'Any update on my design?'),
  t('client', 300, 'Still waiting, no reply for days??'),
  t('client', 200, 'Thinking of asking for my advance back. Very disappointed.'),
];
const HAPPY: Turn[] = [t('artist', 120, 'Here is version 1 of your lotus.'), t('client', 100, 'Love it, looks perfect! Approved, go ahead.'), t('artist', 90, 'Great, booking your session.')];

const ok = (name: Provider['name'], label = 'Neutral'): Provider => ({
  name,
  model: `${name}-test`,
  available: () => true,
  assist: async () => ({ result: { mood: { label: label as never, score: 55, reason: 'test', confidence: 0.8 }, drafts: ['a', 'b', 'c'] }, model: `${name}-test`, inputTokens: 100, outputTokens: 50 }),
});
const broken = (name: Provider['name']): Provider => ({ name, model: `${name}-x`, available: () => true, assist: async () => { throw new Error('down'); } });
const env = (extra: Record<string, string> = {}) => ({ AI_PROVIDERS: 'gemini,anthropic', AI_REAL_DATA_APPROVED: 'true', ...extra }) as NodeJS.ProcessEnv;

describe('rules engine (works with AI off)', () => {
  it('reads a chasing, refund-mentioning client as frustrated or critical', () => {
    const r = rulesAssist(ANGRY, NOW);
    expect(['Frustrated', 'Critical']).toContain(r.mood.label);
    expect(r.mood.reason).toMatch(/refund|chasing|unhappy/);
  });
  it('reads an approving client as happy or satisfied', () => {
    expect(['Happy', 'Satisfied']).toContain(rulesAssist(HAPPY, NOW).mood.label);
  });
  it('never invents a time: drafts carry blanks to fill', () => {
    expect(rulesAssist(ANGRY, NOW).drafts.every((d) => /\[[^\]]+\]/.test(d))).toBe(true);
  });
});

describe('gateway', () => {
  it('keeps real client chats away from AI until the owner approves', async () => {
    const r = await assist(ANGRY, { realClientData: true, purpose: 't', providers: [ok('gemini')], now: NOW, env: env({ AI_REAL_DATA_APPROVED: 'false' }) });
    expect(r.provider).toBe('rules');
    expect(r.note).toMatch(/owner approves/);
  });
  it('uses the first configured provider', async () => {
    const r = await assist(HAPPY, { realClientData: false, purpose: 't', providers: [ok('anthropic'), ok('gemini')], now: NOW, env: env() });
    expect(r.provider).toBe('gemini');
  });
  it('falls back to the next provider when one fails', async () => {
    const r = await assist(HAPPY, { realClientData: false, purpose: 't', providers: [broken('gemini'), ok('anthropic')], now: NOW, env: env() });
    expect(r.provider).toBe('anthropic');
  });
  it('answers from rules when every provider fails', async () => {
    const r = await assist(ANGRY, { realClientData: false, purpose: 't', providers: [broken('gemini'), broken('anthropic')], now: NOW, env: env() });
    expect(r.provider).toBe('rules');
    expect(r.drafts.length).toBe(3);
  });
  it('answers from rules when no provider has a key', async () => {
    const r = await assist(ANGRY, { realClientData: false, purpose: 't', now: NOW, env: env() });
    expect(r.provider).toBe('rules');
  });
});

describe('budget and usage', () => {
  let db: Db;
  beforeAll(async () => {
    db = await freshDb();
  }, 60_000);
  it('logs usage with cost', async () => {
    await assist(HAPPY, { db, realClientData: false, purpose: 'test', providers: [ok('gemini')], now: NOW, env: env() });
    const rows = await db.query<{ provider: string; result: string }>(`select provider, result from ai_usage`);
    expect(rows).toEqual([{ provider: 'gemini', result: 'ok' }]);
  });
  it('stops paid calls once the daily limit is spent', async () => {
    await db.query(`insert into ai_usage(provider, model, purpose, cost_usd, result) values ('anthropic','claude-opus-5-5','test',6,'ok')`);
    const r = await assist(HAPPY, { db, realClientData: false, purpose: 't', providers: [ok('gemini')], now: NOW, env: env({ AI_DAILY_LIMIT_USD: '5' }) });
    expect(r.provider).toBe('rules');
    expect(r.note).toMatch(/budget/);
  });
  it('parallel calls cannot overshoot the budget (atomic reservation)', async () => {
    const later = NOW + 86_400_000; // a fresh day
    const rs = await Promise.all(Array.from({ length: 6 }, () => assist(HAPPY, { db, realClientData: false, purpose: 't', providers: [ok('gemini')], now: later, env: env({ AI_DAILY_LIMIT_USD: '0.1', AI_RESERVE_USD: '0.05' }) })));
    expect(rs.filter((r) => r.provider === 'gemini').length).toBe(2);
    expect(rs.filter((r) => r.provider === 'rules').every((r) => /budget/.test(r.note ?? ''))).toBe(true);
  });
  it('prices calls per model', () => {
    expect(costUsd('claude-opus-5-5', 1_000_000, 0)).toBe(4);
    expect(costUsd('claude-haiku-5-5', 0, 1_000_000)).toBe(0.5);
  });
});

describe('gemini adapter', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('parses structured output and token usage', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ mood: { label: 'Frustrated', score: 140, reason: 'Chasing', confidence: 2 }, drafts: ['x', 'y', 'z', 'w'] }) }] } }],
      usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 120 },
    }), { headers: { 'content-type': 'application/json' } })));
    const out = await geminiProvider({ GEMINI_API_KEY: 'test' } as NodeJS.ProcessEnv).assist({ system: 's', user: 'u', timeoutMs: 1000 });
    expect(out.result.mood.score).toBe(100); // clamped
    expect(out.result.mood.confidence).toBe(1);
    expect(out.result.drafts).toHaveLength(3);
    expect(out.inputTokens).toBe(900);
  });
});

import { benchmarkCases, scoreCase, summarise } from '../server/ai/benchmark';
describe('benchmark harness (synthetic)', () => {
  it('has at least 50 labelled cases across tones and languages', () => {
    const c = benchmarkCases();
    expect(c.length).toBeGreaterThanOrEqual(50);
    expect(new Set(c.map((x) => x.expect))).toEqual(new Set(['positive', 'neutral', 'negative']));
  });
  it('flags a draft that invents a time the client never mentioned', () => {
    const c = benchmarkCases()[0];
    const s = scoreCase(c, { mood: { label: 'Happy', score: 90, reason: 'x', confidence: 0.9 }, drafts: ['See you tomorrow at 5 pm'], provider: 'rules', model: 'x' }, 10);
    expect(s.hallucinations).toBeGreaterThan(0);
  });
  it('scores the rules engine end to end', async () => {
    const rows = [];
    for (const c of benchmarkCases()) rows.push(scoreCase(c, await assist(c.turns, { realClientData: false, purpose: 'b', providers: [], env: env({ AI_PROVIDERS: 'none' }), now: Date.parse('2026-11-30T08:00:00Z') }), 1));
    const s = summarise(rows, { inT: 0, outT: 0, usd: 0 });
    expect(s.structuredValidPct).toBe(100);
    expect(s.draftsWithInventedCommitments).toBe(0);
  });
});
