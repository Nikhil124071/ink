-- R3: Aliens Revenue Intelligence + Zoho integration boundary (simulator only).

-- Payments ledger: the only source of "received". One row per CRM payment (idempotent by external_id).
create table if not exists payments (
  id bigserial primary key,
  external_id text not null unique,
  design_id text not null references designs(id),
  studio_code text not null references studios(code),
  kind text not null check (kind in ('advance','balance','refund')),
  amount numeric(12,2) not null check (amount >= 0),
  received_at timestamptz not null,
  source text not null check (source in ('zoho_sim','zoho','manual')),
  data_source data_source not null
);
create index if not exists payments_studio_day on payments (studio_code, received_at);

create table if not exists invoices (
  id bigserial primary key,
  external_id text not null unique,
  design_id text not null references designs(id),
  amount numeric(12,2) not null,
  issued_at timestamptz not null,
  source text not null,
  data_source data_source not null
);

-- The simulated CRM ("the other side"). Live Zoho is never written here.
create table if not exists zoho_sim_records (
  module text not null check (module in ('Contacts','Potentials','Consultations','Invoices','Payments','Appointments')),
  external_id text not null,
  payload jsonb not null,
  modified_at timestamptz not null default now(),
  primary key (module, external_id)
);
create index if not exists zoho_sim_modified on zoho_sim_records (module, modified_at);

create table if not exists sync_checkpoints (
  source text not null,
  module text not null,
  last_modified timestamptz,
  last_run timestamptz,
  status text not null default 'ok',
  last_error text,
  primary key (source, module)
);

create table if not exists reconciliation_runs (
  id bigserial primary key,
  source text not null,
  run_at timestamptz not null default now(),
  checked int not null,
  missing_in_adi int not null,
  missing_in_crm int not null,
  mismatched int not null,
  detail jsonb not null
);

-- Day-wise target imports, versioned (old Target_Snapshots / Target_Log).
create table if not exists target_imports (
  id bigserial primary key,
  month text not null,
  version int not null,
  hash text not null,
  status text not null check (status in ('current','superseded','rejected')),
  rows int not null,
  errors jsonb,
  warnings jsonb,
  imported_by uuid references users(id),
  imported_at timestamptz not null default now(),
  unique (month, version)
);
alter table revenue_targets add column if not exists import_id bigint references target_imports(id);

alter table recovery_actions add column if not exists action text;
alter table recovery_actions add column if not exists created_by uuid references users(id);
create unique index if not exists recovery_one_open on recovery_actions (design_id) where status = 'open';
