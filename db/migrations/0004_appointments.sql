-- R3: appointment registry migrated from the old ADI (Appointments, Appointment_History,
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
