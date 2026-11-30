-- R3: notification delivery, escalation lifecycle, artist schedules and status.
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
