-- TMS auto pull: company TMS login kept in Supabase Vault, admin-only set/clear,
-- server-side 5-minute cron calling Edge Function tms-auto-pull.
--
-- Branch feat/tms-auto-pull. NOT applied to prod. Review with Audit + Security before apply.
--
-- Rollback (manual, run in order; destroys stored credential on purpose):
--   select cron.unschedule('tms-auto-pull');
--   drop function public.tms_auto_pull_trigger();
--   drop function public.tms_auto_pull_begin(text);
--   drop function public.tms_auto_pull_log_run(timestamptz, timestamptz, boolean, int, text, text, bigint);
--   drop function public.get_tms_credential();
--   drop function public.admin_tms_credential_status();
--   drop function public.admin_clear_tms_credential();
--   drop function public.admin_set_tms_credential(text, text);
--   delete from vault.secrets where name in ('tms_company_credential', 'tms_auto_pull_cron_secret');
--   drop table public.tms_auto_pull_runs;
--   drop table public.tms_credential_meta;
--   -- drop extension pg_cron; drop extension pg_net;  -- only if nothing else uses them

-- 1) Extensions ------------------------------------------------------------
create extension if not exists supabase_vault;
-- NOTE for Tester: pg_net always creates schema `net`; after apply verify `select net.http_post(...)` resolves (select to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)')).
-- pg_net owns schema `net` (not relocatable); do not force a schema. Calls below use net.http_post fully qualified.
create extension if not exists pg_net;
create extension if not exists pg_cron with schema pg_catalog;

-- 2) Metadata: who set / cleared the credential (no username, no secret) ----
create table if not exists public.tms_credential_meta (
  id              smallint primary key default 1 check (id = 1),
  configured      boolean not null default false,
  set_by          bigint references public.users(id) on delete set null,
  set_by_name     text,
  set_at          timestamptz,
  cleared_by      bigint references public.users(id) on delete set null,
  cleared_by_name text,
  cleared_at      timestamptz
);

insert into public.tms_credential_meta (id) values (1) on conflict (id) do nothing;

alter table public.tms_credential_meta enable row level security;
revoke all on public.tms_credential_meta from public, anon, authenticated;
grant select on public.tms_credential_meta to authenticated;

drop policy if exists tms_credential_meta_admin_read on public.tms_credential_meta;
create policy tms_credential_meta_admin_read on public.tms_credential_meta
  for select to authenticated
  using (exists (select 1 from public.users u where u.auth_id = auth.uid() and u.role = 'admin' and u.is_active));

-- 3) Run log (no secrets; error text capped at 500 chars by the writer RPC) --
create table if not exists public.tms_auto_pull_runs (
  id          bigserial primary key,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  source      text not null default 'cron' check (source in ('cron', 'manual')),
  ok          boolean not null default false,
  jobs_count  int not null default 0 check (jobs_count >= 0),
  error       text check (error is null or char_length(error) <= 500)
);

create index if not exists tms_auto_pull_runs_started_idx on public.tms_auto_pull_runs (started_at desc);

alter table public.tms_auto_pull_runs enable row level security;
revoke all on public.tms_auto_pull_runs from public, anon, authenticated;
grant select on public.tms_auto_pull_runs to authenticated;

drop policy if exists tms_auto_pull_runs_admin_read on public.tms_auto_pull_runs;
create policy tms_auto_pull_runs_admin_read on public.tms_auto_pull_runs
  for select to authenticated
  using (exists (select 1 from public.users u where u.auth_id = auth.uid() and u.role = 'admin' and u.is_active));

-- 4) Lock Vault down: no direct access for anon / authenticated -------------
-- Access to vault goes only through the security definer functions below (owned by postgres).
revoke usage on schema vault from anon, authenticated;
revoke all on all tables in schema vault from anon, authenticated;
-- (removed: postgres does not own vault internal functions; schema usage revoke above already blocks them)
-- revoke all on all functions in schema vault from anon, authenticated;

-- 5) Admin RPCs ---------------------------------------------------------------

-- Set or replace the company TMS login. Stored as one Vault secret (JSON).
create or replace function public.admin_set_tms_credential(p_username text, p_password text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.users;
  v_user  text := btrim(coalesce(p_username, ''));
  v_json  text;
  v_id    uuid;
begin
  select * into v_actor from public.users where auth_id = auth.uid() and is_active;
  if v_actor.id is null or v_actor.role is distinct from 'admin' then
    raise exception 'admin only';
  end if;
  if v_user = '' or char_length(v_user) > 200 then
    raise exception 'invalid username';
  end if;
  if coalesce(p_password, '') = '' or char_length(p_password) > 500 then
    raise exception 'invalid password';
  end if;

  v_json := jsonb_build_object('username', v_user, 'password', p_password)::text;

  select s.id into v_id from vault.secrets s where s.name = 'tms_company_credential';
  if v_id is null then
    perform vault.create_secret(v_json, 'tms_company_credential', 'Company TMS login for tms-auto-pull');
  else
    perform vault.update_secret(v_id, v_json, 'tms_company_credential', 'Company TMS login for tms-auto-pull');
  end if;

  insert into public.tms_credential_meta (id, configured, set_by, set_by_name, set_at)
  values (1, true, v_actor.id, v_actor.name, now())
  on conflict (id) do update
    set configured  = true,
        set_by      = excluded.set_by,
        set_by_name = excluded.set_by_name,
        set_at      = excluded.set_at;
end;
$$;

-- Remove the company TMS login from Vault.
create or replace function public.admin_clear_tms_credential()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.users;
begin
  select * into v_actor from public.users where auth_id = auth.uid() and is_active;
  if v_actor.id is null or v_actor.role is distinct from 'admin' then
    raise exception 'admin only';
  end if;

  delete from vault.secrets where name = 'tms_company_credential';

  update public.tms_credential_meta
     set configured      = false,
         cleared_by      = v_actor.id,
         cleared_by_name = v_actor.name,
         cleared_at      = now()
   where id = 1;
end;
$$;

-- Status only: is set, who/when, last run. Never returns username or password.
create or replace function public.admin_tms_credential_status()
returns table (
  configured          boolean,
  set_by              bigint,
  set_by_name         text,
  set_at              timestamptz,
  cleared_at          timestamptz,
  last_run_started_at timestamptz,
  last_run_ok         boolean,
  last_run_error      text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.users;
  v_run   public.tms_auto_pull_runs;
begin
  select * into v_actor from public.users where auth_id = auth.uid() and is_active;
  if v_actor.id is null or v_actor.role is distinct from 'admin' then
    raise exception 'admin only';
  end if;

  select * into v_run from public.tms_auto_pull_runs order by started_at desc, id desc limit 1;

  return query
    select m.configured, m.set_by, m.set_by_name, m.set_at, m.cleared_at,
           v_run.started_at,
           case when v_run.finished_at is null and v_run.started_at > now() - interval '10 minutes'
                then null else v_run.ok end,
           case when v_run.finished_at is null and v_run.started_at <= now() - interval '10 minutes'
                then 'run_interrupted' else v_run.error end
      from public.tms_credential_meta m
     where m.id = 1;
end;
$$;

-- 6) Service-role-only functions ------------------------------------------------

-- Edge Function reads the credential. Returns jsonb {"username","password"} or NULL when not set.
create or replace function public.get_tms_credential()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  select d.decrypted_secret into v_secret
    from vault.decrypted_secrets d
   where d.name = 'tms_company_credential';
  if v_secret is null then
    return null;
  end if;
  return v_secret::jsonb;
end;
$$;

-- Edge Function writes one run row. Text is capped at 500 chars here; caller must not pass secrets.
create or replace function public.tms_auto_pull_log_run(
  p_started_at  timestamptz,
  p_finished_at timestamptz,
  p_ok          boolean,
  p_jobs_count  int,
  p_error       text default null,
  p_source      text default 'cron',
  p_run_id      bigint default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if p_source not in ('cron', 'manual') then
    raise exception 'invalid source';
  end if;
  -- finish the row opened by tms_auto_pull_begin when an id is given
  if p_run_id is not null then
    update public.tms_auto_pull_runs
       set finished_at = coalesce(p_finished_at, now()),
           ok = coalesce(p_ok, false),
           jobs_count = greatest(coalesce(p_jobs_count, 0), 0),
           error = left(p_error, 500)
     where id = p_run_id
    returning id into v_id;
    if v_id is not null then return v_id; end if;
  end if;

  insert into public.tms_auto_pull_runs (started_at, finished_at, source, ok, jobs_count, error)
  values (
    coalesce(p_started_at, now()),
    coalesce(p_finished_at, now()),
    p_source,
    coalesce(p_ok, false),
    greatest(coalesce(p_jobs_count, 0), 0),
    left(p_error, 500)
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- Overlap guard: opens a run row (finished_at null). Returns NULL when another run started < 10 min ago
-- and has not finished. A stale unfinished row (process died) stops blocking after 10 min.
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

-- pg_cron target: posts to the Edge Function with the cron bearer kept in Vault (not in cron.job).
create or replace function public.tms_auto_pull_trigger()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cron text;
  v_req  bigint;
begin
  select d.decrypted_secret into v_cron
    from vault.decrypted_secrets d
   where d.name = 'tms_auto_pull_cron_secret';

  if v_cron is null then
    insert into public.tms_auto_pull_runs (started_at, finished_at, source, ok, error)
    values (now(), now(), 'cron', false, 'cron_secret_missing');
    return null;
  end if;

  select net.http_post(
    url     := 'https://ypkwavdtkhgvhuacwgla.supabase.co/functions/v1/tms-auto-pull',
    body    := '{"source":"cron"}'::jsonb,
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'Authorization', 'Bearer ' || v_cron),
    timeout_milliseconds := 30000
  ) into v_req;

  return v_req;
end;
$$;

-- 7) Grants -----------------------------------------------------------------------
-- Supabase default privileges grant new public functions to anon/authenticated, so revoke explicitly.

revoke all on function public.admin_set_tms_credential(text, text) from public, anon;
grant execute on function public.admin_set_tms_credential(text, text) to authenticated, service_role;

revoke all on function public.admin_clear_tms_credential() from public, anon;
grant execute on function public.admin_clear_tms_credential() to authenticated, service_role;

revoke all on function public.admin_tms_credential_status() from public, anon;
grant execute on function public.admin_tms_credential_status() to authenticated, service_role;

revoke all on function public.get_tms_credential() from public, anon, authenticated;
grant execute on function public.get_tms_credential() to service_role;

revoke all on function public.tms_auto_pull_log_run(timestamptz, timestamptz, boolean, int, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.tms_auto_pull_log_run(timestamptz, timestamptz, boolean, int, text, text, bigint)
  to service_role;

revoke all on function public.tms_auto_pull_begin(text) from public, anon, authenticated;
grant execute on function public.tms_auto_pull_begin(text) to service_role;

revoke all on function public.tms_auto_pull_trigger() from public, anon, authenticated;

-- 8) Cron: every 5 minutes. Idempotent (unschedules the old job of the same name first).
select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'tms-auto-pull';
select cron.schedule('tms-auto-pull', '*/5 * * * *', 'select public.tms_auto_pull_trigger()');
