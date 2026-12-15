-- P3: honeytoken usernames + canary records (G1, G4). Defensive tripwires only.
-- Honeytokens are fake usernames no real person owns; anyone trying them is probing.
-- Canaries are unique fake values (plate/phone/order) planted in decoy data; if one
-- ever shows up in a later request/log, the decoy data was exfiltrated and replayed.
create table if not exists public.login_honeytokens (
  username   text primary key,
  created_at timestamptz not null default now()
);
create table if not exists public.login_canaries (
  value      text primary key,
  kind       text not null check (kind in ('plate','phone','order','email')),
  created_at timestamptz not null default now()
);
alter table public.login_honeytokens enable row level security;
alter table public.login_canaries enable row level security;
revoke all on public.login_honeytokens, public.login_canaries from anon, authenticated;

insert into public.login_honeytokens(username) values
  ('svc.tms.backup'),('admin.old'),('dispatch.test99'),('tms.sync.svc'),('supervisor.legacy'),('driver.demo77')
on conflict do nothing;

insert into public.login_canaries(value, kind) values
  ('ฆฆ-0917','plate'),('ฆฆ-4408','plate'),('0600000917','phone'),('0600004408','phone'),
  ('DEC-ORD-770917','order'),('DEC-ORD-774408','order')
on conflict do nothing;

create or replace function public.login_is_honeytoken(p_user text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.login_honeytokens where username = lower(btrim(p_user)));
$$;
revoke all on function public.login_is_honeytoken(text) from public, anon, authenticated;
grant execute on function public.login_is_honeytoken(text) to service_role;

-- true if text contains any canary value (called by the gateway on decoy requests)
create or replace function public.login_canary_hit(p_text text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.login_canaries where position(value in coalesce(p_text,'')) > 0);
$$;
revoke all on function public.login_canary_hit(text) from public, anon, authenticated;
grant execute on function public.login_canary_hit(text) to service_role;
