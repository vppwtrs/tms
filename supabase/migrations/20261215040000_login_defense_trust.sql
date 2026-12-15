-- Login defense P2 (spec #241 step 2/6): known-device/IP trust, flags, admin unflag.
-- Not applied to prod. Rollback: drop the 4 functions + tables user_ip_seen, login_flags.

create table if not exists public.user_ip_seen (
  username        text not null,
  ip              text not null,
  dev             text not null default '',
  last_success_at timestamptz not null default now(),
  primary key (username, ip, dev)
);
create index if not exists user_ip_seen_dev_idx on public.user_ip_seen (username, dev) where dev <> '';

create table if not exists public.login_flags (
  ip         text primary key,
  reason     text not null,
  created_at timestamptz not null default now(),
  until      timestamptz not null
);

alter table public.user_ip_seen enable row level security;
alter table public.login_flags  enable row level security;
revoke all on table public.user_ip_seen, public.login_flags from anon, authenticated;

-- เชื่อใจ = เคยเข้าสำเร็จจาก (user, ip) หรือ (user, อุปกรณ์) ใน 30 วัน
create or replace function public.login_is_trusted(p_user text, p_ip text, p_dev text)
returns boolean language sql security definer set search_path = public as $$
  select exists (
    select 1 from user_ip_seen
    where username = p_user
      and last_success_at > now() - interval '30 days'
      and (ip = p_ip or (p_dev <> '' and dev = p_dev))
  );
$$;

-- เข้าสำเร็จ: จำเครื่อง/IP, ล้างตัวนับล้มเหลวของบัญชีนี้ (ยกเลิกการแกล้งล็อก)
create or replace function public.login_mark_trusted(p_user text, p_ip text, p_dev text)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into user_ip_seen (username, ip, dev, last_success_at)
  values (p_user, p_ip, coalesce(left(p_dev, 64), ''), now())
  on conflict (username, ip, dev) do update set last_success_at = now();
  delete from login_fail_log where username = p_user;
  delete from user_ip_seen where last_success_at < now() - interval '90 days';
end;
$$;

-- แอดมินปลดสถานะ (กันจับผิดคนจริง): ล้างตัวนับ+flag ของ IP และ/หรือบัญชี
create or replace function public.admin_unflag_login(p_ip text default null, p_user text default null)
returns int language plpgsql security definer set search_path = public, app as $$
declare n int := 0; c int;
begin
  if not app.has_perm('users.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_ip is not null then
    delete from login_flags where ip = p_ip; get diagnostics c = row_count; n := n + c;
    delete from login_fail_log where ip = p_ip; get diagnostics c = row_count; n := n + c;
    delete from login_defense_events where ip = p_ip and kind in ('cap_fail', 'honeypot'); get diagnostics c = row_count; n := n + c;
  end if;
  if p_user is not null then
    delete from login_fail_log where username = lower(trim(p_user)); get diagnostics c = row_count; n := n + c;
  end if;
  return n;
end;
$$;

revoke all on function public.login_is_trusted(text,text,text), public.login_mark_trusted(text,text,text) from public, anon, authenticated;
grant execute on function public.login_is_trusted(text,text,text), public.login_mark_trusted(text,text,text) to service_role;
revoke all on function public.admin_unflag_login(text, text) from public, anon;
grant execute on function public.admin_unflag_login(text, text) to authenticated;
