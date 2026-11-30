-- R2: design registry fields, idempotent requests, ID sequence.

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
