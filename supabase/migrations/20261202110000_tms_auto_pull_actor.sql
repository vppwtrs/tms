-- tms-auto-pull: ตัวกลางให้ Edge Function (service_role) เรียก RPC นำเข้าเดิมได้
--
-- ปัญหา: push_tms_trips_and_sync / reconcile_tms_trips / auto_import_trips / refresh_order_item_qty
-- ตรวจสิทธิ์ด้วย app.has_perm(...) ซึ่งอ่านตัวตนจาก auth.uid() — ใต้ service_role ไม่มี uid จึงถูกปฏิเสธ
-- (app.has_perm / app.current_user_id ไม่มีนิยามใน repo สร้างตรงใน DB จึงยืนยันจากโค้ดไม่ได้ว่า service_role ผ่านหรือไม่)
--
-- ทางแก้: ฟังก์ชันนี้ตั้ง JWT claim ของ "แอดมินที่ตั้งรหัสบริษัท" (tms_credential_meta.set_by) เฉพาะใน transaction
-- แล้วเรียก RPC เดิมแทน ผลคือรอบอัตโนมัติทำงานในนามแอดมินคนนั้น และ created_by/synced_by ที่ RPC บันทึก = คนนั้น
-- ไม่มีแอดมินที่ active (หรือไม่ได้ตั้งรหัส) = ไม่ทำอะไร
--
-- ยังไม่ได้รันกับ Postgres จริง (ไม่มี CLI บนเครื่องนี้) — Tester ต้องรันบน local/staging ก่อน apply
-- Rollback: drop function public.tms_auto_pull_call(text, jsonb);

create or replace function public.tms_auto_pull_call(p_op text, p_args jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth uuid;
  v_res  jsonb;
begin
  select u.auth_id into v_auth
    from public.tms_credential_meta m
    join public.users u on u.id = m.set_by
   where m.id = 1 and m.configured and u.is_active and u.role = 'admin';

  if v_auth is null then
    raise exception 'no_actor';
  end if;

  -- local = true: มีผลเฉพาะ transaction นี้ ไม่รั่วไปคำขออื่น
  perform set_config('request.jwt.claim.sub', v_auth::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);

  if p_op = 'push_shipments' then
    v_res := to_jsonb(public.push_tms_shipments(p_args -> 'rows'));
  elsif p_op = 'push_trips' then
    v_res := to_jsonb(public.push_tms_trips_and_sync(p_args -> 'rows'));
  elsif p_op = 'reconcile' then
    v_res := to_jsonb(public.reconcile_tms_trips(
      (p_args ->> 'from')::date,
      (p_args ->> 'to')::date,
      array(select jsonb_array_elements_text(p_args -> 'warehouses')),
      array(select jsonb_array_elements_text(p_args -> 'seen')::uuid)
    ));
  elsif p_op = 'auto_import' then
    v_res := to_jsonb(public.auto_import_trips());
  elsif p_op = 'refresh_qty' then
    v_res := to_jsonb(public.refresh_order_item_qty());
  else
    raise exception 'unknown_op';
  end if;

  return coalesce(v_res, '{}'::jsonb);
end;
$$;

revoke all on function public.tms_auto_pull_call(text, jsonb) from public, anon, authenticated;
grant execute on function public.tms_auto_pull_call(text, jsonb) to service_role;
