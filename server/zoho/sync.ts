/**
 * CRM → Aliens Intelligence synchronisation (§43): checkpoints per module, paging, retries,
 * idempotent upserts (external_id), and a reconciliation report. Payments and invoices become
 * the ledger ARI calculates from; potentials refresh the synced CRM copy per design.
 */
import type { Db } from '../db';
import type { CrmAdapter, CrmModule, CrmRecord } from './adapter';

async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!(e as { retryable?: boolean }).retryable || i >= attempts - 1) throw e;
      await new Promise((r) => setTimeout(r, 50 * 2 ** i));
    }
  }
}

async function apply(db: Db, source: string, module: CrmModule, r: CrmRecord) {
  const d = r.data as Record<string, string | number | null>;
  const designOk = d.adi_design_id ? (await db.query(`select 1 from designs where id = $1`, [d.adi_design_id])).length > 0 : false;
  if (!designOk) return 'skipped';
  if (module === 'Payments') {
    await db.query(
      `insert into payments(external_id, design_id, studio_code, kind, amount, received_at, source, data_source)
       select $1, d.id, d.studio_code, $3, $4, $5, $6, d.data_source from designs d where d.id = $2
       on conflict (external_id) do update set amount = excluded.amount, kind = excluded.kind, received_at = excluded.received_at`,
      [r.id, d.adi_design_id, d.kind, Number(d.amount), d.received_at, source],
    );
  } else if (module === 'Invoices') {
    await db.query(
      `insert into invoices(external_id, design_id, amount, issued_at, source, data_source) select $1, d.id, $3, $4, $5, d.data_source from designs d where d.id = $2
       on conflict (external_id) do update set amount = excluded.amount`,
      [r.id, d.adi_design_id, Number(d.amount), d.issued_at, source],
    );
  } else if (module === 'Potentials') {
    await db.query(
      `insert into crm_refs(design_id, potential_id, stage, deal_value, synced_at, sync_state, data_source)
       select d.id, $2, $3, $4, now(), 'synced', 'simulated' from designs d where d.id = $1
       on conflict (design_id) do update set potential_id = $2, stage = $3, deal_value = $4, synced_at = now(), sync_state = 'synced'`,
      [d.adi_design_id, r.id, d.stage, Number(d.amount)],
    );
  }
  return 'applied';
}

export async function syncCrm(db: Db, adapter: CrmAdapter, modules: CrmModule[] = ['Potentials', 'Invoices', 'Payments'], pageSize = 200) {
  const out: Record<string, { applied: number; skipped: number; status: string; error?: string }> = {};
  for (const module of modules) {
    const cp = (await db.query<{ last_modified: string | null }>(`select last_modified from sync_checkpoints where source = $1 and module = $2`, [adapter.source, module]))[0];
    let since = cp?.last_modified ? new Date(cp.last_modified).toISOString() : null;
    let applied = 0;
    let skipped = 0;
    try {
      for (let page = 0; page < 1000; page++) {
        const res = await withRetry(() => adapter.listModified(module, since, 0, pageSize));
        for (const r of res.records) (await apply(db, adapter.source, module, r)) === 'applied' ? applied++ : skipped++;
        if (res.records.length) {
          since = res.records.at(-1)!.modifiedAt;
          // Checkpoint after every page: a crash resumes here, never re-counting money.
          await db.query(
            `insert into sync_checkpoints(source, module, last_modified, last_run, status) values ($1,$2,$3,now(),'ok')
             on conflict (source, module) do update set last_modified = $3, last_run = now(), status = 'ok', last_error = null`,
            [adapter.source, module, since],
          );
        }
        if (!res.more) break;
      }
      out[module] = { applied, skipped, status: 'ok' };
    } catch (e) {
      await db.query(
        `insert into sync_checkpoints(source, module, last_run, status, last_error) values ($1,$2,now(),'error',$3)
         on conflict (source, module) do update set last_run = now(), status = 'error', last_error = $3`,
        [adapter.source, module, (e as Error).message.slice(0, 300)],
      );
      out[module] = { applied, skipped, status: 'error', error: (e as Error).message };
    }
  }
  return out;
}

/** Compares Aliens Intelligence with the CRM copy: stage/value/paid per design. */
export async function reconcile(db: Db, source = 'zoho_sim') {
  const rows = await db.query<{ id: string; tattoo_value: string; paid: string | null; potential_id: string | null; deal_value: string | null; crm_paid: string | null }>(
    `select d.id, d.tattoo_value,
            (select coalesce(sum(case when kind = 'refund' then -amount else amount end),0) from payments p where p.design_id = d.id)::text as paid,
            c.potential_id, c.deal_value,
            (select coalesce(sum(case when (z.payload->>'kind') = 'refund' then -(z.payload->>'amount')::numeric else (z.payload->>'amount')::numeric end),0)
               from zoho_sim_records z where z.module = 'Payments' and z.payload->>'adi_design_id' = d.id)::text as crm_paid
       from designs d left join crm_refs c on c.design_id = d.id
      where d.archived_at is null and d.data_source <> 'live'`,
  );
  const crmOnly = await db.query<{ external_id: string }>(
    `select external_id from zoho_sim_records z where module = 'Potentials' and not exists (select 1 from designs d where d.id = z.payload->>'adi_design_id')`,
  );
  const missingInCrm = rows.filter((r) => !r.potential_id).map((r) => r.id);
  const mismatched = rows
    .filter((r) => r.potential_id && (Number(r.deal_value) !== Number(r.tattoo_value) || Number(r.paid) !== Number(r.crm_paid)))
    .map((r) => ({ design: r.id, adi: { value: Number(r.tattoo_value), paid: Number(r.paid) }, crm: { value: Number(r.deal_value), paid: Number(r.crm_paid) } }));
  const detail = { missingInCrm: missingInCrm.slice(0, 100), missingInAdi: crmOnly.map((r) => r.external_id).slice(0, 100), mismatched: mismatched.slice(0, 100) };
  await db.query(`insert into reconciliation_runs(source, checked, missing_in_adi, missing_in_crm, mismatched, detail) values ($1,$2,$3,$4,$5,$6)`, [
    source, rows.length, crmOnly.length, missingInCrm.length, mismatched.length, JSON.stringify(detail),
  ]);
  return { checked: rows.length, missingInAdi: crmOnly.length, missingInCrm: missingInCrm.length, mismatched: mismatched.length, detail };
}
