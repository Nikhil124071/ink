-- Aliens Intelligence V2 — initial schema (PostgreSQL 15+, written for Supabase).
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
