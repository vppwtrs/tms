-- ตรวจรถตอนเช้า: คนขับเลือกทะเบียนเอง ไม่ต้องมีเที่ยวก่อน (บอสสั่ง 30 ธ.ค. 69)
-- รูปอยู่บน R2 ที่ morning/d<driver_id>/<uuid>.<ext> ผูกกับคนถ่าย ไม่ใช่เที่ยว
-- ของเดิมที่ผูกกับเที่ยว (vehicle_check_today · vehicle_check_can_upload · save_vehicle_check)
-- ยังอยู่ให้แอปรุ่นก่อนที่เปิดค้างไว้บันทึกได้ แอปรุ่นนี้ไม่เรียกแล้ว

-- ด่านอัปรูป: คืน id คนขับที่ล็อกอินอยู่ ใช้เป็นชื่อโฟลเดอร์รูปด้วย · null = ไม่ใช่คนขับ
create or replace function public.vehicle_check_driver()
returns bigint language sql stable security definer set search_path = public
as $$ select app.current_driver_id() $$;

-- รถให้เลือกพร้อมผลตรวจวันนี้ — คนขับไม่มี vehicles.view จึงคืนแค่ทะเบียน
-- คำตอบรายข้อเห็นเฉพาะที่ตัวเองตรวจ หรือรถในเที่ยวที่ยังไม่จบของตัวเอง
create or replace function public.vehicle_check_options()
returns table (id bigint, plate_no text, checked_at timestamptz, checked_by text, mine boolean, answers jsonb)
language sql stable security definer set search_path = public
as $$
  select v.id, v.plate_no, c.created_at, c.driver_name,
         coalesce(c.driver_id = me.id, false),
         case when c.driver_id = me.id or exists (
           select 1 from public.trips t join public.trip_drivers td on td.trip_id = t.id
            where t.vehicle_id = v.id and td.driver_id = me.id and t.status::text not in ('completed', 'cancelled')
         ) then c.answers end
    from (select app.current_driver_id() as id) me
    cross join public.vehicles v
    left join public.vehicle_checks c on c.vehicle_id = v.id
     and c.check_date = (now() at time zone 'Asia/Bangkok')::date
   where me.id is not null and v.status::text <> 'inactive'
   order by v.plate_no
$$;

create or replace function public.save_vehicle_check_for(
  p_vehicle_id bigint, p_odometer_km integer, p_backup_driver_id bigint, p_answers jsonb, p_photos jsonb
) returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_driver bigint := app.current_driver_id();
  v_day    date := (now() at time zone 'Asia/Bangkok')::date;
  v_backup text;
  v_row    public.vehicle_checks;
begin
  if v_driver is null then raise exception 'เฉพาะคนขับบันทึกผลตรวจรถได้'; end if;
  if not exists (select 1 from public.vehicles v where v.id = p_vehicle_id and v.status::text <> 'inactive') then
    raise exception 'ไม่พบรถที่เลือก';
  end if;

  -- เน็ตหลุดหลังบันทึกสำเร็จ แล้วคนขับกดซ้ำ ต้องได้ผลเดิม ไม่ใช่ error
  select * into v_row from public.vehicle_checks c where c.vehicle_id = p_vehicle_id and c.check_date = v_day;
  if not found then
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
    -- กันการอ้างรูปของคนอื่น: ลิงก์อ่านรูปเซ็นจาก path ที่บันทึกไว้ตรงนี้
    if exists (
      select 1 from jsonb_each_text(p_photos) p
       where coalesce(p.value, '') !~ ('^morning/d' || v_driver || '/[0-9a-f-]{36}\.(jpg|png|webp)$')
    ) then
      raise exception 'ที่อยู่รูปไม่ถูกต้อง';
    end if;

    insert into public.vehicle_checks
      (vehicle_id, check_date, trip_id, driver_id, backup_driver_id, plate_no, driver_name, backup_name,
       odometer_km, answers, photos, failed_count)
    select v.id, v_day,
           (select t.id from public.trips t join public.trip_drivers td on td.trip_id = t.id
             where t.vehicle_id = v.id and td.driver_id = v_driver
               and t.status::text not in ('completed', 'cancelled') order by t.id limit 1),
           v_driver, p_backup_driver_id, v.plate_no, d.name, v_backup, p_odometer_km, p_answers, p_photos,
           (select count(*) from jsonb_each(p_answers) a where a.value ->> 'v' <> 'ok')
      from public.vehicles v, public.drivers d
     where v.id = p_vehicle_id and d.id = v_driver
    on conflict (vehicle_id, check_date) do nothing;
    select * into v_row from public.vehicle_checks c where c.vehicle_id = p_vehicle_id and c.check_date = v_day;
  end if;

  -- มีคนอื่นตรวจคันนี้ไปแล้ว รวมกรณีสองคนกดพร้อมกัน: คนที่ช้ากว่าต้องรู้ว่าผลที่เก็บไม่ใช่ของตัวเอง
  if v_row.driver_id is distinct from v_driver then
    raise exception 'รถคันนี้มีคนตรวจแล้ววันนี้ (%)', v_row.driver_name;
  end if;
  return jsonb_build_object('at', v_row.created_at, 'driver', v_row.driver_name, 'answers', v_row.answers);
end $$;

revoke all on function public.vehicle_check_driver() from public, anon;
revoke all on function public.vehicle_check_options() from public, anon;
revoke all on function public.save_vehicle_check_for(bigint, integer, bigint, jsonb, jsonb) from public, anon;
grant execute on function public.vehicle_check_driver() to authenticated;
grant execute on function public.vehicle_check_options() to authenticated;
grant execute on function public.save_vehicle_check_for(bigint, integer, bigint, jsonb, jsonb) to authenticated;
