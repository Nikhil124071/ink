-- R6/R7: recovery ownership, report runs and recipients, saved filters. Additive only.

alter table recovery_actions add column if not exists created_by uuid references users(id);
alter table recovery_actions add column if not exists action text;
alter table recovery_actions add column if not exists suggested_slot jsonb;   -- {artistId, date, start, end} offered to the client
alter table recovery_actions add column if not exists updated_at timestamptz not null default now();

-- Management reports: every generated report is kept (what was in it, for whom), delivered or not.
create table if not exists report_runs (
  id bigserial primary key,
  kind text not null check (kind in ('daily','weekly','monthly')),
  period_start date not null,
  period_end date not null,
  scope text not null,                         -- 'all' or a studio / cluster code
  generated_at timestamptz not null default now(),
  generated_by uuid references users(id),      -- null = scheduler
  payload jsonb not null,
  data_sources text[] not null,
  delivery text not null default 'not_sent',   -- not_sent | sent | not_approved | failed
  delivery_detail text
);
create index if not exists report_runs_kind on report_runs (kind, generated_at desc);

-- Who may receive scheduled reports. Nothing is sent to a recipient until the owner approves them.
create table if not exists report_recipients (
  id bigserial primary key,
  user_id uuid not null references users(id),
  kind text not null check (kind in ('daily','weekly','monthly')),
  channel text not null check (channel in ('in_app','chat_webhook')),
  approved_by uuid references users(id),
  approved_at timestamptz,
  unique (user_id, kind, channel)
);

-- Saved filters per person and screen.
create table if not exists saved_filters (
  id bigserial primary key,
  user_id uuid not null references users(id),
  screen text not null,
  name text not null,
  params jsonb not null,
  created_at timestamptz not null default now(),
  unique (user_id, screen, name)
);
