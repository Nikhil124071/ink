-- R3: design journey — files, versions, quality gate, client links, feedback, aftercare.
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
