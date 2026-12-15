-- Log retention: keep tms_auto_pull_runs and tms_sync_log for 1 year max.
-- No purge existed; cron tms-auto-pull writes every 5 min so both grew forever.
-- A dedicated daily pg_cron job checks row age and deletes only rows that reached 1 year.
-- tms_auto_pull_begin is NOT touched. Idempotent: safe to re-run.
-- Branch feat/tms-log-retention. NOT applied to prod.
--
-- Rollback:
--   select cron.unschedule('tms-log-retention');
--   drop function app.purge_old_tms_logs();

create or replace function app.purge_old_tms_logs()
returns integer
language sql
security definer
set search_path to 'public'
as $function$
  with gone_runs as (
    delete from public.tms_auto_pull_runs
     where started_at < now() - interval '1 year'
    returning 1
  ), gone_sync as (
    delete from public.tms_sync_log
     where synced_at < now() - interval '1 year'
    returning 1
  )
  select (select count(*) from gone_runs)::int + (select count(*) from gone_sync)::int;
$function$;

revoke all on function app.purge_old_tms_logs() from public, anon, authenticated;

-- Cron: daily 20:00 UTC (03:00 Bangkok). Idempotent (unschedules the old job of the same name first).
select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'tms-log-retention';
select cron.schedule('tms-log-retention', '0 20 * * *', 'select app.purge_old_tms_logs()');
