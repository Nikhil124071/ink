/**
 * One router for every API path. Vercel files in api/ forward here, and so does the
 * local dev server, so production and development run the same code.
 */
import { archiveDesign, assignDesign, changeStage, createDesign, getDesign, linkChatSpace, listDesigns, recommendForDesign, summary } from './designs';
import { badRequest, endpoint, json, notFound, type Ctx } from './http';
import type { Db } from './db';
import { cancel, complete, confirm, expireHolds, listAppointments, recommendSlots, requestConfirmation, reschedule, reserve } from './appointments';
import { ROLE_LABEL } from '../src/core/domain';
import { ACTIONS, can } from '../src/core/permissions';

type Handler = (ctx: Ctx, params: Record<string, string>, url: URL) => Promise<Response>;
const routes: { method: string; pattern: RegExp; keys: string[]; handler: Handler }[] = [];
function route(method: string, path: string, handler: Handler) {
  const keys: string[] = [];
  const pattern = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$');
  routes.push({ method, pattern, keys, handler });
}

const body = async (ctx: Ctx) => {
  try {
    return await ctx.req.json();
  } catch {
    throw badRequest('Send a JSON body.');
  }
};
const flag = (u: URL, k: string) => u.searchParams.get(k) === '1' || u.searchParams.get(k) === 'true';

route('GET', '/api/me', async (ctx) =>
  json({
    id: ctx.user.id,
    email: ctx.user.email,
    name: ctx.user.name,
    role: ctx.user.role,
    roleLabel: ROLE_LABEL[ctx.user.role],
    studios: ctx.user.studioCodes,
    clusters: ctx.user.clusterIds,
    can: Object.fromEntries(ACTIONS.map((a) => [a, can(ctx.user, a)])),
  }),
);
route('GET', '/api/studios', async (ctx) => {
  const rows = await ctx.db.query<{ code: string; name: string; cluster_id: string }>(`select code, name, cluster_id from studios where active order by name`);
  return json(rows.filter((s) => can(ctx.user, 'view', { studioCode: s.code, clusterId: s.cluster_id })).map((s) => ({ code: s.code, name: s.name })));
});
route('GET', '/api/designs', async (ctx, _p, u) =>
  json(
    await listDesigns(ctx, {
      mine: flag(u, 'mine'),
      unassigned: flag(u, 'unassigned'),
      includeArchived: flag(u, 'archived'),
      stage: u.searchParams.get('stage') ?? undefined,
      studio: u.searchParams.get('studio') ?? undefined,
      limit: Number(u.searchParams.get('limit') ?? 100),
    }),
  ),
);
route('POST', '/api/designs', async (ctx) => {
  const r = await createDesign(ctx, await body(ctx));
  return json(r, r.created ? 201 : 200);
});
route('GET', '/api/designs/:id', async (ctx, p) => json(await getDesign(ctx, p.id)));
route('PATCH', '/api/designs/:id', async (ctx, p) => {
  const b = await body(ctx);
  return json(await changeStage(ctx, p.id, String(b.stage ?? ''), b.reason));
});
route('DELETE', '/api/designs/:id', async (ctx, p) => {
  const b = await body(ctx);
  return json(await archiveDesign(ctx, p.id, String(b.reason ?? '')));
});
route('GET', '/api/designs/:id/recommendations', async (ctx, p) => json(await recommendForDesign(ctx, p.id)));
route('POST', '/api/designs/:id/assign', async (ctx, p) => json(await assignDesign(ctx, p.id, await body(ctx))));
route('PUT', '/api/designs/:id/chat', async (ctx, p) => json(await linkChatSpace(ctx, p.id, String((await body(ctx)).space ?? ''))));
route('GET', '/api/designs/:id/slots', async (ctx, p, u) => json(await recommendSlots(ctx, p.id, { days: Number(u.searchParams.get('days') ?? 21) })));
route('GET', '/api/designs/:id/tasks', async (ctx, p) => {
  await getDesign(ctx, p.id); // permission check
  return json(await ctx.db.query(`select id, appointment_id as "appointmentId", step, to_char(due,'YYYY-MM-DD') as due, state, mandatory, owner_role as "ownerRole" from design_tasks where design_id = $1 order by due, id`, [p.id]));
});
route('GET', '/api/appointments', async (ctx, _p, u) =>
  json(await listAppointments(ctx, { studio: u.searchParams.get('studio') ?? undefined, from: u.searchParams.get('from') ?? undefined, to: u.searchParams.get('to') ?? undefined, designId: u.searchParams.get('design') ?? undefined, artistId: u.searchParams.get('artist') ?? undefined })),
);
route('POST', '/api/appointments', async (ctx) => {
  const r = await reserve(ctx, await body(ctx));
  return json(r, r.created ? 201 : 200);
});
route('POST', '/api/appointments/:id/request-confirmation', async (ctx, p) => json(await requestConfirmation(ctx, p.id)));
route('POST', '/api/appointments/:id/confirm', async (ctx, p) => json(await confirm(ctx, p.id, (await body(ctx)).evidence)));
route('POST', '/api/appointments/:id/cancel', async (ctx, p) => json(await cancel(ctx, p.id, (await body(ctx)).reason)));
route('POST', '/api/appointments/:id/complete', async (ctx, p) => json(await complete(ctx, p.id)));
route('POST', '/api/appointments/:id/reschedule', async (ctx, p) => json(await reschedule(ctx, p.id, await body(ctx))));
route('POST', '/api/appointments/expire', async (ctx) => {
  if (!['system_admin', 'design_ops_manager'].includes(ctx.user.role)) return json({ error: 'Not allowed.' }, 403);
  return json(await expireHolds(ctx.db, ctx.now));
});
route('GET', '/api/summary', async (ctx) => json(await summary(ctx)));

/** Every registered method + path, e.g. 'GET /api/designs/:id' (used by the deploy-coverage test). */
export const ROUTES = () => routes.map((r) => `${r.method} ${r.pattern.source}`);

/** Handles any /api/... request. `db` is injected in tests. */
export function handle(req: Request, opts: { db?: Db } = {}): Promise<Response> {
  const url = new URL(req.url);
  const match = routes.find((r) => r.method === req.method && r.pattern.test(url.pathname));
  if (!match) {
    const known = routes.some((r) => r.pattern.test(url.pathname));
    return Promise.resolve(json({ error: known ? 'Method not allowed.' : 'Not found.' }, known ? 405 : 404));
  }
  const m = url.pathname.match(match.pattern)!;
  const params = Object.fromEntries(match.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
  return endpoint((ctx) => match.handler(ctx, params, url), opts)(req);
}

export { notFound };
