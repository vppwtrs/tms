-- ผลตรวจรถตอนเช้าของคนขับ — หนึ่งแถวต่อรถหนึ่งคันต่อวัน (ตัดวันตามเวลาไทย)
-- ไม่บังคับ: ไม่มีอะไรในระบบเที่ยวอ้างถึงตารางนี้ ไม่ตรวจก็รับงานและเริ่มเดินทางได้
-- รูปอยู่บน R2 ที่ morning/<trip_id>/<uuid>.<ext> ตารางเก็บแค่ที่อยู่รูป
-- เขียนได้ทางเดียวคือ save_vehicle_check · ฝั่ง ops อ่านด้วย dispatch.view

create table if not exists public.vehicle_checks (
  id               bigint generated always as identity primary key,
  vehicle_id       bigint not null references public.vehicles (id) on delete cascade,
  check_date       date not null default (now() at time zone 'Asia/Bangkok')::date,
  trip_id          bigint references public.trips (id) on delete set null,
  driver_id        bigint references public.drivers (id) on delete set null,
  backup_driver_id bigint references public.drivers (id) on delete set null,
  -- ชื่อ ณ วันตรวจ: แก้ชื่อหรือลบคนขับทีหลัง ผลตรวจเก่าต้องยังอ่านรู้ว่าใครตรวจ
  plate_no         text not null,
  driver_name      text not null,
  backup_name      text,
  odometer_km      integer not null check (odometer_km > 0),
  answers          jsonb not null,
  photos           jsonb not null,
  failed_count     integer not null default 0,
  created_at       timestamptz not null default now(),
  unique (vehicle_id, check_date)
);
create index if not exists vehicle_checks_date_idx on public.vehicle_checks (check_date desc);
create index if not exists vehicle_checks_trip_idx on public.vehicle_checks (trip_id);
create index if not exists vehicle_checks_driver_idx on public.vehicle_checks (driver_id);
create index if not exists vehicle_checks_backup_idx on public.vehicle_checks (backup_driver_id);

alter table public.vehicle_checks enable row level security;
revoke all on public.vehicle_checks from public, anon, authenticated;
grant select on public.vehicle_checks to authenticated;
drop policy if exists vehicle_checks_select on public.vehicle_checks;
create policy vehicle_checks_select on public.vehicle_checks for select to authenticated
  using ((select app.has_perm('dispatch.view')));

-- ผลตรวจวันนี้ของรถในเที่ยวนี้ (null = ยังไม่ตรวจ) — คนขับคนที่สองของคันเดียวกันต้องเห็นว่าตรวจแล้ว
create or replace function public.vehicle_check_today(p_trip_id bigint)
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('at', c.created_at, 'driver', c.driver_name, 'answers', c.answers)
    from public.trips t
    join public.vehicle_checks c on c.vehicle_id = t.vehicle_id
     and c.check_date = (now() at time zone 'Asia/Bangkok')::date
   where t.id = p_trip_id and public.trip_photo_can_write(p_trip_id)
$$;

-- ด่านอัปรูปตรวจรถ: เข้มกว่ารูปเที่ยวทั่วไป เที่ยวที่จบแล้วบันทึกผลไม่ได้ จึงไม่รับรูปให้ค้างบน R2
create or replace function public.vehicle_check_can_upload(p_trip_id bigint)
returns boolean language sql stable security definer set search_path = public
as $$
  select public.trip_photo_can_write(p_trip_id) and exists (
    select 1 from public.trips t where t.id = p_trip_id and t.status::text not in ('completed', 'cancelled'))
$$;

-- รายชื่อให้เลือกคนขับสำรอง — คนขับไม่มี drivers.view จึงคืนแค่ id กับชื่อ ไม่มีเบอร์โทร/ใบขับขี่
create or replace function public.backup_driver_options()
returns table (id bigint, name text) language sql stable security definer set search_path = public
as $$
  select d.id, d.name from public.drivers d
   where app.current_driver_id() is not null and d.id <> app.current_driver_id()
   order by d.name
$$;

create or replace function public.save_vehicle_check(
  p_trip_id bigint, p_odometer_km integer, p_backup_driver_id bigint, p_answers jsonb, p_photos jsonb
) returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_driver  bigint := app.current_driver_id();
  v_day     date := (now() at time zone 'Asia/Bangkok')::date;
  v_vehicle bigint;
  v_status  text;
  v_backup  text;
  v_failed  integer;
  v_owner   bigint;
begin
  if v_driver is null or not public.trip_photo_can_write(p_trip_id) then
    raise exception 'ไม่มีสิทธิ์บันทึกผลตรวจของเที่ยวนี้';
  end if;
  select t.vehicle_id, t.status::text into v_vehicle, v_status from public.trips t where t.id = p_trip_id;
  if v_vehicle is null then raise exception 'เที่ยวนี้ยังไม่มีรถ'; end if;

  -- เน็ตหลุดหลังบันทึกสำเร็จ แล้วคนขับกดซ้ำ ต้องได้ผลเดิม ไม่ใช่ error
  select c.driver_id into v_owner from public.vehicle_checks c
   where c.vehicle_id = v_vehicle and c.check_date = v_day;
  if found then
    if v_owner is distinct from v_driver then raise exception 'รถคันนี้มีคนตรวจแล้ววันนี้'; end if;
    return public.vehicle_check_today(p_trip_id);
  end if;

  -- เที่ยวเก่าใช้ตรวจแทนไม่ได้ ไม่งั้นคนที่เคยขับคันนี้จะจองผลของวันนี้ไว้ก่อน
  if v_status in ('completed', 'cancelled') then raise exception 'เที่ยวนี้จบแล้ว'; end if;
  if coalesce(p_odometer_km, 0) <= 0 then raise exception 'เลขไมล์ไม่ถูกต้อง'; end if;

  if p_backup_driver_id is not null then
    select d.name into v_backup from public.drivers d
     where d.id = p_backup_driver_id and d.id <> v_driver;
    if v_backup is null then raise exception 'ไม่พบคนขับสำรองที่เลือก'; end if;
  end if;

  if jsonb_typeof(p_answers) is distinct from 'object' or jsonb_typeof(p_photos) is distinct from 'object'
     or pg_column_size(p_answers) > 16384 or pg_column_size(p_photos) > 16384
     or not (p_answers ?& array['tire', 'light', 'signal', 'mirror', 'wiper', 'leak', 'fluid', 'belt', 'brake',
                                'body', 'lift', 'gear', 'dashcam']) then
    raise exception 'ข้อมูลผลตรวจไม่ถูกต้อง';
  end if;
  if exists (
    select 1 from jsonb_each(p_answers) a
     where coalesce(a.value ->> 'v', '') not in ('ok', 'bad', 'other')
        or (a.value ->> 'v' <> 'ok' and btrim(coalesce(a.value ->> 'note', '')) = '')
        or (a.value ->> 'v' = 'bad' and not (p_photos ? ('issue:' || a.key)))
  ) then
    raise exception 'ข้อที่ไม่ปกติต้องมีหมายเหตุ และข้อที่ผิดปกติต้องมีรูป';
  end if;
  if not (p_photos ?& array['front', 'left', 'right', 'back', 'cargo', 'cabin']) then
    raise exception 'รูปรอบรถไม่ครบ';
  end if;
  -- กันการอ้างรูปของเที่ยวอื่น: ลิงก์อ่านรูปเซ็นจาก path ที่บันทึกไว้ตรงนี้
  if exists (
    select 1 from jsonb_each_text(p_photos) p
     where coalesce(p.value, '') !~ ('^morning/' || p_trip_id || '/[0-9a-f-]{36}\.(jpg|png|webp)$')
  ) then
    raise exception 'ที่อยู่รูปไม่ถูกต้อง';
  end if;

  select count(*) into v_failed from jsonb_each(p_answers) a where a.value ->> 'v' <> 'ok';

  insert into public.vehicle_checks
    (vehicle_id, check_date, trip_id, driver_id, backup_driver_id, plate_no, driver_name, backup_name,
     odometer_km, answers, photos, failed_count)
  select v_vehicle, v_day, p_trip_id, v_driver, p_backup_driver_id, v.plate_no, d.name, v_backup,
         p_odometer_km, p_answers, p_photos, v_failed
    from public.vehicles v, public.drivers d
   where v.id = v_vehicle and d.id = v_driver
  on conflict (vehicle_id, check_date) do nothing;
  -- สองคนกดพร้อมกัน: คนที่ช้ากว่าต้องรู้ว่าผลที่เก็บไม่ใช่ของตัวเอง
  if not found and not exists (
    select 1 from public.vehicle_checks c
     where c.vehicle_id = v_vehicle and c.check_date = v_day and c.driver_id = v_driver
  ) then
    raise exception 'รถคันนี้มีคนตรวจแล้ววันนี้';
  end if;

  return (select jsonb_build_object('at', c.created_at, 'driver', c.driver_name, 'answers', c.answers)
            from public.vehicle_checks c where c.vehicle_id = v_vehicle and c.check_date = v_day);
end $$;

revoke all on function public.vehicle_check_today(bigint) from public, anon;
revoke all on function public.vehicle_check_can_upload(bigint) from public, anon;
revoke all on function public.backup_driver_options() from public, anon;
revoke all on function public.save_vehicle_check(bigint, integer, bigint, jsonb, jsonb) from public, anon;
grant execute on function public.vehicle_check_today(bigint) to authenticated;
grant execute on function public.vehicle_check_can_upload(bigint) to authenticated;
grant execute on function public.backup_driver_options() to authenticated;
grant execute on function public.save_vehicle_check(bigint, integer, bigint, jsonb, jsonb) to authenticated;
