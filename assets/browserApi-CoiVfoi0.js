const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/db-BmI2c0IR.js","assets/index-nja92q21.js","assets/index-B3KF6E1_.css","assets/seed-DcvhP5HP.js","assets/actions-DFYvg59l.js","assets/router-BauS6AEw.js","assets/adapter-uu5MGxEe.js","assets/sync-BIUU_1Wp.js"])))=>i.map(i=>d[i]);
import{_ as $}from"./index-nja92q21.js";const Re=`-- Aliens Intelligence V2 — initial schema (PostgreSQL 15+, written for Supabase).
-- Migrates the previous ADI Google Sheet ("Design Ops Test", 60 tabs) into related tables.
-- Not applied anywhere yet: needs the owner to create the database (see docs).
--
-- Principles
--   * Every operational row has data_source ('live' | 'simulated' | 'test'); reports filter on it.
--   * Studio isolation is enforced by row-level security, not only by the API.
--   * Zoho CRM stays the authority for money and bookings; we keep references + synced copies.
--   * Google Chat stays the authority for messages; we store space ids and timestamps, not text.


create type data_source as enum ('live', 'simulated', 'test');
create type app_role as enum (
  'system_admin','director','director_artistry','director_revenue','design_ops_manager','design_head',
  'artist_manager','cluster_manager','studio_manager','team_leader','lead_designer','artist','ces','client');
create type design_stage as enum (
  'consultation_completed','business_booked','request_raised','artist_assigned','briefing','in_progress',
  'first_draft_shared','client_feedback','revision','approved','appointment_confirmed','tattoo_completed',
  'aftercare','closed','cancelled');
create type waiting_on as enum ('artist','client','studio_manager','design_team','external','none');
create type appointment_state as enum ('proposed','reserved','pending_confirmation','confirmed','rescheduled','cancelled','completed');

-- ── Organisation ────────────────────────────────────────────────────────────
create table clusters (
  id text primary key,
  name text not null,
  data_source data_source not null default 'live'
);

create table studios (                                   -- was: Studios, Studio_Map
  code text primary key,                                  -- BLR, HYD, ...
  name text not null,
  cluster_id text references clusters(id),
  category text check (category in ('A+','A','B+','B')),
  active boolean not null default true,
  timezone text not null default 'Asia/Kolkata',
  work_start time not null default '10:00',
  work_end time not null default '21:30',
  weekly_off text[] not null default '{Sun}',
  data_source data_source not null default 'live'
);

create table users (                                     -- was: Roles, Artist_Accounts
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  role app_role not null,
  studio_codes text[] not null default '{}',             -- '{*}' = all studios
  cluster_ids text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table holidays (                                  -- was: Holidays
  id bigserial primary key,
  day date not null,
  name text not null,
  studio_code text references studios(code)              -- null = all studios
);
create unique index holidays_day_studio on holidays (day, coalesce(studio_code, '*'));

-- ── Artists ─────────────────────────────────────────────────────────────────
create table artists (                                   -- was: Artists
  id text primary key,
  user_id uuid references users(id),
  name text not null,
  studio_code text not null references studios(code),
  level text not null check (level in ('intern','junior','senior','expert','pro')),
  weekly_hours int not null default 48,
  weekly_off text[] not null default '{}',
  cross_studio boolean not null default false,
  active boolean not null default true,
  data_source data_source not null default 'live'
);

create table artist_skills (                             -- was: Artists."Skills (19)"
  artist_id text references artists(id) on delete cascade,
  skill text not null,
  level smallint not null check (level between 1 and 5),
  validated_by uuid references users(id),
  validated_at timestamptz,
  primary key (artist_id, skill)
);

create table artist_status (                             -- was: Artist_Status, Artist_Status_History, Stations
  id bigserial primary key,
  artist_id text not null references artists(id),
  status text not null check (status in ('available','tattooing','designing','consultation','leave','week_off','training','capacity_full')),
  starts_at timestamptz not null,
  expected_end timestamptz,
  station text,
  linked_ref text,
  source text not null,                                   -- manual | calendar | zoho_sim | zoho
  updated_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table leave (                                     -- was: Leave
  id bigserial primary key,
  artist_id text not null references artists(id),
  from_day date not null,
  to_day date not null,
  reason text,
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

-- ── Clients and designs ─────────────────────────────────────────────────────
create table clients (                                   -- was: Clients, Client_Links, Client_Prefs
  id text primary key,
  display_name text not null,
  identity_hash text,                                     -- hashed email/phone; raw contact stays in Zoho
  zoho_contact_id text,
  preferences jsonb not null default '{}',
  merged_into text references clients(id),
  data_source data_source not null default 'live',
  created_at timestamptz not null default now()
);

create table designs (                                   -- was: the main "Untitled" tab + CRM_Records
  id text primary key,                                    -- DS-xxxx
  studio_code text not null references studios(code),
  client_id text not null references clients(id),
  studio_manager_id uuid references users(id),
  artist_id text references artists(id),
  category text not null,
  complexity text not null check (complexity in ('small','medium','large','complex')),
  urgency text not null default 'normal' check (urgency in ('normal','priority','express','escalated')),
  value_band text not null default 'standard' check (value_band in ('standard','high_value')),
  cover_up boolean not null default false,
  multi_session boolean not null default false,
  placement text,
  brief text,
  tattoo_value numeric(12,2) not null default 0,
  advance_received numeric(12,2) not null default 0,
  design_deadline timestamptz,
  tattoo_date date,
  stage design_stage not null default 'request_raised',
  stage_since timestamptz not null default now(),
  waiting_on waiting_on not null default 'none',
  last_client_message_at timestamptz,
  last_artist_message_at timestamptz,
  chat_space text unique,                                 -- spaces/... (messages stay in Google Chat)
  crm_potential_id text,
  data_source data_source not null default 'live',
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);
create index designs_studio_stage on designs (studio_code, stage);
create index designs_artist on designs (artist_id) where stage not in ('closed','cancelled');

create table stage_history (                             -- was: StageHistory
  id bigserial primary key,
  design_id text not null references designs(id),
  from_stage design_stage,
  to_stage design_stage not null,
  by_user uuid references users(id),
  reason text,
  at timestamptz not null default now()
);

create table allocations (                               -- was: Allocations
  id bigserial primary key,
  design_id text not null references designs(id),
  artist_id text not null references artists(id),
  kind text not null check (kind in ('recommended','assigned','reassigned','override')),
  hours numeric(5,1),
  score int,
  reason text not null,                                   -- recommendation reasons or the override reason
  by_user uuid references users(id),
  at timestamptz not null default now()
);

create table design_versions (                           -- was: Versions, Shares, Quality
  id bigserial primary key,
  design_id text not null references designs(id),
  version int not null,
  file_ref text not null,                                 -- Drive file id / storage path
  format text check (format in ('image','pdf')),
  shared_at timestamptz,
  decision text check (decision in ('approved','changes_requested')),
  decided_at timestamptz,
  decision_note text,
  quality_checks jsonb,                                   -- per Checklist item: pass/fail/note
  quality_by uuid references users(id),
  unique (design_id, version)
);

create table client_actions (                            -- was: Client_Actions (secure approval links)
  id bigserial primary key,
  design_id text not null references designs(id),
  version int,
  action text not null check (action in ('approve','request_changes','rate','confirm_appointment')),
  token_hash text not null,                               -- single-use link token, hashed
  expires_at timestamptz not null,
  used_at timestamptz,
  note text
);

create table feedback (                                  -- was: Feedback (stars kept separate from NPS)
  id bigserial primary key,
  design_id text not null references designs(id),
  kind text not null check (kind in ('stars','nps')),
  score smallint not null,
  theme text,
  comment text,
  at timestamptz not null default now()
);

-- ── SLA, escalation, communication ──────────────────────────────────────────
create table sla_rules (                                 -- was: SLA_Rules
  issue text primary key,
  label text not null,
  primary_owner app_role not null,
  escalation_owner app_role not null,
  response_limit_min int not null,
  resolution_limit_min int not null
);

create table settings (                                  -- was: SLA_Settings (non-secret config only)
  key text primary key,
  value jsonb not null,
  note text,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now()
);

create table sla_events (                                -- was: CommState, Replies, Delay_Fixes
  id bigserial primary key,
  design_id text not null references designs(id),
  kind text not null,                                     -- reply_warning | reply_breach | draft_late | ...
  waiting_on waiting_on not null,
  working_minutes numeric(8,1) not null,
  cause text,
  at timestamptz not null default now()
);

create table escalations (                               -- was: Escalations
  id bigserial primary key,
  design_id text not null references designs(id),
  studio_code text not null references studios(code),
  issue text not null references sla_rules(issue),
  level int not null default 0,
  owner_role app_role not null,
  owner_user uuid references users(id),
  status text not null default 'open' check (status in ('open','acknowledged','resolved','reopened')),
  response_due timestamptz not null,
  resolution_due timestamptz not null,
  acknowledged_at timestamptz,
  resolved_at timestamptz,
  root_cause text,
  note text,
  data_source data_source not null default 'live',
  created_at timestamptz not null default now()
);

create table chat_sync (                                 -- was: Chat_Sync, Joins, ChatIdentity
  design_id text primary key references designs(id),
  space text not null,
  last_synced_at timestamptz,
  latest_message_at timestamptz,
  page_token text,                                        -- checkpoint for incremental sync
  client_joined_at timestamptz,
  welcome_posted_at timestamptz,
  status text not null default 'ok',
  last_error text
);

create table client_sentiment (                          -- was: Mood, AI_Insights
  id bigserial primary key,
  design_id text not null references designs(id),
  label text not null check (label in ('Happy','Satisfied','Neutral','Frustrated','Critical')),
  score smallint not null check (score between 0 and 100),
  confidence numeric(3,2),
  reasons text,
  evidence_message_ids text[],
  corrected_label text,                                   -- manager correction
  corrected_by uuid references users(id),
  model text,
  analysed_at timestamptz not null default now()
);

-- ── Appointments and revenue ────────────────────────────────────────────────
create table appointments (                              -- was: Appointments, Slot_Offers, Zoho_Sim_Events
  id text primary key,
  idempotency_key text not null unique,
  studio_code text not null references studios(code),
  artist_id text not null references artists(id),
  station text,
  design_id text not null references designs(id),
  client_id text not null references clients(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  expected_revenue numeric(12,2) not null default 0,
  state appointment_state not null default 'proposed',
  hold_until timestamptz,
  google_event_id text,
  zoho_event_id text,
  version int not null default 1,
  data_source data_source not null default 'live',
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
-- No double-booking an artist: confirmed/reserved slots may not overlap.
create extension if not exists btree_gist;
alter table appointments add constraint no_artist_overlap exclude using gist (
  artist_id with =, tstzrange(starts_at, ends_at) with &&
) where (state in ('reserved','pending_confirmation','confirmed'));

create table appointment_history (                       -- was: Appointment_History
  id bigserial primary key,
  appointment_id text not null references appointments(id),
  action text not null,
  from_state appointment_state,
  to_state appointment_state,
  by_user uuid references users(id),
  detail text,
  at timestamptz not null default now()
);

create table revenue_targets (                           -- was: Target_Snapshots (day-wise phasing, M1–M5)
  studio_code text not null references studios(code),
  day date not null,
  scenario text not null check (scenario in ('M1','M2','M3','M4','M5')),
  target numeric(12,2) not null,
  source_version text not null,
  primary key (studio_code, day, scenario)
);

create table crm_refs (                                  -- was: CRM_Records, CRM_Events, Finance (synced copies)
  design_id text primary key references designs(id),
  potential_id text,
  stage text,
  deal_value numeric(12,2),
  paid numeric(12,2),
  outstanding numeric(12,2),
  synced_at timestamptz,
  sync_state text not null default 'not_synced',
  data_source data_source not null default 'simulated'
);

create table recovery_actions (                          -- was: Revenue_Actions
  id bigserial primary key,
  design_id text not null references designs(id),
  studio_code text not null references studios(code),
  kind text not null,
  expected_value numeric(12,2),
  probability numeric(3,2),
  owner_user uuid references users(id),
  due date,
  status text not null default 'open',
  reason text,
  outcome text,
  recovered numeric(12,2),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

-- ── People development ──────────────────────────────────────────────────────
create table training_records (
  id bigserial primary key,
  artist_id text not null references artists(id),
  topic text not null,
  assigned_by uuid references users(id),
  assigned_at timestamptz not null default now(),
  completed_at timestamptz,
  assessment_score smallint,
  follow_up_on date,
  note text
);

-- ── Platform ────────────────────────────────────────────────────────────────
create table notifications (
  id bigserial primary key,
  to_user uuid references users(id),
  channel text not null check (channel in ('chat','email','in_app')),
  kind text not null,
  design_id text references designs(id),
  dedupe_key text unique,                                 -- prevents duplicate alerts
  sent_at timestamptz,
  status text not null default 'queued',
  created_at timestamptz not null default now()
);

create table jobs (                                      -- was: AI_Jobs, Retry
  id bigserial primary key,
  kind text not null,
  payload jsonb not null,
  dedupe_key text unique,
  state text not null default 'queued' check (state in ('queued','running','done','failed')),
  attempts int not null default 0,
  next_try_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create table ai_usage (                                  -- was: AI_Usage, Gemini_Audit
  id bigserial primary key,
  provider text not null,
  model text not null,
  purpose text not null,
  design_id text,
  input_tokens int,
  output_tokens int,
  cost_usd numeric(10,5),
  result text not null,                                   -- ok | refused | error | fallback
  at timestamptz not null default now()
);

create table audit_log (                                 -- was: Audit, Actions, Studio_Decisions
  id bigserial primary key,
  at timestamptz not null default now(),
  user_id uuid references users(id),
  role app_role,
  action text not null,
  target text,
  result text not null,
  detail jsonb                                            -- never message text or secrets
);

-- ── Row-level security: studio isolation enforced in the database ───────────
create or replace function current_app_user() returns users language sql stable as $$
  select * from users where email = auth.jwt() ->> 'email' and active
$$;

create or replace function can_see_studio(p_code text) returns boolean language sql stable as $$
  select exists (
    select 1 from users u
    left join studios s on s.code = p_code
    where u.email = auth.jwt() ->> 'email' and u.active and (
      '*' = any(u.studio_codes) or p_code = any(u.studio_codes) or s.cluster_id = any(u.cluster_ids)
      or u.role in ('system_admin','director','director_artistry','director_revenue','design_ops_manager','design_head','artist_manager')))
$$;

alter table designs enable row level security;
create policy designs_by_studio on designs for select using (can_see_studio(studio_code));
alter table escalations enable row level security;
create policy escalations_by_studio on escalations for select using (can_see_studio(studio_code));
alter table appointments enable row level security;
create policy appointments_by_studio on appointments for select using (can_see_studio(studio_code));
alter table recovery_actions enable row level security;
create policy recovery_by_studio on recovery_actions for select using (can_see_studio(studio_code));
alter table crm_refs enable row level security;            -- financials: server role only for now
alter table audit_log enable row level security;           -- server role only
alter table ai_usage enable row level security;            -- server role only
`,Ue=`-- R2: design registry fields, idempotent requests, ID sequence.

create sequence if not exists design_number start 1001;

alter table designs add column if not exists request_key text unique;        -- duplicate-submission guard
alter table designs add column if not exists approval_status text not null default 'none'
  check (approval_status in ('none','awaiting_client','approved','changes_requested'));
alter table designs add column if not exists archived_at timestamptz;
alter table designs add column if not exists archived_reason text;
alter table designs add column if not exists client_name text;               -- display only; contacts stay in Zoho

create index if not exists designs_active on designs (studio_code) where archived_at is null;
create index if not exists audit_target on audit_log (target, at desc);

-- Studio-scoped clusters lookup used by the API's permission filter.
create index if not exists studios_cluster on studios (cluster_id);
`,Ce=`-- R2: Chat monitoring state (was: Chat_Sync, ChatIdentity tabs).
alter table chat_sync add column if not exists last_message_name text;      -- dedupe at the checkpoint boundary
alter table chat_sync add column if not exists messages_seen int not null default 0;
alter table chat_sync add column if not exists failures int not null default 0;

create table if not exists chat_identities (                                   -- was: ChatIdentity
  chat_user_id text primary key,                                               -- users/{id}
  kind text not null check (kind in ('staff','client','app')),
  user_id uuid references users(id),
  resolved_at timestamptz not null default now()
);
`,Se=`-- R3: appointment registry migrated from the old ADI (Appointments, Appointment_History,
-- Slot_Offers, Design_Tasks, Stations). Behaviour matches the old Live_Tests A1–A18.
alter type appointment_state add value if not exists 'expired';

alter table appointments add column if not exists confirmation_requested_at timestamptz;
alter table appointments add column if not exists confirmation_evidence text;
alter table appointments add column if not exists rescheduled_to text references appointments(id);
alter table appointments add column if not exists cancel_reason text;
alter table appointments add column if not exists created_by uuid references users(id);
alter table appointments add column if not exists created_at timestamptz not null default now();

-- A4: the same tattoo station cannot be double-booked either.
alter table appointments add constraint no_station_overlap exclude using gist (
  studio_code with =, station with =, tstzrange(starts_at, ends_at) with &&
) where (station is not null and state in ('reserved','pending_confirmation','confirmed'));

create table if not exists stations (
  studio_code text not null references studios(code),
  code text not null,
  active boolean not null default true,
  primary key (studio_code, code)
);

-- Reverse design planning: six tasks counted back from the appointment (old Design_Tasks).
create table if not exists design_tasks (
  id bigserial primary key,
  appointment_id text not null references appointments(id),
  design_id text not null references designs(id),
  step text not null,
  due date not null,
  state text not null default 'open' check (state in ('open','done','cancelled')),
  mandatory boolean not null default false,
  owner_role app_role not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists design_tasks_design on design_tasks (design_id, state);
`,Te=`-- R3: design journey — files, versions, quality gate, client links, feedback, aftercare.
create table if not exists design_files (
  id uuid primary key default gen_random_uuid(),
  design_id text not null references designs(id),
  filename text not null,
  mime text not null check (mime in ('image/png','image/jpeg','image/webp','application/pdf')),
  size_bytes int not null check (size_bytes > 0 and size_bytes <= 8388608),
  sha256 text not null,
  storage text not null default 'db',      -- 'db' (test/dev) | 'supabase' (production bucket)
  data bytea,                               -- only when storage = 'db'
  storage_key text,
  uploaded_by uuid references users(id),
  uploaded_at timestamptz not null default now()
);

alter table design_versions add column if not exists file_id uuid references design_files(id);
alter table design_versions add column if not exists quality_status text not null default 'pending' check (quality_status in ('pending','passed','failed'));
alter table design_versions add column if not exists quality_at timestamptz;
alter table design_versions add column if not exists created_by uuid references users(id);
alter table design_versions add column if not exists created_at timestamptz not null default now();

alter table designs add column if not exists brief_score smallint;
alter table designs add column if not exists brief_gaps text[];
alter table designs add column if not exists approved_version int;
alter table designs add column if not exists approved_at timestamptz;

alter table client_actions add column if not exists feedback_at timestamptz;
alter table client_actions add column if not exists created_at timestamptz not null default now();
create unique index if not exists client_actions_token on client_actions (token_hash);

alter table feedback add constraint feedback_one_per_kind unique (design_id, kind);

create table if not exists aftercare_checkins (                 -- Day 0 / 7 / 45 / 60
  id bigserial primary key,
  design_id text not null references designs(id),
  day smallint not null check (day in (0, 7, 45, 60)),
  due date not null,
  status text not null default 'due' check (status in ('due','sent','fine','concern','no_reply','done')),
  note text,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now(),
  unique (design_id, day)
);
`,qe=`-- R3: Aliens Revenue Intelligence + Zoho integration boundary (simulator only).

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
`,De=`-- R3: notification delivery, escalation lifecycle, artist schedules and status.
alter table notifications add column if not exists to_role app_role;
alter table notifications add column if not exists studio_code text references studios(code);
alter table notifications add column if not exists message text;
alter table notifications add column if not exists attempts int not null default 0;
alter table notifications add column if not exists next_try_at timestamptz not null default now();
alter table notifications add column if not exists last_error text;
alter table notifications add column if not exists read_at timestamptz;
alter table notifications add column if not exists escalation_id bigint references escalations(id);
create index if not exists notifications_due on notifications (status, next_try_at);

alter table escalations add column if not exists acknowledged_by uuid references users(id);
alter table escalations add column if not exists resolved_by uuid references users(id);
alter table escalations add column if not exists reopened_at timestamptz;

alter table artists add column if not exists shift_start time;   -- null = studio hours
alter table artists add column if not exists shift_end time;
`,Le=`-- R4: Artist Intelligence (skill catalogue, evidence, training plans, scorecard corrections),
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
`,Me=`-- R5: calendar synchronisation (old tests C1–C16) and Chat join / welcome tracking. Additive only.

-- One link per appointment per provider: what we last wrote, where, and whether it worked.
create table if not exists calendar_links (
  appointment_id text not null references appointments(id),
  provider text not null check (provider in ('google','sim')),
  calendar_id text not null,
  external_id text,
  synced_state text,                       -- tentative | confirmed | completed | removed
  synced_hash text,
  synced_at timestamptz,
  attempts int not null default 0,
  last_error text,
  primary key (appointment_id, provider)
);

create table if not exists calendar_sync_log (
  id bigserial primary key,
  appointment_id text,
  provider text not null,
  calendar_id text not null,
  op text not null,                        -- create | update | move | delete | reconcile_delete | reconcile_create | conflict_check
  external_id text,
  result text not null,                    -- ok | error | skipped
  detail text,
  at timestamptz not null default now()
);

-- The simulated calendar used in development and tests (no Google account needed).
create table if not exists sim_calendar_events (
  calendar_id text not null,
  event_id text not null,
  summary text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'tentative',
  appointment_ref text,                    -- private extended property "adiAppointmentId"
  primary key (calendar_id, event_id)
);

-- Optional per-artist calendars (e.g. an artist's own test calendar). Null = the studio/test calendar.
alter table artists add column if not exists calendar_id text;
alter table studios add column if not exists calendar_id text;

-- Chat: join tracking and the welcome workflow (old Joins tab).
alter table chat_sync add column if not exists client_joined_at timestamptz;
alter table chat_sync add column if not exists welcome_due_at timestamptz;
alter table chat_sync add column if not exists welcome_posted_at timestamptz;
alter table chat_sync add column if not exists welcome_status text;            -- pending | posted | skipped_not_approved | failed
alter table chat_sync add column if not exists last_client_reply_at timestamptz;
alter table chat_sync add column if not exists last_staff_reply_at timestamptz;
`,Pe=`-- R6/R7: recovery ownership, report runs and recipients, saved filters. Additive only.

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
`,$e=`-- R8: audit log protection and retention support. Additive.

-- The audit log is append-only: no role (including the application) may change or remove rows.
create or replace function audit_log_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'audit_log is append-only';
end $$;
drop trigger if exists audit_log_no_update on audit_log;
create trigger audit_log_no_update before update or delete on audit_log for each row execute function audit_log_append_only();
drop trigger if exists audit_log_no_truncate on audit_log;
create trigger audit_log_no_truncate before truncate on audit_log for each statement execute function audit_log_append_only();

-- Retention runs are recorded so the policy can be shown to be applied.
create table if not exists retention_runs (
  id bigserial primary key,
  run_at timestamptz not null default now(),
  detail jsonb not null
);
`;var Y={},j={},le;function Ne(){if(le)return j;le=1,j.byteLength=a,j.toByteArray=g,j.fromByteArray=T;for(var f=[],u=[],I=typeof Uint8Array<"u"?Uint8Array:Array,b="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",_=0,m=b.length;_<m;++_)f[_]=b[_],u[b.charCodeAt(_)]=_;u[45]=62,u[95]=63;function d(l){var p=l.length;if(p%4>0)throw new Error("Invalid string. Length must be a multiple of 4");var y=l.indexOf("=");y===-1&&(y=p);var R=y===p?0:4-y%4;return[y,R]}function a(l){var p=d(l),y=p[0],R=p[1];return(y+R)*3/4-R}function F(l,p,y){return(p+y)*3/4-y}function g(l){var p,y=d(l),R=y[0],U=y[1],A=new I(F(l,R,U)),C=0,L=U>0?R-4:R,v;for(v=0;v<L;v+=4)p=u[l.charCodeAt(v)]<<18|u[l.charCodeAt(v+1)]<<12|u[l.charCodeAt(v+2)]<<6|u[l.charCodeAt(v+3)],A[C++]=p>>16&255,A[C++]=p>>8&255,A[C++]=p&255;return U===2&&(p=u[l.charCodeAt(v)]<<2|u[l.charCodeAt(v+1)]>>4,A[C++]=p&255),U===1&&(p=u[l.charCodeAt(v)]<<10|u[l.charCodeAt(v+1)]<<4|u[l.charCodeAt(v+2)]>>2,A[C++]=p>>8&255,A[C++]=p&255),A}function h(l){return f[l>>18&63]+f[l>>12&63]+f[l>>6&63]+f[l&63]}function E(l,p,y){for(var R,U=[],A=p;A<y;A+=3)R=(l[A]<<16&16711680)+(l[A+1]<<8&65280)+(l[A+2]&255),U.push(h(R));return U.join("")}function T(l){for(var p,y=l.length,R=y%3,U=[],A=16383,C=0,L=y-R;C<L;C+=A)U.push(E(l,C,C+A>L?L:C+A));return R===1?(p=l[y-1],U.push(f[p>>2]+f[p<<4&63]+"==")):R===2&&(p=(l[y-2]<<8)+l[y-1],U.push(f[p>>10]+f[p>>4&63]+f[p<<2&63]+"=")),U.join("")}return j}var G={};var ue;function je(){return ue||(ue=1,G.read=function(f,u,I,b,_){var m,d,a=_*8-b-1,F=(1<<a)-1,g=F>>1,h=-7,E=I?_-1:0,T=I?-1:1,l=f[u+E];for(E+=T,m=l&(1<<-h)-1,l>>=-h,h+=a;h>0;m=m*256+f[u+E],E+=T,h-=8);for(d=m&(1<<-h)-1,m>>=-h,h+=b;h>0;d=d*256+f[u+E],E+=T,h-=8);if(m===0)m=1-g;else{if(m===F)return d?NaN:(l?-1:1)*(1/0);d=d+Math.pow(2,b),m=m-g}return(l?-1:1)*d*Math.pow(2,m-b)},G.write=function(f,u,I,b,_,m){var d,a,F,g=m*8-_-1,h=(1<<g)-1,E=h>>1,T=_===23?Math.pow(2,-24)-Math.pow(2,-77):0,l=b?0:m-1,p=b?1:-1,y=u<0||u===0&&1/u<0?1:0;for(u=Math.abs(u),isNaN(u)||u===1/0?(a=isNaN(u)?1:0,d=h):(d=Math.floor(Math.log(u)/Math.LN2),u*(F=Math.pow(2,-d))<1&&(d--,F*=2),d+E>=1?u+=T/F:u+=T*Math.pow(2,1-E),u*F>=2&&(d++,F/=2),d+E>=h?(a=0,d=h):d+E>=1?(a=(u*F-1)*Math.pow(2,_),d=d+E):(a=u*Math.pow(2,E-1)*Math.pow(2,_),d=0));_>=8;f[I+l]=a&255,l+=p,a/=256,_-=8);for(d=d<<_|a,g+=_;g>0;f[I+l]=d&255,l+=p,d/=256,g-=8);f[I+l-p]|=y*128}),G}var de;function Oe(){return de||(de=1,(function(f){const u=Ne(),I=je(),b=typeof Symbol=="function"&&typeof Symbol.for=="function"?Symbol.for("nodejs.util.inspect.custom"):null;f.Buffer=a,f.SlowBuffer=A,f.INSPECT_MAX_BYTES=50;const _=2147483647;f.kMaxLength=_,a.TYPED_ARRAY_SUPPORT=m(),!a.TYPED_ARRAY_SUPPORT&&typeof console<"u"&&typeof console.error=="function"&&console.error("This browser lacks typed array (Uint8Array) support which is required by `buffer` v5.x. Use `buffer` v4.x if you require old browser support.");function m(){try{const n=new Uint8Array(1),e={foo:function(){return 42}};return Object.setPrototypeOf(e,Uint8Array.prototype),Object.setPrototypeOf(n,e),n.foo()===42}catch{return!1}}Object.defineProperty(a.prototype,"parent",{enumerable:!0,get:function(){if(a.isBuffer(this))return this.buffer}}),Object.defineProperty(a.prototype,"offset",{enumerable:!0,get:function(){if(a.isBuffer(this))return this.byteOffset}});function d(n){if(n>_)throw new RangeError('The value "'+n+'" is invalid for option "size"');const e=new Uint8Array(n);return Object.setPrototypeOf(e,a.prototype),e}function a(n,e,t){if(typeof n=="number"){if(typeof e=="string")throw new TypeError('The "string" argument must be of type string. Received type number');return E(n)}return F(n,e,t)}a.poolSize=8192;function F(n,e,t){if(typeof n=="string")return T(n,e);if(ArrayBuffer.isView(n))return p(n);if(n==null)throw new TypeError("The first argument must be one of type string, Buffer, ArrayBuffer, Array, or Array-like Object. Received type "+typeof n);if(q(n,ArrayBuffer)||n&&q(n.buffer,ArrayBuffer)||typeof SharedArrayBuffer<"u"&&(q(n,SharedArrayBuffer)||n&&q(n.buffer,SharedArrayBuffer)))return y(n,e,t);if(typeof n=="number")throw new TypeError('The "value" argument must not be of type number. Received type number');const i=n.valueOf&&n.valueOf();if(i!=null&&i!==n)return a.from(i,e,t);const r=R(n);if(r)return r;if(typeof Symbol<"u"&&Symbol.toPrimitive!=null&&typeof n[Symbol.toPrimitive]=="function")return a.from(n[Symbol.toPrimitive]("string"),e,t);throw new TypeError("The first argument must be one of type string, Buffer, ArrayBuffer, Array, or Array-like Object. Received type "+typeof n)}a.from=function(n,e,t){return F(n,e,t)},Object.setPrototypeOf(a.prototype,Uint8Array.prototype),Object.setPrototypeOf(a,Uint8Array);function g(n){if(typeof n!="number")throw new TypeError('"size" argument must be of type number');if(n<0)throw new RangeError('The value "'+n+'" is invalid for option "size"')}function h(n,e,t){return g(n),n<=0?d(n):e!==void 0?typeof t=="string"?d(n).fill(e,t):d(n).fill(e):d(n)}a.alloc=function(n,e,t){return h(n,e,t)};function E(n){return g(n),d(n<0?0:U(n)|0)}a.allocUnsafe=function(n){return E(n)},a.allocUnsafeSlow=function(n){return E(n)};function T(n,e){if((typeof e!="string"||e==="")&&(e="utf8"),!a.isEncoding(e))throw new TypeError("Unknown encoding: "+e);const t=C(n,e)|0;let i=d(t);const r=i.write(n,e);return r!==t&&(i=i.slice(0,r)),i}function l(n){const e=n.length<0?0:U(n.length)|0,t=d(e);for(let i=0;i<e;i+=1)t[i]=n[i]&255;return t}function p(n){if(q(n,Uint8Array)){const e=new Uint8Array(n);return y(e.buffer,e.byteOffset,e.byteLength)}return l(n)}function y(n,e,t){if(e<0||n.byteLength<e)throw new RangeError('"offset" is outside of buffer bounds');if(n.byteLength<e+(t||0))throw new RangeError('"length" is outside of buffer bounds');let i;return e===void 0&&t===void 0?i=new Uint8Array(n):t===void 0?i=new Uint8Array(n,e):i=new Uint8Array(n,e,t),Object.setPrototypeOf(i,a.prototype),i}function R(n){if(a.isBuffer(n)){const e=U(n.length)|0,t=d(e);return t.length===0||n.copy(t,0,0,e),t}if(n.length!==void 0)return typeof n.length!="number"||W(n.length)?d(0):l(n);if(n.type==="Buffer"&&Array.isArray(n.data))return l(n.data)}function U(n){if(n>=_)throw new RangeError("Attempt to allocate Buffer larger than maximum size: 0x"+_.toString(16)+" bytes");return n|0}function A(n){return+n!=n&&(n=0),a.alloc(+n)}a.isBuffer=function(e){return e!=null&&e._isBuffer===!0&&e!==a.prototype},a.compare=function(e,t){if(q(e,Uint8Array)&&(e=a.from(e,e.offset,e.byteLength)),q(t,Uint8Array)&&(t=a.from(t,t.offset,t.byteLength)),!a.isBuffer(e)||!a.isBuffer(t))throw new TypeError('The "buf1", "buf2" arguments must be one of type Buffer or Uint8Array');if(e===t)return 0;let i=e.length,r=t.length;for(let o=0,s=Math.min(i,r);o<s;++o)if(e[o]!==t[o]){i=e[o],r=t[o];break}return i<r?-1:r<i?1:0},a.isEncoding=function(e){switch(String(e).toLowerCase()){case"hex":case"utf8":case"utf-8":case"ascii":case"latin1":case"binary":case"base64":case"ucs2":case"ucs-2":case"utf16le":case"utf-16le":return!0;default:return!1}},a.concat=function(e,t){if(!Array.isArray(e))throw new TypeError('"list" argument must be an Array of Buffers');if(e.length===0)return a.alloc(0);let i;if(t===void 0)for(t=0,i=0;i<e.length;++i)t+=e[i].length;const r=a.allocUnsafe(t);let o=0;for(i=0;i<e.length;++i){let s=e[i];if(q(s,Uint8Array))o+s.length>r.length?(a.isBuffer(s)||(s=a.from(s)),s.copy(r,o)):Uint8Array.prototype.set.call(r,s,o);else if(a.isBuffer(s))s.copy(r,o);else throw new TypeError('"list" argument must be an Array of Buffers');o+=s.length}return r};function C(n,e){if(a.isBuffer(n))return n.length;if(ArrayBuffer.isView(n)||q(n,ArrayBuffer))return n.byteLength;if(typeof n!="string")throw new TypeError('The "string" argument must be one of type string, Buffer, or ArrayBuffer. Received type '+typeof n);const t=n.length,i=arguments.length>2&&arguments[2]===!0;if(!i&&t===0)return 0;let r=!1;for(;;)switch(e){case"ascii":case"latin1":case"binary":return t;case"utf8":case"utf-8":return J(n).length;case"ucs2":case"ucs-2":case"utf16le":case"utf-16le":return t*2;case"hex":return t>>>1;case"base64":return se(n).length;default:if(r)return i?-1:J(n).length;e=(""+e).toLowerCase(),r=!0}}a.byteLength=C;function L(n,e,t){let i=!1;if((e===void 0||e<0)&&(e=0),e>this.length||((t===void 0||t>this.length)&&(t=this.length),t<=0)||(t>>>=0,e>>>=0,t<=e))return"";for(n||(n="utf8");;)switch(n){case"hex":return be(this,e,t);case"utf8":case"utf-8":return K(this,e,t);case"ascii":return ge(this,e,t);case"latin1":case"binary":return we(this,e,t);case"base64":return ye(this,e,t);case"ucs2":case"ucs-2":case"utf16le":case"utf-16le":return ke(this,e,t);default:if(i)throw new TypeError("Unknown encoding: "+n);n=(n+"").toLowerCase(),i=!0}}a.prototype._isBuffer=!0;function v(n,e,t){const i=n[e];n[e]=n[t],n[t]=i}a.prototype.swap16=function(){const e=this.length;if(e%2!==0)throw new RangeError("Buffer size must be a multiple of 16-bits");for(let t=0;t<e;t+=2)v(this,t,t+1);return this},a.prototype.swap32=function(){const e=this.length;if(e%4!==0)throw new RangeError("Buffer size must be a multiple of 32-bits");for(let t=0;t<e;t+=4)v(this,t,t+3),v(this,t+1,t+2);return this},a.prototype.swap64=function(){const e=this.length;if(e%8!==0)throw new RangeError("Buffer size must be a multiple of 64-bits");for(let t=0;t<e;t+=8)v(this,t,t+7),v(this,t+1,t+6),v(this,t+2,t+5),v(this,t+3,t+4);return this},a.prototype.toString=function(){const e=this.length;return e===0?"":arguments.length===0?K(this,0,e):L.apply(this,arguments)},a.prototype.toLocaleString=a.prototype.toString,a.prototype.equals=function(e){if(!a.isBuffer(e))throw new TypeError("Argument must be a Buffer");return this===e?!0:a.compare(this,e)===0},a.prototype.inspect=function(){let e="";const t=f.INSPECT_MAX_BYTES;return e=this.toString("hex",0,t).replace(/(.{2})/g,"$1 ").trim(),this.length>t&&(e+=" ... "),"<Buffer "+e+">"},b&&(a.prototype[b]=a.prototype.inspect),a.prototype.compare=function(e,t,i,r,o){if(q(e,Uint8Array)&&(e=a.from(e,e.offset,e.byteLength)),!a.isBuffer(e))throw new TypeError('The "target" argument must be one of type Buffer or Uint8Array. Received type '+typeof e);if(t===void 0&&(t=0),i===void 0&&(i=e?e.length:0),r===void 0&&(r=0),o===void 0&&(o=this.length),t<0||i>e.length||r<0||o>this.length)throw new RangeError("out of range index");if(r>=o&&t>=i)return 0;if(r>=o)return-1;if(t>=i)return 1;if(t>>>=0,i>>>=0,r>>>=0,o>>>=0,this===e)return 0;let s=o-r,c=i-t;const k=Math.min(s,c),w=this.slice(r,o),B=e.slice(t,i);for(let x=0;x<k;++x)if(w[x]!==B[x]){s=w[x],c=B[x];break}return s<c?-1:c<s?1:0};function Z(n,e,t,i,r){if(n.length===0)return-1;if(typeof t=="string"?(i=t,t=0):t>2147483647?t=2147483647:t<-2147483648&&(t=-2147483648),t=+t,W(t)&&(t=r?0:n.length-1),t<0&&(t=n.length+t),t>=n.length){if(r)return-1;t=n.length-1}else if(t<0)if(r)t=0;else return-1;if(typeof e=="string"&&(e=a.from(e,i)),a.isBuffer(e))return e.length===0?-1:X(n,e,t,i,r);if(typeof e=="number")return e=e&255,typeof Uint8Array.prototype.indexOf=="function"?r?Uint8Array.prototype.indexOf.call(n,e,t):Uint8Array.prototype.lastIndexOf.call(n,e,t):X(n,[e],t,i,r);throw new TypeError("val must be string, number or Buffer")}function X(n,e,t,i,r){let o=1,s=n.length,c=e.length;if(i!==void 0&&(i=String(i).toLowerCase(),i==="ucs2"||i==="ucs-2"||i==="utf16le"||i==="utf-16le")){if(n.length<2||e.length<2)return-1;o=2,s/=2,c/=2,t/=2}function k(B,x){return o===1?B[x]:B.readUInt16BE(x*o)}let w;if(r){let B=-1;for(w=t;w<s;w++)if(k(n,w)===k(e,B===-1?0:w-B)){if(B===-1&&(B=w),w-B+1===c)return B*o}else B!==-1&&(w-=w-B),B=-1}else for(t+c>s&&(t=s-c),w=t;w>=0;w--){let B=!0;for(let x=0;x<c;x++)if(k(n,w+x)!==k(e,x)){B=!1;break}if(B)return w}return-1}a.prototype.includes=function(e,t,i){return this.indexOf(e,t,i)!==-1},a.prototype.indexOf=function(e,t,i){return Z(this,e,t,i,!0)},a.prototype.lastIndexOf=function(e,t,i){return Z(this,e,t,i,!1)};function pe(n,e,t,i){t=Number(t)||0;const r=n.length-t;i?(i=Number(i),i>r&&(i=r)):i=r;const o=e.length;i>o/2&&(i=o/2);let s;for(s=0;s<i;++s){const c=parseInt(e.substr(s*2,2),16);if(W(c))return s;n[t+s]=c}return s}function fe(n,e,t,i){return O(J(e,n.length-t),n,t,i)}function _e(n,e,t,i){return O(Ie(e),n,t,i)}function me(n,e,t,i){return O(se(e),n,t,i)}function he(n,e,t,i){return O(Ae(e,n.length-t),n,t,i)}a.prototype.write=function(e,t,i,r){if(t===void 0)r="utf8",i=this.length,t=0;else if(i===void 0&&typeof t=="string")r=t,i=this.length,t=0;else if(isFinite(t))t=t>>>0,isFinite(i)?(i=i>>>0,r===void 0&&(r="utf8")):(r=i,i=void 0);else throw new Error("Buffer.write(string, encoding, offset[, length]) is no longer supported");const o=this.length-t;if((i===void 0||i>o)&&(i=o),e.length>0&&(i<0||t<0)||t>this.length)throw new RangeError("Attempt to write outside buffer bounds");r||(r="utf8");let s=!1;for(;;)switch(r){case"hex":return pe(this,e,t,i);case"utf8":case"utf-8":return fe(this,e,t,i);case"ascii":case"latin1":case"binary":return _e(this,e,t,i);case"base64":return me(this,e,t,i);case"ucs2":case"ucs-2":case"utf16le":case"utf-16le":return he(this,e,t,i);default:if(s)throw new TypeError("Unknown encoding: "+r);r=(""+r).toLowerCase(),s=!0}},a.prototype.toJSON=function(){return{type:"Buffer",data:Array.prototype.slice.call(this._arr||this,0)}};function ye(n,e,t){return e===0&&t===n.length?u.fromByteArray(n):u.fromByteArray(n.slice(e,t))}function K(n,e,t){t=Math.min(n.length,t);const i=[];let r=e;for(;r<t;){const o=n[r];let s=null,c=o>239?4:o>223?3:o>191?2:1;if(r+c<=t){let k,w,B,x;switch(c){case 1:o<128&&(s=o);break;case 2:k=n[r+1],(k&192)===128&&(x=(o&31)<<6|k&63,x>127&&(s=x));break;case 3:k=n[r+1],w=n[r+2],(k&192)===128&&(w&192)===128&&(x=(o&15)<<12|(k&63)<<6|w&63,x>2047&&(x<55296||x>57343)&&(s=x));break;case 4:k=n[r+1],w=n[r+2],B=n[r+3],(k&192)===128&&(w&192)===128&&(B&192)===128&&(x=(o&15)<<18|(k&63)<<12|(w&63)<<6|B&63,x>65535&&x<1114112&&(s=x))}}s===null?(s=65533,c=1):s>65535&&(s-=65536,i.push(s>>>10&1023|55296),s=56320|s&1023),i.push(s),r+=c}return xe(i)}const Q=4096;function xe(n){const e=n.length;if(e<=Q)return String.fromCharCode.apply(String,n);let t="",i=0;for(;i<e;)t+=String.fromCharCode.apply(String,n.slice(i,i+=Q));return t}function ge(n,e,t){let i="";t=Math.min(n.length,t);for(let r=e;r<t;++r)i+=String.fromCharCode(n[r]&127);return i}function we(n,e,t){let i="";t=Math.min(n.length,t);for(let r=e;r<t;++r)i+=String.fromCharCode(n[r]);return i}function be(n,e,t){const i=n.length;(!e||e<0)&&(e=0),(!t||t<0||t>i)&&(t=i);let r="";for(let o=e;o<t;++o)r+=Fe[n[o]];return r}function ke(n,e,t){const i=n.slice(e,t);let r="";for(let o=0;o<i.length-1;o+=2)r+=String.fromCharCode(i[o]+i[o+1]*256);return r}a.prototype.slice=function(e,t){const i=this.length;e=~~e,t=t===void 0?i:~~t,e<0?(e+=i,e<0&&(e=0)):e>i&&(e=i),t<0?(t+=i,t<0&&(t=0)):t>i&&(t=i),t<e&&(t=e);const r=this.subarray(e,t);return Object.setPrototypeOf(r,a.prototype),r};function z(n,e,t){if(n%1!==0||n<0)throw new RangeError("offset is not uint");if(n+e>t)throw new RangeError("Trying to access beyond buffer length")}a.prototype.readUintLE=a.prototype.readUIntLE=function(e,t,i){e=e>>>0,t=t>>>0,i||z(e,t,this.length);let r=this[e],o=1,s=0;for(;++s<t&&(o*=256);)r+=this[e+s]*o;return r},a.prototype.readUintBE=a.prototype.readUIntBE=function(e,t,i){e=e>>>0,t=t>>>0,i||z(e,t,this.length);let r=this[e+--t],o=1;for(;t>0&&(o*=256);)r+=this[e+--t]*o;return r},a.prototype.readUint8=a.prototype.readUInt8=function(e,t){return e=e>>>0,t||z(e,1,this.length),this[e]},a.prototype.readUint16LE=a.prototype.readUInt16LE=function(e,t){return e=e>>>0,t||z(e,2,this.length),this[e]|this[e+1]<<8},a.prototype.readUint16BE=a.prototype.readUInt16BE=function(e,t){return e=e>>>0,t||z(e,2,this.length),this[e]<<8|this[e+1]},a.prototype.readUint32LE=a.prototype.readUInt32LE=function(e,t){return e=e>>>0,t||z(e,4,this.length),(this[e]|this[e+1]<<8|this[e+2]<<16)+this[e+3]*16777216},a.prototype.readUint32BE=a.prototype.readUInt32BE=function(e,t){return e=e>>>0,t||z(e,4,this.length),this[e]*16777216+(this[e+1]<<16|this[e+2]<<8|this[e+3])},a.prototype.readBigUInt64LE=D(function(e){e=e>>>0,P(e,"offset");const t=this[e],i=this[e+7];(t===void 0||i===void 0)&&N(e,this.length-8);const r=t+this[++e]*2**8+this[++e]*2**16+this[++e]*2**24,o=this[++e]+this[++e]*2**8+this[++e]*2**16+i*2**24;return BigInt(r)+(BigInt(o)<<BigInt(32))}),a.prototype.readBigUInt64BE=D(function(e){e=e>>>0,P(e,"offset");const t=this[e],i=this[e+7];(t===void 0||i===void 0)&&N(e,this.length-8);const r=t*2**24+this[++e]*2**16+this[++e]*2**8+this[++e],o=this[++e]*2**24+this[++e]*2**16+this[++e]*2**8+i;return(BigInt(r)<<BigInt(32))+BigInt(o)}),a.prototype.readIntLE=function(e,t,i){e=e>>>0,t=t>>>0,i||z(e,t,this.length);let r=this[e],o=1,s=0;for(;++s<t&&(o*=256);)r+=this[e+s]*o;return o*=128,r>=o&&(r-=Math.pow(2,8*t)),r},a.prototype.readIntBE=function(e,t,i){e=e>>>0,t=t>>>0,i||z(e,t,this.length);let r=t,o=1,s=this[e+--r];for(;r>0&&(o*=256);)s+=this[e+--r]*o;return o*=128,s>=o&&(s-=Math.pow(2,8*t)),s},a.prototype.readInt8=function(e,t){return e=e>>>0,t||z(e,1,this.length),this[e]&128?(255-this[e]+1)*-1:this[e]},a.prototype.readInt16LE=function(e,t){e=e>>>0,t||z(e,2,this.length);const i=this[e]|this[e+1]<<8;return i&32768?i|4294901760:i},a.prototype.readInt16BE=function(e,t){e=e>>>0,t||z(e,2,this.length);const i=this[e+1]|this[e]<<8;return i&32768?i|4294901760:i},a.prototype.readInt32LE=function(e,t){return e=e>>>0,t||z(e,4,this.length),this[e]|this[e+1]<<8|this[e+2]<<16|this[e+3]<<24},a.prototype.readInt32BE=function(e,t){return e=e>>>0,t||z(e,4,this.length),this[e]<<24|this[e+1]<<16|this[e+2]<<8|this[e+3]},a.prototype.readBigInt64LE=D(function(e){e=e>>>0,P(e,"offset");const t=this[e],i=this[e+7];(t===void 0||i===void 0)&&N(e,this.length-8);const r=this[e+4]+this[e+5]*2**8+this[e+6]*2**16+(i<<24);return(BigInt(r)<<BigInt(32))+BigInt(t+this[++e]*2**8+this[++e]*2**16+this[++e]*2**24)}),a.prototype.readBigInt64BE=D(function(e){e=e>>>0,P(e,"offset");const t=this[e],i=this[e+7];(t===void 0||i===void 0)&&N(e,this.length-8);const r=(t<<24)+this[++e]*2**16+this[++e]*2**8+this[++e];return(BigInt(r)<<BigInt(32))+BigInt(this[++e]*2**24+this[++e]*2**16+this[++e]*2**8+i)}),a.prototype.readFloatLE=function(e,t){return e=e>>>0,t||z(e,4,this.length),I.read(this,e,!0,23,4)},a.prototype.readFloatBE=function(e,t){return e=e>>>0,t||z(e,4,this.length),I.read(this,e,!1,23,4)},a.prototype.readDoubleLE=function(e,t){return e=e>>>0,t||z(e,8,this.length),I.read(this,e,!0,52,8)},a.prototype.readDoubleBE=function(e,t){return e=e>>>0,t||z(e,8,this.length),I.read(this,e,!1,52,8)};function S(n,e,t,i,r,o){if(!a.isBuffer(n))throw new TypeError('"buffer" argument must be a Buffer instance');if(e>r||e<o)throw new RangeError('"value" argument is out of bounds');if(t+i>n.length)throw new RangeError("Index out of range")}a.prototype.writeUintLE=a.prototype.writeUIntLE=function(e,t,i,r){if(e=+e,t=t>>>0,i=i>>>0,!r){const c=Math.pow(2,8*i)-1;S(this,e,t,i,c,0)}let o=1,s=0;for(this[t]=e&255;++s<i&&(o*=256);)this[t+s]=e/o&255;return t+i},a.prototype.writeUintBE=a.prototype.writeUIntBE=function(e,t,i,r){if(e=+e,t=t>>>0,i=i>>>0,!r){const c=Math.pow(2,8*i)-1;S(this,e,t,i,c,0)}let o=i-1,s=1;for(this[t+o]=e&255;--o>=0&&(s*=256);)this[t+o]=e/s&255;return t+i},a.prototype.writeUint8=a.prototype.writeUInt8=function(e,t,i){return e=+e,t=t>>>0,i||S(this,e,t,1,255,0),this[t]=e&255,t+1},a.prototype.writeUint16LE=a.prototype.writeUInt16LE=function(e,t,i){return e=+e,t=t>>>0,i||S(this,e,t,2,65535,0),this[t]=e&255,this[t+1]=e>>>8,t+2},a.prototype.writeUint16BE=a.prototype.writeUInt16BE=function(e,t,i){return e=+e,t=t>>>0,i||S(this,e,t,2,65535,0),this[t]=e>>>8,this[t+1]=e&255,t+2},a.prototype.writeUint32LE=a.prototype.writeUInt32LE=function(e,t,i){return e=+e,t=t>>>0,i||S(this,e,t,4,4294967295,0),this[t+3]=e>>>24,this[t+2]=e>>>16,this[t+1]=e>>>8,this[t]=e&255,t+4},a.prototype.writeUint32BE=a.prototype.writeUInt32BE=function(e,t,i){return e=+e,t=t>>>0,i||S(this,e,t,4,4294967295,0),this[t]=e>>>24,this[t+1]=e>>>16,this[t+2]=e>>>8,this[t+3]=e&255,t+4};function ee(n,e,t,i,r){oe(e,i,r,n,t,7);let o=Number(e&BigInt(4294967295));n[t++]=o,o=o>>8,n[t++]=o,o=o>>8,n[t++]=o,o=o>>8,n[t++]=o;let s=Number(e>>BigInt(32)&BigInt(4294967295));return n[t++]=s,s=s>>8,n[t++]=s,s=s>>8,n[t++]=s,s=s>>8,n[t++]=s,t}function te(n,e,t,i,r){oe(e,i,r,n,t,7);let o=Number(e&BigInt(4294967295));n[t+7]=o,o=o>>8,n[t+6]=o,o=o>>8,n[t+5]=o,o=o>>8,n[t+4]=o;let s=Number(e>>BigInt(32)&BigInt(4294967295));return n[t+3]=s,s=s>>8,n[t+2]=s,s=s>>8,n[t+1]=s,s=s>>8,n[t]=s,t+8}a.prototype.writeBigUInt64LE=D(function(e,t=0){return ee(this,e,t,BigInt(0),BigInt("0xffffffffffffffff"))}),a.prototype.writeBigUInt64BE=D(function(e,t=0){return te(this,e,t,BigInt(0),BigInt("0xffffffffffffffff"))}),a.prototype.writeIntLE=function(e,t,i,r){if(e=+e,t=t>>>0,!r){const k=Math.pow(2,8*i-1);S(this,e,t,i,k-1,-k)}let o=0,s=1,c=0;for(this[t]=e&255;++o<i&&(s*=256);)e<0&&c===0&&this[t+o-1]!==0&&(c=1),this[t+o]=(e/s>>0)-c&255;return t+i},a.prototype.writeIntBE=function(e,t,i,r){if(e=+e,t=t>>>0,!r){const k=Math.pow(2,8*i-1);S(this,e,t,i,k-1,-k)}let o=i-1,s=1,c=0;for(this[t+o]=e&255;--o>=0&&(s*=256);)e<0&&c===0&&this[t+o+1]!==0&&(c=1),this[t+o]=(e/s>>0)-c&255;return t+i},a.prototype.writeInt8=function(e,t,i){return e=+e,t=t>>>0,i||S(this,e,t,1,127,-128),e<0&&(e=255+e+1),this[t]=e&255,t+1},a.prototype.writeInt16LE=function(e,t,i){return e=+e,t=t>>>0,i||S(this,e,t,2,32767,-32768),this[t]=e&255,this[t+1]=e>>>8,t+2},a.prototype.writeInt16BE=function(e,t,i){return e=+e,t=t>>>0,i||S(this,e,t,2,32767,-32768),this[t]=e>>>8,this[t+1]=e&255,t+2},a.prototype.writeInt32LE=function(e,t,i){return e=+e,t=t>>>0,i||S(this,e,t,4,2147483647,-2147483648),this[t]=e&255,this[t+1]=e>>>8,this[t+2]=e>>>16,this[t+3]=e>>>24,t+4},a.prototype.writeInt32BE=function(e,t,i){return e=+e,t=t>>>0,i||S(this,e,t,4,2147483647,-2147483648),e<0&&(e=4294967295+e+1),this[t]=e>>>24,this[t+1]=e>>>16,this[t+2]=e>>>8,this[t+3]=e&255,t+4},a.prototype.writeBigInt64LE=D(function(e,t=0){return ee(this,e,t,-BigInt("0x8000000000000000"),BigInt("0x7fffffffffffffff"))}),a.prototype.writeBigInt64BE=D(function(e,t=0){return te(this,e,t,-BigInt("0x8000000000000000"),BigInt("0x7fffffffffffffff"))});function ne(n,e,t,i,r,o){if(t+i>n.length)throw new RangeError("Index out of range");if(t<0)throw new RangeError("Index out of range")}function ie(n,e,t,i,r){return e=+e,t=t>>>0,r||ne(n,e,t,4),I.write(n,e,t,i,23,4),t+4}a.prototype.writeFloatLE=function(e,t,i){return ie(this,e,t,!0,i)},a.prototype.writeFloatBE=function(e,t,i){return ie(this,e,t,!1,i)};function re(n,e,t,i,r){return e=+e,t=t>>>0,r||ne(n,e,t,8),I.write(n,e,t,i,52,8),t+8}a.prototype.writeDoubleLE=function(e,t,i){return re(this,e,t,!0,i)},a.prototype.writeDoubleBE=function(e,t,i){return re(this,e,t,!1,i)},a.prototype.copy=function(e,t,i,r){if(!a.isBuffer(e))throw new TypeError("argument should be a Buffer");if(i||(i=0),!r&&r!==0&&(r=this.length),t>=e.length&&(t=e.length),t||(t=0),r>0&&r<i&&(r=i),r===i||e.length===0||this.length===0)return 0;if(t<0)throw new RangeError("targetStart out of bounds");if(i<0||i>=this.length)throw new RangeError("Index out of range");if(r<0)throw new RangeError("sourceEnd out of bounds");r>this.length&&(r=this.length),e.length-t<r-i&&(r=e.length-t+i);const o=r-i;return this===e&&typeof Uint8Array.prototype.copyWithin=="function"?this.copyWithin(t,i,r):Uint8Array.prototype.set.call(e,this.subarray(i,r),t),o},a.prototype.fill=function(e,t,i,r){if(typeof e=="string"){if(typeof t=="string"?(r=t,t=0,i=this.length):typeof i=="string"&&(r=i,i=this.length),r!==void 0&&typeof r!="string")throw new TypeError("encoding must be a string");if(typeof r=="string"&&!a.isEncoding(r))throw new TypeError("Unknown encoding: "+r);if(e.length===1){const s=e.charCodeAt(0);(r==="utf8"&&s<128||r==="latin1")&&(e=s)}}else typeof e=="number"?e=e&255:typeof e=="boolean"&&(e=Number(e));if(t<0||this.length<t||this.length<i)throw new RangeError("Out of range index");if(i<=t)return this;t=t>>>0,i=i===void 0?this.length:i>>>0,e||(e=0);let o;if(typeof e=="number")for(o=t;o<i;++o)this[o]=e;else{const s=a.isBuffer(e)?e:a.from(e,r),c=s.length;if(c===0)throw new TypeError('The value "'+e+'" is invalid for argument "value"');for(o=0;o<i-t;++o)this[o+t]=s[o%c]}return this};const M={};function H(n,e,t){M[n]=class extends t{constructor(){super(),Object.defineProperty(this,"message",{value:e.apply(this,arguments),writable:!0,configurable:!0}),this.name=`${this.name} [${n}]`,this.stack,delete this.name}get code(){return n}set code(r){Object.defineProperty(this,"code",{configurable:!0,enumerable:!0,value:r,writable:!0})}toString(){return`${this.name} [${n}]: ${this.message}`}}}H("ERR_BUFFER_OUT_OF_BOUNDS",function(n){return n?`${n} is outside of buffer bounds`:"Attempt to access memory outside buffer bounds"},RangeError),H("ERR_INVALID_ARG_TYPE",function(n,e){return`The "${n}" argument must be of type number. Received type ${typeof e}`},TypeError),H("ERR_OUT_OF_RANGE",function(n,e,t){let i=`The value of "${n}" is out of range.`,r=t;return Number.isInteger(t)&&Math.abs(t)>2**32?r=ae(String(t)):typeof t=="bigint"&&(r=String(t),(t>BigInt(2)**BigInt(32)||t<-(BigInt(2)**BigInt(32)))&&(r=ae(r)),r+="n"),i+=` It must be ${e}. Received ${r}`,i},RangeError);function ae(n){let e="",t=n.length;const i=n[0]==="-"?1:0;for(;t>=i+4;t-=3)e=`_${n.slice(t-3,t)}${e}`;return`${n.slice(0,t)}${e}`}function Be(n,e,t){P(e,"offset"),(n[e]===void 0||n[e+t]===void 0)&&N(e,n.length-(t+1))}function oe(n,e,t,i,r,o){if(n>t||n<e){const s=typeof e=="bigint"?"n":"";let c;throw e===0||e===BigInt(0)?c=`>= 0${s} and < 2${s} ** ${(o+1)*8}${s}`:c=`>= -(2${s} ** ${(o+1)*8-1}${s}) and < 2 ** ${(o+1)*8-1}${s}`,new M.ERR_OUT_OF_RANGE("value",c,n)}Be(i,r,o)}function P(n,e){if(typeof n!="number")throw new M.ERR_INVALID_ARG_TYPE(e,"number",n)}function N(n,e,t){throw Math.floor(n)!==n?(P(n,t),new M.ERR_OUT_OF_RANGE("offset","an integer",n)):e<0?new M.ERR_BUFFER_OUT_OF_BOUNDS:new M.ERR_OUT_OF_RANGE("offset",`>= 0 and <= ${e}`,n)}const Ee=/[^+/0-9A-Za-z-_]/g;function ve(n){if(n=n.split("=")[0],n=n.trim().replace(Ee,""),n.length<2)return"";for(;n.length%4!==0;)n=n+"=";return n}function J(n,e){e=e||1/0;let t;const i=n.length;let r=null;const o=[];for(let s=0;s<i;++s){if(t=n.charCodeAt(s),t>55295&&t<57344){if(!r){if(t>56319){(e-=3)>-1&&o.push(239,191,189);continue}else if(s+1===i){(e-=3)>-1&&o.push(239,191,189);continue}r=t;continue}if(t<56320){(e-=3)>-1&&o.push(239,191,189),r=t;continue}t=(r-55296<<10|t-56320)+65536}else r&&(e-=3)>-1&&o.push(239,191,189);if(r=null,t<128){if((e-=1)<0)break;o.push(t)}else if(t<2048){if((e-=2)<0)break;o.push(t>>6|192,t&63|128)}else if(t<65536){if((e-=3)<0)break;o.push(t>>12|224,t>>6&63|128,t&63|128)}else if(t<1114112){if((e-=4)<0)break;o.push(t>>18|240,t>>12&63|128,t>>6&63|128,t&63|128)}else throw new Error("Invalid code point")}return o}function Ie(n){const e=[];for(let t=0;t<n.length;++t)e.push(n.charCodeAt(t)&255);return e}function Ae(n,e){let t,i,r;const o=[];for(let s=0;s<n.length&&!((e-=2)<0);++s)t=n.charCodeAt(s),i=t>>8,r=t%256,o.push(r),o.push(i);return o}function se(n){return u.toByteArray(ve(n))}function O(n,e,t,i){let r;for(r=0;r<i&&!(r+t>=e.length||r>=n.length);++r)e[r+t]=n[r];return r}function q(n,e){return n instanceof e||n!=null&&n.constructor!=null&&n.constructor.name!=null&&n.constructor.name===e.name}function W(n){return n!==n}const Fe=(function(){const n="0123456789abcdef",e=new Array(256);for(let t=0;t<16;++t){const i=t*16;for(let r=0;r<16;++r)e[i+r]=n[t]+n[r]}return e})();function D(n){return typeof BigInt>"u"?ze:n}function ze(){throw new Error("BigInt not supported")}})(Y)),Y}var Ge=Oe();const Ve="idb://aliens-demo-v1";let V=null;const He=()=>!0;async function ce(f){const u=globalThis;u.Buffer??=Ge.Buffer,u.process??={env:{APP_ENV:"demo",CALENDAR_MODE:"sim",ZOHO_MODE:"simulator",AI_PROVIDERS:"",APP_ORIGIN:`${location.origin}/ink/`.replace(/\/$/,"")}},f("Starting the demo database…");const{connectPglite:I,migrate:b}=await $(async()=>{const{connectPglite:g,migrate:h}=await import("./db-BmI2c0IR.js");return{connectPglite:g,migrate:h}},__vite__mapDeps([0,1,2])),_=Object.entries(Object.assign({"../../db/migrations/0001_init.sql":Re,"../../db/migrations/0002_registry.sql":Ue,"../../db/migrations/0003_chat_sync.sql":Ce,"../../db/migrations/0004_appointments.sql":Se,"../../db/migrations/0005_journey.sql":Te,"../../db/migrations/0006_ari.sql":qe,"../../db/migrations/0007_ops.sql":De,"../../db/migrations/0008_artist_intel_actions.sql":Le,"../../db/migrations/0009_calendar_chat.sql":Me,"../../db/migrations/0010_revenue_reports_ux.sql":Pe,"../../db/migrations/0011_security.sql":$e})).map(([g,h])=>({name:g.split("/").pop(),sql:h})),m=await I(Ve,{relaxedDurability:!0});if(await b(m,{stubSupabaseAuth:!0,files:_}),!((await m.query("select count(*)::int n from studios"))[0].n>0)){f("Creating simulated studios, artists and designs (first visit only)…");const{seedSimulated:g,seedCrmSimulator:h}=await $(async()=>{const{seedSimulated:l,seedCrmSimulator:p}=await import("./seed-DcvhP5HP.js");return{seedSimulated:l,seedCrmSimulator:p}},__vite__mapDeps([3,1,2,0]));await g(m,{designs:240}),await h(m);const{SimulatorAdapter:E}=await $(async()=>{const{SimulatorAdapter:l}=await import("./adapter-uu5MGxEe.js");return{SimulatorAdapter:l}},[]),{syncCrm:T}=await $(async()=>{const{syncCrm:l}=await import("./sync-BIUU_1Wp.js");return{syncCrm:l}},[]);await T(m,new E(m)),await m.query("insert into stations select code, s, true from studios, unnest(array['S1','S2','S3']) s on conflict do nothing")}f("Checking what needs attention…");const{refreshActions:a}=await $(async()=>{const{refreshActions:g}=await import("./actions-DFYvg59l.js").then(h=>h.a3);return{refreshActions:g}},__vite__mapDeps([4,1,2,0]));await a(m).catch(()=>{});const{handle:F}=await $(async()=>{const{handle:g}=await import("./router-BauS6AEw.js");return{handle:g}},__vite__mapDeps([5,4,1,2,0,6,7]));return g=>F(g,{db:m})}function Je(f=()=>{}){const u="/ink/api/",I=window.fetch.bind(window);return window.fetch=async(b,_)=>{const m=typeof b=="string"?b:b instanceof URL?b.href:b.url,d=new URL(m,location.origin),a=d.pathname;if(d.origin!==location.origin||!a.startsWith(u))return I(b,_);if(a.startsWith(`${u}assist`))return new Response(JSON.stringify({error:"AI reply drafts need the hosted server; they are not part of the browser demo."}),{status:503,headers:{"content-type":"application/json"}});V??=ce(f);const F=await V,g=new Request(`http://demo${a.slice(4)}${d.search}`,{method:_?.method??"GET",headers:_?.headers,body:_?.body});return F(g)},V=ce(f),V}async function We(){await new Promise(f=>{const u=indexedDB.deleteDatabase("/pglite/aliens-demo-v1");u.onsuccess=u.onerror=u.onblocked=()=>f()}),location.reload()}const Xe=Object.freeze(Object.defineProperty({__proto__:null,installDemoApi:Je,isDemoBackend:He,resetDemoData:We},Symbol.toStringTag,{value:"Module"}));export{Xe as a,Ge as b};
