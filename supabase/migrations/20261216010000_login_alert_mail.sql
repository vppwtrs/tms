-- Login defense: email alerts. Cron calls Edge Function login-alert-mail when outbox has unsent rows.
-- Reuses vault secret tms_auto_pull_cron_secret. Not applied to prod. Deploy function + SMTP_* secrets first.
-- Rollback: select cron.unschedule('login-alert-mail'); drop function public.login_alert_mail_trigger();

create or replace function public.login_alert_mail_trigger()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cron text;
  v_req  bigint;
begin
  if not exists (select 1 from login_alert_outbox where sent_at is null) then return null; end if;
  select d.decrypted_secret into v_cron from vault.decrypted_secrets d where d.name = 'tms_auto_pull_cron_secret';
  if v_cron is null then return null; end if;
  select net.http_post(
    url     := 'https://ypkwavdtkhgvhuacwgla.supabase.co/functions/v1/login-alert-mail',
    body    := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_cron),
    timeout_milliseconds := 30000
  ) into v_req;
  return v_req;
end;
$$;

revoke all on function public.login_alert_mail_trigger() from public, anon, authenticated;
grant execute on function public.login_alert_mail_trigger() to service_role;

select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'login-alert-mail';
select cron.schedule('login-alert-mail', '*/5 * * * *', 'select public.login_alert_mail_trigger()');
