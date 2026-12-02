-- tms_pull_status(): สถานะรอบดึงอัตโนมัติฝั่งเซิร์ฟเวอร์ ให้คนที่มี tms.view อ่านได้ (แถบหน้าออเดอร์)
-- คืนเฉพาะ configured / last_run_at / last_run_ok / jobs_count / error_code
-- ไม่คืน username, password, set_by, ข้อความ error ดิบ (error_code ผ่าน whitelist ตายตัว ไม่งั้นเป็น 'pull_failed')
-- ตารางรอบ/meta ยังเป็น admin-only ตามเดิม — ฟังก์ชันนี้เป็นทางอ่านเดียวของคนทั่วไป
-- ยังไม่ได้รันกับ Postgres จริง — Tester ต้องรันบน local/staging ก่อน apply
-- Rollback: drop function public.tms_pull_status();

create or replace function public.tms_pull_status()
returns table (
  configured  boolean,
  last_run_at timestamptz,
  last_run_ok boolean,
  jobs_count  int,
  error_code  text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_run public.tms_auto_pull_runs;
  v_cfg boolean;
  v_err text;
  v_interrupted boolean;
begin
  if not app.has_perm('tms.view') then
    raise exception 'forbidden';
  end if;

  select m.configured into v_cfg from public.tms_credential_meta m where m.id = 1;
  select * into v_run from public.tms_auto_pull_runs order by started_at desc, id desc limit 1;

  v_interrupted := v_run.id is not null and v_run.finished_at is null
                   and v_run.started_at <= now() - interval '10 minutes';
  v_err := case
    when v_interrupted then 'run_interrupted'
    when v_run.error is null then null
    when v_run.error in (
      'tms_login_failed','tms_unreachable','tms_token_rejected','tms_warehouses_failed',
      'tms_no_allowed_warehouse','tms_pull_failed','no_actor','tms_timeout',
      'tms_warehouse_guid_missing','run_interrupted','db_push_shipments_failed',
      'db_push_trips_failed','db_reconcile_failed','db_auto_import_failed',
      'db_refresh_qty_failed','cron_secret_missing'
    ) then v_run.error
    else 'pull_failed'
  end;

  return query select
    coalesce(v_cfg, false),
    v_run.started_at,
    case when v_run.id is null then null
         when v_interrupted then false
         when v_run.finished_at is null then null
         else v_run.ok end,
    case when v_run.id is null then null else v_run.jobs_count end,
    v_err;
end;
$$;

revoke all on function public.tms_pull_status() from public, anon;
grant execute on function public.tms_pull_status() to authenticated;
