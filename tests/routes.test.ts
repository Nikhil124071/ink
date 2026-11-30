/** Every API route must be reachable on Vercel: an api/ file (static or [dynamic]) for each path. */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PUBLIC_ROUTES, ROUTES } from '../server/router';

function vercelFileFor(segments: string[], dir = 'api'): boolean {
  if (!segments.length) return false;
  const [head, ...rest] = segments;
  const entries = existsSync(dir) ? readdirSync(dir) : [];
  const dynamic = entries.filter((e) => /^\[.+\](\.ts)?$/.test(e));
  if (!rest.length) return entries.includes(`${head}.ts`) || existsSync(join(dir, head, 'index.ts')) || dynamic.some((e) => e.endsWith('.ts'));
  return (existsSync(join(dir, head)) && vercelFileFor(rest, join(dir, head))) || dynamic.some((e) => !e.endsWith('.ts') && vercelFileFor(rest, join(dir, e)));
}

describe('deployment coverage', () => {
  it('has a Vercel entry file for every router path', () => {
    const paths = ROUTES().map((r) =>
      r.split(' ')[1].replaceAll('([^\\/]+)', 'X').replaceAll('([^/]+)', 'X').replace(/^\^\\\/api\\\//, '').replace(/\\\/\?\$$/, '').replace(/\\\//g, '/'),
    );
    const missing = paths.filter((p) => !vercelFileFor(p.split('/')));
    expect(missing).toEqual([]);
  });
  it('has a Vercel entry file for every public client-link path', () => {
    const paths = PUBLIC_ROUTES().map((r) =>
      r.split(' ')[1].replaceAll('([\\w-]+)', 'X').replace(/^\^\\\/api\\\//, '').replace(/\\\/\?\$$/, '').replace(/\\\//g, '/'),
    );
    expect(paths.filter((p) => !vercelFileFor(p.split('/')))).toEqual([]);
  });
});
