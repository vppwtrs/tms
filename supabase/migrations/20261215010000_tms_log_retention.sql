-- Log retention: keep tms_auto_pull_runs and tms_sync_log for 365 days max.
-- No purge existed; cron tms-auto-pull writes every 5 min so both grew forever.
-- Same pattern as app.purge_old_trip_locations (20260818380000) and the random
-- guarded purge in log_tms_pull_run (20260819010000). Idempotent: re-run safe.

create or replace function app.purge_old_tms_logs()
returns integer
language sql
security definer
set search_path to 'public'
as $function$
  with gone_runs as (
    delete from public.tms_auto_pull_runs
     where started_at < now() - interval '365 days'
    returning 1
  ), gone_sync as (
    delete from public.tms_sync_log
     where synced_at < now() - interval '365 days'
    returning 1
  )
  select (select count(*) from gone_runs)::int + (select count(*) from gone_sync)::int;
$function$;

revoke all on function app.purge_old_tms_logs() from public, anon, authenticated;

-- Hook: tms_auto_pull_begin runs every cron cycle (service_role only).
-- Body identical to 20261202100000 plus a ~2% guarded purge (about 6 per day).
create or replace function public.tms_auto_pull_begin(p_source text default 'cron')
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('tms_auto_pull_begin'));
  if random() < 0.02 then
    perform app.purge_old_tms_logs();
  end if;
  if exists (select 1 from public.tms_auto_pull_runs
              where finished_at is null and started_at > now() - interval '10 minutes') then
    return null;
  end if;
  insert into public.tms_auto_pull_runs (started_at, finished_at, source, ok, jobs_count, error)
  values (now(), null, case when p_source in ('cron','manual') then p_source else 'cron' end, false, 0, null)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.tms_auto_pull_begin(text) from public, anon, authenticated;
grant execute on function public.tms_auto_pull_begin(text) to service_role;
