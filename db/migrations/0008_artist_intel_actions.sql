-- R4: Artist Intelligence (skill catalogue, evidence, training plans, scorecard corrections),
-- the unified Action Centre, distributed rate limiting and an atomic AI budget.
-- Additive only: no column is dropped or retyped, so R3 code keeps working against this schema.

-- ── Skill catalogue (configurable styles) ───────────────────────────────────
create table if not exists skill_catalog (
  skill text primary key,
  family text not null default 'style',            -- style | technique | service
  active boolean not null default true,
  sort smallint not null default 100
);
insert into skill_catalog(skill, family, sort) values
  ('Realism','style',1),('Portrait','style',2),('Black & Grey','style',3),('Colour realism','style',4),
  ('Fine line','style',5),('Geometric','style',6),('Minimal','style',7),('Traditional','style',8),
  ('Neo-traditional','style',9),('Japanese','style',10),('Mandala','style',11),('Lettering','style',12),
  ('Cover-up','service',13),('Script','style',14),('Dotwork','style',15),('Watercolour','style',16),
  ('Spiritual','style',17),('Tribal','style',18),('Trash polka','style',19)
on conflict do nothing;

-- Skill evidence: a level counts as verified only when validated_by is set (already in 0001).
alter table artist_skills add column if not exists experience_years numeric(4,1);
alter table artist_skills add column if not exists evidence text;            -- e.g. "12 approved Japanese designs, portfolio review 2026-10"
alter table artist_skills add column if not exists training_needed boolean not null default false;

-- ── Training management ─────────────────────────────────────────────────────
alter table training_records add column if not exists skill text;
alter table training_records add column if not exists trainer_artist text references artists(id);
alter table training_records add column if not exists objectives text;
alter table training_records add column if not exists target_date date;
alter table training_records add column if not exists status text not null default 'planned';
alter table training_records add column if not exists reason text;            -- the verified gap / quality concern it answers
alter table training_records add column if not exists before_metrics jsonb;
alter table training_records add column if not exists after_metrics jsonb;
alter table training_records add column if not exists reviewed_at timestamptz;
alter table training_records add column if not exists effectiveness text;
alter table training_records add column if not exists data_source data_source not null default 'live';
do $$ begin
  alter table training_records add constraint training_status check (status in ('planned','in_progress','assessed','reviewed','cancelled'));
exception when duplicate_object then null; end $$;

-- ── Scorecard corrections (manager excludes an inaccurate record, with a reason) ─
create table if not exists scorecard_corrections (
  id bigserial primary key,
  artist_id text not null references artists(id),
  design_id text not null references designs(id),
  metric text not null check (metric in ('on_time','first_draft','revisions','sla','quality','all')),
  reason text not null,
  by_user uuid references users(id),
  at timestamptz not null default now(),
  unique (artist_id, design_id, metric)
);

-- ── Unified Action Centre ───────────────────────────────────────────────────
create sequence if not exists action_seq;
create table if not exists actions (
  id text primary key default ('ACT-' || lpad(nextval('action_seq')::text, 6, '0')),
  source_key text not null unique,                 -- rule + subject; one open action per problem
  category text not null,
  severity text not null check (severity in ('critical','high','medium','low')),
  owner_role app_role not null,
  owner_user uuid references users(id),
  studio_code text references studios(code),
  design_id text references designs(id),
  appointment_id text references appointments(id),
  artist_id text references artists(id),
  title text not null,
  next_action text not null,
  due_at timestamptz,
  evidence jsonb not null default '[]',
  operational_impact text,
  revenue_impact numeric(12,2),
  status text not null default 'open' check (status in ('open','in_progress','resolved','dismissed','auto_resolved')),
  resolution text,
  data_source data_source not null default 'live',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists actions_open on actions (status, owner_role, studio_code);

create table if not exists action_history (
  id bigserial primary key,
  action_id text not null references actions(id),
  event text not null,                              -- created | updated | started | resolved | dismissed | reopened | auto_resolved | reassigned
  by_user uuid references users(id),
  note text,
  at timestamptz not null default now()
);

-- ── Distributed rate limiting (one counter per key per window, shared by every instance) ─
create table if not exists rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (key, window_start)
);

-- ── Atomic AI budget (spend is reserved before a call; a conditional update cannot overshoot) ─
create table if not exists ai_budget (
  day date primary key,
  limit_usd numeric(10,4) not null,
  spent_usd numeric(10,4) not null default 0,
  check (spent_usd <= limit_usd)
);

-- ── Availability states: add 'break' (widening a check is backward-compatible) ─
alter table artist_status drop constraint if exists artist_status_status_check;
alter table artist_status add constraint artist_status_status_check
  check (status in ('available','tattooing','designing','consultation','break','leave','week_off','training','capacity_full'));

-- ── CES lobby check-in and consultation routing ─────────────────────────────
create table if not exists lobby_checkins (
  id bigserial primary key,
  studio_code text not null references studios(code),
  client_label text not null,                        -- first name or initials only, never contact details
  purpose text not null check (purpose in ('consultation','tattoo','touch_up','enquiry')),
  design_id text references designs(id),
  state text not null default 'waiting' check (state in ('waiting','with_artist','done','left')),
  artist_id text references artists(id),
  checked_in_at timestamptz not null default now(),
  seen_at timestamptz,
  finished_at timestamptz,
  override_reason text,                              -- set when CES sends a consultation to a full studio
  created_by uuid references users(id),
  data_source data_source not null default 'live'
);
create index if not exists lobby_open on lobby_checkins (studio_code, state);
