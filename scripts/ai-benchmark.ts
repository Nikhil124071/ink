/**
 * Runs the 50-case synthetic benchmark against every configured provider plus the rules engine.
 *   GEMINI_API_KEY=... GEMINI_MODEL=... ANTHROPIC_API_KEY=... ANTHROPIC_MODEL=... npm run ai:benchmark
 * Writes docs/ai-benchmark.md. Spends real (small) money for each provider with a key.
 */
import { writeFileSync } from 'node:fs';
import { anthropicProvider, assist, costUsd, geminiProvider } from '../server/ai/gateway';
import { benchmarkCases, scoreCase, summarise } from '../server/ai/benchmark';
import type { Provider } from '../server/ai/types';

const cases = benchmarkCases();
const providers: (Provider | 'rules')[] = ['rules', ...[geminiProvider(), anthropicProvider()].filter((p) => p.available())];
const report: string[] = ['# AI benchmark (synthetic conversations)', '', `Run ${new Date().toISOString()} · ${cases.length} cases · no real client data.`, ''];
for (const p of providers) {
  const name = p === 'rules' ? 'rules' : `${p.name}:${p.model}`;
  const rows = [];
  const usage = { inT: 0, outT: 0, usd: 0 };
  for (const c of cases) {
    const t = Date.now();
    try {
      const env = { ...process.env, AI_PROVIDERS: p === 'rules' ? 'none' : p.name, AI_REAL_DATA_APPROVED: 'true', AI_DAILY_LIMIT_USD: '1000' };
      const out = await assist(c.turns, { realClientData: false, purpose: 'benchmark', providers: p === 'rules' ? [] : [p], env, now: Date.parse('2026-11-30T08:00:00Z') });
      rows.push(scoreCase(c, out, Date.now() - t));
      if (out.usage) {
        usage.inT += out.usage.inputTokens;
        usage.outT += out.usage.outputTokens;
        usage.usd += out.usage.costUsd ?? NaN; // NaN = price not verified for this model
      }
    } catch {
      rows.push(scoreCase(c, null, Date.now() - t));
    }
  }
  const s = summarise(rows, usage);
  report.push(`## ${name}`, '', '| Metric | Value |', '| --- | --- |', ...Object.entries(s).map(([k, v]) => `| ${k} | ${typeof v === 'object' ? JSON.stringify(v) : v} |`), '');
  console.log(name, s);
}
report.push('costUsd NaN = no verified price for that model in server/ai/gateway.ts.', `Reference: ${costUsd('claude-haiku-5-5', 1e6, 1e6)} USD per 1M input + 1M output tokens for Claude Haiku 5.5 (Anthropic price table, cached 3 Nov 2026).`);
writeFileSync('docs/ai-benchmark.md', report.join('\n') + '\n');
