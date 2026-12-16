-- Login defense P1 (spec mnemo #241): config, fail log, events, alert outbox, stats RPC, alert cron.
-- Service-role only (Edge Function tms-gateway). Not applied to prod.
-- Rollback: drop function public.login_defense_stats(text,text,text), public.login_record_fail(text,text,text),
--   public.login_log_event(text,text,text,jsonb), public.login_alerts_collect();
--   drop table public.login_defense_config, public.login_fail_log, public.login_defense_events, public.login_alert_outbox;
--   select cron.unschedule('login-alerts');

create table if not exists public.login_defense_config (
  key        text primary key,
  value      jsonb       not null,
  updated_at timestamptz not null default now()
);
-- ค่าเริ่มต้น: ฟีเจอร์เสี่ยงปิดไว้ก่อน (decoy/turnstile/alerts) จนกว่าบอสสั่งเปิด
insert into public.login_defense_config (key, value) values
  ('defense_off',         'false'),
  ('ip_limit',            '30'),
  ('user_soft_limit',     '8'),
  ('global_fail_per_min', '100'),
  ('global_calm_per_min', '20'),
  ('decoy_score',         '5'),
  ('captcha_score',       '3'),
  ('tarpit_max_s',        '15'),
  ('min_response_ms',     '800'),
  ('failsafe_per_min',    '5'),
  ('ip24_fail_limit',     '50'),
  ('spray_users',         '5'),
  ('turnstile_enabled',   'false'),
  ('decoy_enabled',       'false'),
  ('alerts_enabled',      'false'),
  ('allow_ips',           '[]')
on conflict (key) do nothing;

create table if not exists public.login_fail_log (
  id       bigserial primary key,
  at       timestamptz not null default now(),
  ip       text not null,
  ip24     text not null,
  username text not null
);
create index if not exists login_fail_log_at_idx   on public.login_fail_log (at);
create index if not exists login_fail_log_ip_idx   on public.login_fail_log (ip, at);
create index if not exists login_fail_log_user_idx on public.login_fail_log (username, at);

create table if not exists public.login_defense_events (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  kind       text not null,   -- honeytoken | honeypot | defense_on | gate_down | decoy_step | cap_fail | decoy_session
  ip         text,
  username   text,
  detail     jsonb not null default '{}'::jsonb,
  alerted_at timestamptz
);
create index if not exists login_defense_events_at_idx on public.login_defense_events (at);
create index if not exists login_defense_events_kind_idx on public.login_defense_events (kind, at);

create table if not exists public.login_alert_outbox (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  body    text not null,
  sent_at timestamptz
);

alter table public.login_defense_config  enable row level security;
alter table public.login_fail_log        enable row level security;
alter table public.login_defense_events  enable row level security;
alter table public.login_alert_outbox    enable row level security;
revoke all on table public.login_defense_config, public.login_fail_log,
  public.login_defense_events, public.login_alert_outbox from anon, authenticated;

create or replace function public.login_defense_stats(p_ip text, p_ip24 text, p_user text)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'ip_fails',   (select count(*) from login_fail_log where ip = p_ip and at > now() - interval '15 minutes'),
    'user_fails', (select count(*) from login_fail_log where username = p_user and at > now() - interval '15 minutes'),
    'ip24_fails', (select count(*) from login_fail_log where ip24 = p_ip24 and at > now() - interval '15 minutes'),
    'ip_users',   (select count(distinct username) from login_fail_log where ip = p_ip and at > now() - interval '15 minutes'),
    'g_fails_1m', (select count(*) from login_fail_log where at > now() - interval '1 minute'),
    'honey_30m',  (select count(*) from login_defense_events where kind = 'honeytoken' and at > now() - interval '30 minutes'),
    'def_on_30m', exists (select 1 from login_defense_events where kind = 'defense_on' and at > now() - interval '30 minutes'),
    'cap_fails',  (select count(*) from login_defense_events where kind = 'cap_fail' and ip = p_ip and at > now() - interval '15 minutes')
  );
$$;

create or replace function public.login_record_fail(p_ip text, p_ip24 text, p_user text)
returns void language sql security definer set search_path = public as $$
  insert into login_fail_log (ip, ip24, username) values (p_ip, p_ip24, left(p_user, 128));
$$;

create or replace function public.login_log_event(p_kind text, p_ip text, p_user text, p_detail jsonb)
returns void language sql security definer set search_path = public as $$
  insert into login_defense_events (kind, ip, username, detail)
  values (left(p_kind, 40), p_ip, left(p_user, 128), coalesce(p_detail, '{}'::jsonb));
$$;

-- รวมเหตุที่ยังไม่แจ้งเป็นข้อความเดียวใน outbox (ทุก 5 นาที); ส่งอีเมลโดย Edge Function login-alert-mail (SMTP จาก Supabase secrets)
-- ไม่เก็บความลับในตารางนี้
create or replace function public.login_alerts_collect()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_body text;
  v_n int;
begin
  -- เก็บกวาดก่อนเสมอ (ไม่ให้ early return ข้ามไป)
  delete from login_fail_log where at < now() - interval '1 day';
  delete from login_defense_events where at < now() - interval '90 days';
  delete from login_alert_outbox where at < now() - interval '90 days';
  select count(*), string_agg(k || ' x' || c, ', ' order by k)
    into v_n, v_body
  from (select kind k, count(*) c from login_defense_events where alerted_at is null group by kind) t;
  if coalesce(v_n, 0) = 0 then return 0; end if;
  insert into login_alert_outbox (body) values ('TMS login defense: ' || v_body);
  update login_defense_events set alerted_at = now() where alerted_at is null;
  return v_n;
end;
$$;

revoke all on function public.login_defense_stats(text,text,text), public.login_record_fail(text,text,text),
  public.login_log_event(text,text,text,jsonb), public.login_alerts_collect() from public, anon, authenticated;
grant execute on function public.login_defense_stats(text,text,text), public.login_record_fail(text,text,text),
  public.login_log_event(text,text,text,jsonb), public.login_alerts_collect() to service_role;

select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'login-alerts';
select cron.schedule('login-alerts', '*/5 * * * *', 'select public.login_alerts_collect()');
