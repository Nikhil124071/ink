/**
 * Design journey after assignment (§10, §15, §28), migrated from the old ADI Versions,
 * Quality, Client_Actions, Feedback and Shares tabs and its journey tests:
 *   upload version → quality review (12 checks) → share (blocked until reviewed) →
 *   client approves / requests changes through a single-use link → appointment →
 *   completion → private star rating + separate NPS → aftercare check-ins (Day 0/7/45/60).
 */
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { assertCan } from '../src/core/permissions';
import { getDesign } from './designs';
import type { Db } from './db';
import { audit, badRequest, HttpError, notFound, type Ctx } from './http';

/** The 12-point checklist recovered from the old ADI Checklist tab. */
export const QUALITY_CHECKS = [
  'Client brief and concept alignment',
  'Reference validation',
  'Placement suitability',
  'Anatomy and body-flow alignment',
  'Composition and proportions',
  'Creative originality',
  'AI usage declaration',
  'Technical tattoo feasibility',
  'Size and detailing feasibility',
  'Client-specific customisation',
  'Presentation quality',
  'Final artist validation',
];

const MIME: Record<string, (b: Buffer) => boolean> = {
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP',
  'application/pdf': (b) => b.subarray(0, 5).toString() === '%PDF-',
};
const MAX_BYTES = 8 * 1024 * 1024;
const TOKEN_DAYS = 7;
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

async function designTarget(ctx: Ctx, designId: string) {
  const d = await getDesign(ctx, designId); // 404 when not visible
  const artistUser = (await ctx.db.query<{ user_id: string | null; cluster_id: string | null }>(
    `select a.user_id, s.cluster_id from designs d join studios s on s.code = d.studio_code left join artists a on a.id = d.artist_id where d.id = $1`,
    [designId],
  ))[0];
  return { d, target: { studioCode: d.studioCode, clusterId: artistUser?.cluster_id ?? undefined, ownerIds: artistUser?.user_id ? [artistUser.user_id] : [] }, artistUserId: artistUser?.user_id ?? null };
}

// ── Versions and files ──────────────────────────────────────────────────────

const Upload = z.object({ filename: z.string().min(1).max(120), mime: z.string(), dataBase64: z.string().min(8), note: z.string().max(500).optional() });

export async function uploadVersion(ctx: Ctx, designId: string, input: unknown) {
  const p = Upload.safeParse(input);
  if (!p.success) throw badRequest('Send filename, mime and the file data.');
  const { d, target } = await designTarget(ctx, designId);
  assertCan(ctx.user, 'edit', target);
  if (!MIME[p.data.mime]) throw badRequest('Only PNG, JPEG, WebP images or PDF files.');
  const bytes = Buffer.from(p.data.dataBase64, 'base64');
  if (!bytes.length || bytes.length > MAX_BYTES) throw badRequest('The file must be under 8 MB.');
  if (!MIME[p.data.mime](bytes)) throw badRequest('The file content does not match its type.');
  if (['tattoo_completed', 'aftercare', 'closed', 'cancelled'].includes(d.stage)) throw badRequest('This design is finished; no new versions.');
  const filename = p.data.filename.replace(/[^\w.\- ]/g, '_');
  const version = await ctx.db.tx(async (t) => {
    const f = (await t.query<{ id: string }>(
      `insert into design_files(design_id, filename, mime, size_bytes, sha256, storage, data, uploaded_by) values ($1,$2,$3,$4,$5,'db',$6,$7) returning id`,
      [designId, filename, p.data.mime, bytes.length, sha(bytes), bytes, ctx.user.id],
    ))[0];
    const n = (await t.query<{ n: number }>(`select coalesce(max(version), 0)::int + 1 as n from design_versions where design_id = $1`, [designId]))[0].n;
    await t.query(
      `insert into design_versions(design_id, version, file_ref, file_id, format, decision_note, created_by) values ($1,$2,$3,$4,$5,$6,$7)`,
      [designId, n, f.id, f.id, p.data.mime === 'application/pdf' ? 'pdf' : 'image', p.data.note ?? null, ctx.user.id],
    );
    return n;
  });
  await audit(ctx, 'design.version_upload', designId, 'ok', { version, bytes: bytes.length });
  return listVersions(ctx, designId);
}

export async function listVersions(ctx: Ctx, designId: string) {
  await designTarget(ctx, designId);
  return ctx.db.query(
    `select v.version, v.format, v.file_id as "fileId", f.filename, f.size_bytes as "sizeBytes", v.quality_status as "qualityStatus", v.quality_checks as "qualityChecks",
            v.shared_at as "sharedAt", v.decision, v.decided_at as "decidedAt", v.decision_note as "note", v.created_at as "createdAt"
       from design_versions v left join design_files f on f.id = v.file_id where v.design_id = $1 order by v.version`,
    [designId],
  );
}

/** Streams a stored design file to a permitted viewer (or to a client holding a valid link). */
export async function readFile(db: Db, fileId: string) {
  const f = (await db.query<{ design_id: string; mime: string; data: Uint8Array | null; filename: string }>(`select design_id, mime, data, filename from design_files where id = $1`, [fileId]))[0];
  if (!f?.data) throw notFound('File not found.');
  return new Response(Buffer.from(f.data), {
    headers: {
      'content-type': f.mime,
      'content-disposition': `inline; filename="${f.filename}"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
    },
  });
}

export async function fileForStaff(ctx: Ctx, fileId: string) {
  const f = (await ctx.db.query<{ design_id: string }>(`select design_id from design_files where id = $1`, [fileId]))[0];
  if (!f) throw notFound('File not found.');
  await designTarget(ctx, f.design_id); // 404 unless the caller may view the design
  return readFile(ctx.db, fileId);
}

// ── Quality gate ────────────────────────────────────────────────────────────

export async function qualityReview(ctx: Ctx, designId: string, input: { version?: number; checks?: Record<string, boolean>; note?: string }) {
  const { target, artistUserId } = await designTarget(ctx, designId);
  assertCan(ctx.user, 'approve', target);
  if (artistUserId && artistUserId === ctx.user.id) throw new HttpError(403, 'Artists cannot review their own design.');
  const v = (await ctx.db.query<{ version: number }>(`select version from design_versions where design_id = $1 and version = $2`, [designId, input.version]))[0];
  if (!v) throw notFound('Version not found.');
  const checks = input.checks ?? {};
  const missing = QUALITY_CHECKS.filter((c) => !(c in checks));
  if (missing.length) throw badRequest(`Answer every check. Missing: ${missing.join(', ')}.`);
  const failed = QUALITY_CHECKS.filter((c) => checks[c] !== true);
  const status = failed.length ? 'failed' : 'passed';
  await ctx.db.query(
    `update design_versions set quality_status = $3, quality_checks = $4, quality_by = $5, quality_at = now(), decision_note = coalesce($6, decision_note) where design_id = $1 and version = $2`,
    [designId, v.version, status, JSON.stringify(checks), ctx.user.id, input.note ?? null],
  );
  await audit(ctx, 'design.quality_review', designId, 'ok', { version: v.version, status, failed: failed.length });
  return { version: v.version, status, failed };
}

// ── Sharing with the client ─────────────────────────────────────────────────

export async function shareVersion(ctx: Ctx, designId: string, version: number, appOrigin: string) {
  const { d, target } = await designTarget(ctx, designId);
  assertCan(ctx.user, 'edit', target);
  const v = (await ctx.db.query<{ quality_status: string }>(`select quality_status from design_versions where design_id = $1 and version = $2`, [designId, version]))[0];
  if (!v) throw notFound('Version not found.');
  if (v.quality_status !== 'passed') throw badRequest('This version has not passed the quality review yet.'); // old: blocked before review
  if (!['in_progress', 'first_draft_shared', 'client_feedback', 'revision', 'briefing', 'artist_assigned'].includes(d.stage)) throw badRequest('This design cannot be shared at its current stage.');
  const token = randomBytes(32).toString('base64url');
  await ctx.db.tx(async (t) => {
    // Older open links stop working: the client always decides on the latest shared version.
    await t.query(`update client_actions set used_at = now(), note = coalesce(note,'') || ' superseded' where design_id = $1 and used_at is null`, [designId]);
    await t.query(`insert into client_actions(design_id, version, action, token_hash, expires_at) values ($1,$2,'approve',$3, now() + ($4 || ' days')::interval)`, [designId, version, sha(token), String(TOKEN_DAYS)]);
    await t.query(`update design_versions set shared_at = now() where design_id = $1 and version = $2`, [designId, version]);
    if (d.stage !== 'first_draft_shared') {
      await t.query(`update designs set stage = 'first_draft_shared', stage_since = now(), approval_status = 'awaiting_client', waiting_on = 'client' where id = $1`, [designId]);
      await t.query(`insert into stage_history(design_id, from_stage, to_stage, by_user, reason) values ($1,$2,'first_draft_shared',$3,$4)`, [designId, d.stage, ctx.user.id, `Version ${version} shared`]);
    }
  });
  await audit(ctx, 'design.share', designId, 'ok', { version });
  return { version, link: `${appOrigin.replace(/\/$/, '')}/c/${token}`, expiresInDays: TOKEN_DAYS };
}

// ── Client side (no login: the link is the credential) ──────────────────────

async function byToken(db: Db, token: string) {
  if (!/^[\w-]{40,60}$/.test(token)) throw notFound('This link is not valid.');
  const a = (await db.query<{ id: number; design_id: string; version: number; expires_at: string; used_at: string | null; feedback_at: string | null; note: string | null }>(
    `select id, design_id, version, expires_at, used_at, feedback_at, note from client_actions where token_hash = $1`,
    [sha(token)],
  ))[0];
  if (!a) throw notFound('This link is not valid.');
  return a;
}

/** What a client may see: their design, the shared version, nothing internal. */
export async function clientView(db: Db, token: string) {
  const a = await byToken(db, token);
  const d = (await db.query<{ id: string; category: string; placement: string | null; stage: string; artist_name: string | null; client_name: string | null; approved_version: number | null }>(
    `select d.id, d.category, d.placement, d.stage, a.name as artist_name, d.client_name, d.approved_version from designs d left join artists a on a.id = d.artist_id where d.id = $1`,
    [a.design_id],
  ))[0];
  const v = (await db.query<{ file_id: string | null; format: string }>(`select file_id, format from design_versions where design_id = $1 and version = $2`, [a.design_id, a.version]))[0];
  const expired = new Date(a.expires_at) < new Date();
  const superseded = !!a.note?.includes('superseded');
  return {
    designId: d.id,
    clientFirstName: (d.client_name ?? '').split(' ')[0],
    category: d.category,
    placement: d.placement,
    artistFirstName: (d.artist_name ?? '').split(' ').slice(0, 2).join(' '),
    version: a.version,
    format: v?.format,
    hasFile: !!v?.file_id,
    status: superseded ? 'superseded' : expired ? 'expired' : a.used_at ? (d.approved_version === a.version ? 'approved' : 'changes_requested') : 'awaiting_decision',
    canGiveFeedback: !!a.used_at && !a.feedback_at && !superseded && d.approved_version === a.version,
  };
}

export async function clientFile(db: Db, token: string) {
  const a = await byToken(db, token);
  if (new Date(a.expires_at) < new Date()) throw notFound('This link has expired.');
  const v = (await db.query<{ file_id: string | null }>(`select file_id from design_versions where design_id = $1 and version = $2`, [a.design_id, a.version]))[0];
  if (!v?.file_id) throw notFound('No file.');
  return readFile(db, v.file_id);
}

const Decision = z.object({ decision: z.enum(['approve', 'changes']), note: z.string().max(1000).optional() });

export async function clientDecision(db: Db, token: string, input: unknown) {
  const p = Decision.safeParse(input);
  if (!p.success) throw badRequest('Choose approve or request changes.');
  if (p.data.decision === 'changes' && !p.data.note?.trim()) throw badRequest('Tell the artist what to change.');
  const a = await byToken(db, token);
  if (new Date(a.expires_at) < new Date()) throw new HttpError(410, 'This link has expired. Ask your artist for a new one.');
  return db.tx(async (t) => {
    // Single use, even when two taps arrive together.
    const claimed = await t.query(`update client_actions set used_at = now(), note = $2 where id = $1 and used_at is null returning id`, [a.id, p.data.note ?? null]);
    if (!claimed.length) throw new HttpError(409, 'This link has already been used.');
    const d = (await t.query<{ stage: string }>(`select stage from designs where id = $1 for update`, [a.design_id]))[0];
    const approve = p.data.decision === 'approve';
    const to = approve ? 'approved' : 'revision';
    await t.query(
      `update designs set stage = $2::design_stage, stage_since = now(), approval_status = $3, waiting_on = $4, approved_version = case when $5 then $6::int else approved_version end, approved_at = case when $5 then now() else approved_at end where id = $1`,
      [a.design_id, to, approve ? 'approved' : 'changes_requested', approve ? 'studio_manager' : 'artist', approve, a.version],
    );
    await t.query(`update design_versions set decision = $3, decided_at = now(), decision_note = coalesce($4, decision_note) where design_id = $1 and version = $2`, [a.design_id, a.version, approve ? 'approved' : 'changes_requested', p.data.note ?? null]);
    await t.query(`insert into stage_history(design_id, from_stage, to_stage, reason) values ($1,$2,$3,$4)`, [a.design_id, d.stage, to, approve ? `Client approved version ${a.version}` : `Client asked for changes on version ${a.version}`]);
    return { status: approve ? 'approved' : 'changes_requested' };
  });
}

const Feedback = z.object({ stars: z.number().int().min(1).max(5), nps: z.number().int().min(0).max(10).optional(), comment: z.string().max(1000).optional() });

/** Star rating and NPS are stored separately; ratings are private to management (old rule). */
export async function clientFeedback(db: Db, token: string, input: unknown) {
  const p = Feedback.safeParse(input);
  if (!p.success) throw badRequest('Stars 1–5; recommend score 0–10.');
  const a = await byToken(db, token);
  if (Date.parse(new Date(a.expires_at).toISOString()) < Date.now()) throw new HttpError(410, 'This link has expired. Ask the studio for a new one.');
  return db.tx(async (t) => {
    const claimed = await t.query(`update client_actions set feedback_at = now() where id = $1 and used_at is not null and feedback_at is null returning id`, [a.id]);
    if (!claimed.length) throw new HttpError(409, 'Feedback for this design is already recorded.');
    await t.query(`insert into feedback(design_id, kind, score, comment) values ($1,'stars',$2,$3) on conflict (design_id, kind) do nothing`, [a.design_id, p.data.stars, p.data.comment ?? null]);
    if (p.data.nps !== undefined) await t.query(`insert into feedback(design_id, kind, score) values ($1,'nps',$2) on conflict (design_id, kind) do nothing`, [a.design_id, p.data.nps]);
    // A low rating opens a corrective case for the studio (never shown to the artist by name).
    if (p.data.stars <= 3) {
      const s = (await t.query<{ studio_code: string; data_source: string }>(`select studio_code, data_source from designs where id = $1`, [a.design_id]))[0];
      await t.query(
        `insert into escalations(design_id, studio_code, issue, level, owner_role, response_due, resolution_due, note, data_source)
         values ($1,$2,'customer_dissatisfaction',0,'studio_manager', now() + interval '1 day', now() + interval '3 days', 'Low rating', $3)`,
        [a.design_id, s.studio_code, s.data_source],
      );
    }
    return { recorded: true };
  });
}

// ── Completion and aftercare ────────────────────────────────────────────────

/** Called when an appointment completes: Day 0, 7, 45 and 60 check-ins (old Aftercare flow). */
export async function scheduleAftercare(db: Db, designId: string, completedOn: string) {
  for (const day of [0, 7, 45, 60])
    await db.query(`insert into aftercare_checkins(design_id, day, due) values ($1, $2::int, $3::date + $2::int) on conflict do nothing`, [designId, day, completedOn]);
}

export async function listAftercare(ctx: Ctx, q: { status?: string }) {
  const rows = await ctx.db.query<{ id: number; design_id: string; studio_code: string; cluster_id: string | null; client_name: string | null; category: string; day: number; due: string; status: string; note: string | null }>(
    `select c.id, c.design_id, d.studio_code, s.cluster_id, d.client_name, d.category, c.day, to_char(c.due,'YYYY-MM-DD') as due, c.status, c.note
       from aftercare_checkins c join designs d on d.id = c.design_id join studios s on s.code = d.studio_code
      where ($1::text is null or c.status = $1) order by (c.status = 'concern') desc, c.due limit 300`,
    [q.status ?? null],
  );
  return rows
    .filter((r) => {
      try {
        assertCan(ctx.user, 'view', { studioCode: r.studio_code, clusterId: r.cluster_id ?? undefined });
        return true;
      } catch {
        return false;
      }
    })
    .map((r) => ({ id: r.id, designId: r.design_id, studioCode: r.studio_code, clientName: r.client_name, category: r.category, day: r.day, due: r.due, status: r.status, note: r.note }));
}

export async function updateAftercare(ctx: Ctx, id: number, input: { status?: string; note?: string }) {
  const r = (await ctx.db.query<{ design_id: string; studio_code: string; cluster_id: string | null; data_source: string }>(
    `select c.design_id, d.studio_code, s.cluster_id, d.data_source from aftercare_checkins c join designs d on d.id = c.design_id join studios s on s.code = d.studio_code where c.id = $1`,
    [id],
  ))[0];
  if (!r) throw notFound();
  assertCan(ctx.user, 'edit', { studioCode: r.studio_code, clusterId: r.cluster_id ?? undefined });
  if (!['sent', 'fine', 'concern', 'no_reply', 'done'].includes(input.status ?? '')) throw badRequest('Unknown status.');
  await ctx.db.query(`update aftercare_checkins set status = $2, note = coalesce($3, note), updated_by = $4, updated_at = now() where id = $1`, [id, input.status, input.note ?? null, ctx.user.id]);
  // Healing concerns go to a person; the system never judges healing itself.
  if (input.status === 'concern')
    await ctx.db.query(
      `insert into escalations(design_id, studio_code, issue, level, owner_role, response_due, resolution_due, note, data_source)
       values ($1,$2,'customer_dissatisfaction',0,'studio_manager', now() + interval '4 hours', now() + interval '1 day', 'Aftercare concern', $3)`,
      [r.design_id, r.studio_code, r.data_source],
    );
  await audit(ctx, 'aftercare.update', r.design_id, 'ok', { status: input.status });
  return { ok: true };
}
