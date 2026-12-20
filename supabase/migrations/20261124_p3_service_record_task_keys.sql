-- ===========================================================================
-- Phase 3 (Service history): link a service record to the maintenance items
-- (maintenance_tasks.task_key) it completed, so the maintenance schedule can be
-- recalculated from real history.
--
-- `create table if not exists` in schema.sql only adds columns on a FRESH
-- database, so apply this migration on an existing project:
--   Supabase dashboard -> SQL Editor -> New query -> paste and run.
-- It is idempotent: running it more than once is a no-op.
-- ===========================================================================

alter table public.service_records
  add column if not exists task_keys text[] not null default '{}';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'service_records_task_keys_len'
  ) then
    alter table public.service_records
      add constraint service_records_task_keys_len
      check (array_length(task_keys, 1) is null or array_length(task_keys, 1) <= 50);
  end if;
end $$;
