-- R8: audit log protection and retention support. Additive.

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
