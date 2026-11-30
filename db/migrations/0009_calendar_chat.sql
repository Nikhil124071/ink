-- R5: calendar synchronisation (old tests C1–C16) and Chat join / welcome tracking. Additive only.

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
