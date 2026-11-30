/**
 * One router for every API path. Vercel files in api/ forward here, and so does the
 * local dev server, so production and development run the same code.
 */
import { archiveDesign, assignDesign, changeStage, createDesign, getDesign, linkChatSpace, listDesigns, recommendForDesign, summary } from './designs';
import { badRequest, endpoint, errorResponse, json, notFound, rateLimit, type Ctx } from './http';
import { clientDecision, clientFeedback, clientFile, clientView, fileForStaff, listAftercare, listVersions, qualityReview, QUALITY_CHECKS, shareVersion, updateAftercare, uploadVersion } from './journey';
import { getDb } from './db';
import { createRecoveryAction, importTargets, recoveryList, revenueHistory, revenueSummary, targetPlan, updateRecoveryAction } from './revenue';
import { crmAdapter } from './zoho/adapter';
import { reconcile, syncCrm } from './zoho/sync';
import { qualitySummary, ackEscalation, artistsBoard, health, listEscalations, myAlerts, reopenEscalation, resolveEscalation, ROOT_CAUSES, scorecard, setSchedule, setSkills, setStatus } from './ops';
import type { Db } from './db';
import { actionStats, getAction, listActions, refreshActions, updateAction } from './actions';
import { addCatalogSkill, addCorrection, capacityMatrix, coverage, createTraining, listCatalog, listTraining, lobbyCheckin, lobbyList, lobbyUpdate, profile, redistributionPlan, trainingSummary, updateTraining, workforceForecast } from './artists';
import { cancel, complete, confirm, expireHolds, listAppointments, reassign, recommendSlots, requestConfirmation, reschedule, reserve } from './appointments';
import { calendarAdapter, reconcileCalendar, syncPending } from './calendar';
import { assignRecovery, commandCentre, historyEngine, recoveryQueue, targetCapacity } from './revenueCentre';
import { exportReport, listRuns, runReport, type ReportKind } from './reports';
import { deleteFilter, executive, listFilters, markRead, notifications, saveFilter, search } from './ux';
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
    artistId: (await ctx.db.query<{ id: string }>(`select id from artists where user_id = $1 and active limit 1`, [ctx.user.id]))[0]?.id ?? null,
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
route('GET', '/api/designs/:id/slots', async (ctx, p, u) =>
  json(await recommendSlots(ctx, p.id, { days: Number(u.searchParams.get('days') ?? 21), prefer: (u.searchParams.get('prefer') ?? undefined) as never, notBefore: u.searchParams.get('notBefore') ?? undefined })),
);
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
route('POST', '/api/appointments/:id/reassign', async (ctx, p) => json(await reassign(ctx, p.id, await body(ctx))));
route('POST', '/api/appointments/:id/reschedule', async (ctx, p) => json(await reschedule(ctx, p.id, await body(ctx))));
route('POST', '/api/appointments/expire', async (ctx) => {
  if (!['system_admin', 'design_ops_manager'].includes(ctx.user.role)) return json({ error: 'Not allowed.' }, 403);
  return json(await expireHolds(ctx.db, ctx.now));
});
route('GET', '/api/designs/:id/versions', async (ctx, p) => json(await listVersions(ctx, p.id)));
route('POST', '/api/designs/:id/versions', async (ctx, p) => json(await uploadVersion(ctx, p.id, await body(ctx)), 201));
route('POST', '/api/designs/:id/quality', async (ctx, p) => json(await qualityReview(ctx, p.id, await body(ctx))));
route('POST', '/api/designs/:id/share', async (ctx, p) => {
  const origin = process.env.APP_ORIGIN ?? ctx.req.headers.get('origin') ?? new URL(ctx.req.url).origin;
  return json(await shareVersion(ctx, p.id, Number((await body(ctx)).version), origin));
});
route('GET', '/api/files/:id', async (ctx, p) => fileForStaff(ctx, p.id));
route('GET', '/api/quality-checks', async () => json(QUALITY_CHECKS));
route('GET', '/api/aftercare', async (ctx, _p, u) => json(await listAftercare(ctx, { status: u.searchParams.get('status') ?? undefined })));
route('PATCH', '/api/aftercare/:id', async (ctx, p) => json(await updateAftercare(ctx, Number(p.id), await body(ctx))));
route('GET', '/api/revenue/command', async (ctx, _p, u) =>
  json(await commandCentre(ctx, { group: u.searchParams.get('group') ?? undefined, studio: u.searchParams.get('studio') ?? undefined, cluster: u.searchParams.get('cluster') ?? undefined, from: u.searchParams.get('from') ?? undefined, to: u.searchParams.get('to') ?? undefined })),
);
route('GET', '/api/revenue/history-engine', async (ctx, _p, u) => json(await historyEngine(ctx, { basis: u.searchParams.get('basis') ?? undefined, studio: u.searchParams.get('studio') ?? undefined })));
route('GET', '/api/revenue/recovery/queue', async (ctx, _p, u) => json(await recoveryQueue(ctx, { studio: u.searchParams.get('studio') ?? undefined, limit: Number(u.searchParams.get('limit') ?? 15) })));
route('POST', '/api/revenue/recovery/:id/assign', async (ctx, p) => json(await assignRecovery(ctx, Number(p.id), await body(ctx))));
route('GET', '/api/targets/capacity', async (ctx, _p, u) => json(await targetCapacity(ctx, { studio: u.searchParams.get('studio') ?? undefined, month: u.searchParams.get('month') ?? undefined, scenario: u.searchParams.get('scenario') ?? undefined })));
route('GET', '/api/reports', async (ctx) => json(await listRuns(ctx)));
route('GET', '/api/reports/:kind', async (ctx, p, u) => json(await runReport(ctx, p.kind as ReportKind, { studio: u.searchParams.get('studio') ?? undefined })));
route('GET', '/api/reports/:kind/export', async (ctx, p, u) =>
  new Response(await exportReport(ctx, p.kind as ReportKind, { studio: u.searchParams.get('studio') ?? undefined }), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="aliens-${p.kind.replace(/[^a-z]/g, '')}-report.csv"`, 'cache-control': 'no-store' },
  }),
);
route('GET', '/api/revenue/summary', async (ctx, _p, u) => json(await revenueSummary(ctx, { studio: u.searchParams.get('studio') ?? undefined })));
route('GET', '/api/revenue/recovery', async (ctx, _p, u) => json(await recoveryList(ctx, { studio: u.searchParams.get('studio') ?? undefined, limit: Number(u.searchParams.get('limit') ?? 50) })));
route('POST', '/api/revenue/recovery', async (ctx) => json(await createRecoveryAction(ctx, String((await body(ctx)).designId ?? '')), 201));
route('PATCH', '/api/revenue/recovery/:id', async (ctx, p) => json(await updateRecoveryAction(ctx, Number(p.id), await body(ctx))));
route('GET', '/api/revenue/history', async (ctx) => json(await revenueHistory(ctx)));
route('GET', '/api/targets', async (ctx, _p, u) => json(await targetPlan(ctx, { studio: u.searchParams.get('studio') ?? undefined, month: u.searchParams.get('month') ?? undefined })));
route('POST', '/api/targets/import', async (ctx) => json(await importTargets(ctx, await body(ctx))));
const CRM_OPERATORS = ['system_admin', 'design_ops_manager', 'director'];
route('POST', '/api/crm/sync', async (ctx) => {
  if (!CRM_OPERATORS.includes(ctx.user.role)) return json({ error: 'Not allowed.' }, 403);
  return json({ mode: process.env.ZOHO_MODE === 'live' ? 'live' : 'simulator', result: await syncCrm(ctx.db, crmAdapter(ctx.db)) });
});
route('POST', '/api/crm/reconcile', async (ctx) => {
  if (!CRM_OPERATORS.includes(ctx.user.role)) return json({ error: 'Not allowed.' }, 403);
  return json(await reconcile(ctx.db));
});
route('GET', '/api/escalations', async (ctx, _p, u) => json(await listEscalations(ctx, { status: u.searchParams.get('status') ?? undefined })));
route('GET', '/api/escalations/root-causes', async () => json(ROOT_CAUSES));
route('POST', '/api/escalations/:id/ack', async (ctx, p) => json(await ackEscalation(ctx, Number(p.id))));
route('POST', '/api/escalations/:id/resolve', async (ctx, p) => json(await resolveEscalation(ctx, Number(p.id), await body(ctx))));
route('POST', '/api/escalations/:id/reopen', async (ctx, p) => json(await reopenEscalation(ctx, Number(p.id), (await body(ctx)).note)));
route('GET', '/api/alerts', async (ctx) => json(await myAlerts(ctx)));
route('GET', '/api/artists', async (ctx, _p, u) => json(await artistsBoard(ctx, { studio: u.searchParams.get('studio') ?? undefined, days: Number(u.searchParams.get('days') ?? 7) })));
route('PUT', '/api/artists/:id/schedule', async (ctx, p) => json(await setSchedule(ctx, p.id, await body(ctx))));
route('PUT', '/api/artists/:id/skills', async (ctx, p) => json(await setSkills(ctx, p.id, await body(ctx))));
route('POST', '/api/artists/:id/status', async (ctx, p) => json(await setStatus(ctx, p.id, await body(ctx))));
route('GET', '/api/artists/:id/scorecard', async (ctx, p) => json(await scorecard(ctx, p.id)));
route('GET', '/api/quality/summary', async (ctx) => json(await qualitySummary(ctx)));
route('GET', '/api/admin/health', async (ctx) => json(await health(ctx)));
route('GET', '/api/summary', async (ctx) => json(await summary(ctx)));

// ── R5: calendar synchronisation (administrators) ──
const CAL_OPS = ['system_admin', 'design_ops_manager'];
route('POST', '/api/calendar/sync', async (ctx) => {
  if (!CAL_OPS.includes(ctx.user.role)) return json({ error: 'Not allowed.' }, 403);
  const cal = calendarAdapter(ctx.db);
  return json(cal ? { provider: cal.provider, ...(await syncPending(ctx.db, cal)) } : { provider: 'off' });
});
route('POST', '/api/calendar/reconcile', async (ctx) => {
  if (!CAL_OPS.includes(ctx.user.role)) return json({ error: 'Not allowed.' }, 403);
  const b = await body(ctx);
  const cal = calendarAdapter(ctx.db);
  if (!cal) return json({ provider: 'off' });
  const from = new Date(ctx.now.getTime() - 7 * 86_400_000).toISOString();
  const to = new Date(ctx.now.getTime() + 60 * 86_400_000).toISOString();
  return json({ provider: cal.provider, ...(await reconcileCalendar(ctx.db, cal, { from, to, repair: b.repair === true })) });
});

// ── R7: search, saved filters, notification centre, executive overview ──
route('GET', '/api/search', async (ctx, _p, u) => json(await search(ctx, u.searchParams.get('q') ?? '')));
route('GET', '/api/filters', async (ctx, _p, u) => json(await listFilters(ctx, u.searchParams.get('screen') ?? '')));
route('POST', '/api/filters', async (ctx) => json(await saveFilter(ctx, await body(ctx)), 201));
route('DELETE', '/api/filters/:id', async (ctx, p) => json(await deleteFilter(ctx, Number(p.id))));
route('GET', '/api/notifications', async (ctx) => json(await notifications(ctx)));
route('POST', '/api/notifications/read-all', async (ctx) => json(await markRead(ctx, 'all')));
route('POST', '/api/notifications/:id/read', async (ctx, p) => json(await markRead(ctx, Number(p.id))));
route('GET', '/api/executive', async (ctx) => json(await executive(ctx)));

// ── R4: Action Centre ──
route('GET', '/api/actions', async (ctx, _p, u) =>
  json(await listActions(ctx, { status: u.searchParams.get('status') ?? undefined, mine: flag(u, 'mine'), studio: u.searchParams.get('studio') ?? undefined, category: u.searchParams.get('category') ?? undefined, limit: Number(u.searchParams.get('limit') ?? 100) })),
);
route('POST', '/api/actions/refresh', async (ctx) => {
  if (!['system_admin', 'design_ops_manager', 'director'].includes(ctx.user.role)) return json({ error: 'Not allowed.' }, 403);
  return json(await refreshActions(ctx.db, ctx.now));
});
route('GET', '/api/actions/stats', async (ctx, _p, u) => json(await actionStats(ctx, { days: Number(u.searchParams.get('days') ?? 30) })));
route('GET', '/api/actions/:id', async (ctx, p) => json(await getAction(ctx, p.id)));
route('PATCH', '/api/actions/:id', async (ctx, p) => json(await updateAction(ctx, p.id, await body(ctx))));

// ── R4: Artist Intelligence ──
route('GET', '/api/skills/catalog', async (ctx) => json(await listCatalog(ctx)));
route('POST', '/api/skills/catalog', async (ctx) => json(await addCatalogSkill(ctx, await body(ctx)), 201));
route('GET', '/api/skills/coverage', async (ctx, _p, u) => json(await coverage(ctx, { studio: u.searchParams.get('studio') ?? undefined, days: Number(u.searchParams.get('days') ?? 90) })));
route('GET', '/api/artists/:id/profile', async (ctx, p, u) => json(await profile(ctx, p.id, { days: Number(u.searchParams.get('days') ?? 90) })));
route('POST', '/api/artists/:id/corrections', async (ctx, p) => json(await addCorrection(ctx, p.id, await body(ctx)), 201));
route('GET', '/api/capacity', async (ctx, _p, u) => json(await capacityMatrix(ctx, { studio: u.searchParams.get('studio') ?? undefined, days: Number(u.searchParams.get('days') ?? 7) })));
route('GET', '/api/capacity/redistribution', async (ctx, _p, u) => json(await redistributionPlan(ctx, { studio: u.searchParams.get('studio') ?? undefined })));
route('GET', '/api/lobby', async (ctx, _p, u) => json(await lobbyList(ctx, { studio: u.searchParams.get('studio') ?? undefined })));
route('POST', '/api/lobby', async (ctx) => {
  const r = await lobbyCheckin(ctx, await body(ctx));
  return json(r, r.created ? 201 : 200);
});
route('PATCH', '/api/lobby/:id', async (ctx, p) => json(await lobbyUpdate(ctx, Number(p.id), await body(ctx))));
route('GET', '/api/workforce/forecast', async (ctx) => json(await workforceForecast(ctx)));
route('GET', '/api/training', async (ctx, _p, u) => json(await listTraining(ctx, { artist: u.searchParams.get('artist') ?? undefined, studio: u.searchParams.get('studio') ?? undefined })));
route('GET', '/api/training/summary', async (ctx) => json(await trainingSummary(ctx)));
route('POST', '/api/training', async (ctx) => json(await createTraining(ctx, await body(ctx)), 201));
route('PATCH', '/api/training/:id', async (ctx, p) => json(await updateTraining(ctx, Number(p.id), await body(ctx))));

/** Every registered method + path, e.g. 'GET /api/designs/:id' (used by the deploy-coverage test). */
export const ROUTES = () => routes.map((r) => `${r.method} ${r.pattern.source}`);

// ── Public client links: the unguessable link is the credential; no staff sign-in. ──
type PublicHandler = (db: Db, token: string, req: Request) => Promise<Response>;
const publicRoutes: { method: string; pattern: RegExp; handler: PublicHandler }[] = [
  { method: 'GET', pattern: /^\/api\/client\/([\w-]+)\/?$/, handler: async (db, t) => json(await clientView(db, t)) },
  { method: 'GET', pattern: /^\/api\/client\/([\w-]+)\/file\/?$/, handler: (db, t) => clientFile(db, t) },
  { method: 'POST', pattern: /^\/api\/client\/([\w-]+)\/decision\/?$/, handler: async (db, t, r) => json(await clientDecision(db, t, await r.json().catch(() => ({})))) },
  { method: 'POST', pattern: /^\/api\/client\/([\w-]+)\/feedback\/?$/, handler: async (db, t, r) => json(await clientFeedback(db, t, await r.json().catch(() => ({})))) },
];
const clientIp = (req: Request) => (req.headers.get('x-forwarded-for') ?? 'local').split(',')[0].trim();

/** Every public method + path (client links). */
export const PUBLIC_ROUTES = () => publicRoutes.map((r) => `${r.method} ${r.pattern.source}`);

/** Handles any /api/... request. `db` is injected in tests. */
export async function handle(req: Request, opts: { db?: Db } = {}): Promise<Response> {
  const url = new URL(req.url);
  const pub = publicRoutes.find((r) => r.method === req.method && r.pattern.test(url.pathname));
  if (pub) {
    try {
      const db = opts.db ?? (await getDb());
      await rateLimit(db, `ip:${clientIp(req)}`, 30);
      const token = url.pathname.match(pub.pattern)![1];
      return await pub.handler(db, token, req);
    } catch (e) {
      return errorResponse(e);
    }
  }
  const match = routes.find((r) => r.method === req.method && r.pattern.test(url.pathname));
  if (!match) {
    const known = routes.some((r) => r.pattern.test(url.pathname));
    return json({ error: known ? 'Method not allowed.' : 'Not found.' }, known ? 405 : 404);
  }
  const m = url.pathname.match(match.pattern)!;
  const params = Object.fromEntries(match.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
  return endpoint((ctx) => match.handler(ctx, params, url), opts)(req);
}

export { notFound };
