/**
 * Zoho CRM integration boundary (§43). The app talks to CRM only through this interface.
 * SimulatorAdapter is the only implementation that does anything. LiveAdapter refuses every
 * call until the owner authorises live CRM AND the code path is reviewed: it is intentionally
 * not implemented, so no configuration mistake can connect production CRM.
 */
import type { Db } from '../db';

export type CrmModule = 'Contacts' | 'Potentials' | 'Consultations' | 'Invoices' | 'Payments' | 'Appointments';
export type CrmRecord = { id: string; modifiedAt: string; data: Record<string, unknown> };

export interface CrmAdapter {
  readonly source: 'zoho_sim' | 'zoho';
  /** Records changed after `since`, oldest first, one page at a time. */
  listModified(module: CrmModule, since: string | null, page: number, pageSize: number): Promise<{ records: CrmRecord[]; more: boolean }>;
  /** Idempotent write-back: the same key never creates a second change. */
  upsert(module: CrmModule, id: string, data: Record<string, unknown>, idempotencyKey: string): Promise<void>;
}

export class SimulatorAdapter implements CrmAdapter {
  readonly source = 'zoho_sim' as const;
  /** Inject failures in tests: the next N calls throw (rate limit / outage simulation). */
  failNext = 0;
  constructor(private db: Db) {}
  private maybeFail() {
    if (this.failNext > 0) {
      this.failNext--;
      throw Object.assign(new Error('Simulated CRM rate limit (429)'), { retryable: true });
    }
  }
  async listModified(module: CrmModule, since: string | null, page: number, pageSize: number) {
    this.maybeFail();
    const rows = await this.db.query<{ external_id: string; payload: Record<string, unknown>; modified_at: string }>(
      `select external_id, payload, modified_at from zoho_sim_records where module = $1 and ($2::timestamptz is null or modified_at > $2) order by modified_at, external_id limit $3 offset $4`,
      [module, since, pageSize + 1, page * pageSize],
    );
    return { records: rows.slice(0, pageSize).map((r) => ({ id: r.external_id, modifiedAt: new Date(r.modified_at).toISOString(), data: r.payload })), more: rows.length > pageSize };
  }
  async upsert(module: CrmModule, id: string, data: Record<string, unknown>, idempotencyKey: string) {
    this.maybeFail();
    await this.db.query(
      `insert into zoho_sim_records(module, external_id, payload, modified_at) values ($1,$2,$3,now())
       on conflict (module, external_id) do update set payload = zoho_sim_records.payload || $3, modified_at = now()
       where coalesce(zoho_sim_records.payload->>'_lastKey','') <> $4`,
      [module, id, JSON.stringify({ ...data, _lastKey: idempotencyKey }), idempotencyKey],
    );
  }
}

export class LiveAdapter implements CrmAdapter {
  readonly source = 'zoho' as const;
  listModified(): never {
    throw new Error('Live Zoho CRM is not authorised. Ask the owner; keep ZOHO_MODE=simulator.');
  }
  upsert(): never {
    throw new Error('Live Zoho CRM is not authorised. Ask the owner; keep ZOHO_MODE=simulator.');
  }
}

export function crmAdapter(db: Db): CrmAdapter {
  if (process.env.ZOHO_MODE === 'live') return new LiveAdapter();
  return new SimulatorAdapter(db);
}
