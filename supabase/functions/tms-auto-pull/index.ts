/**
 * tms-auto-pull — ดึงงานจาก TMS บริษัทโดยไม่ต้องมีใครเปิดหน้าเว็บ
 *
 * เรียกโดย pg_cron ทุก 5 นาที (public.tms_auto_pull_trigger) ด้วย header
 *   Authorization: Bearer <TMS_AUTO_PULL_CRON_SECRET>
 * จึงต้อง deploy ด้วย verify_jwt = false (ดู supabase/config.toml) — ตัวกันจริงคือ bearer นี้
 *
 * ลำดับ: ตรวจ bearer -> อ่านรหัสบริษัทจาก Vault (RPC get_tms_credential, service_role เท่านั้น)
 *        -> ล็อกอิน TMS (POST /tokens) -> ดึงเที่ยววันนี้ของแต่ละคลัง -> ส่งเข้าฐานด้วย
 *        public.tms_auto_pull_call (ทำงานในนามแอดมินที่ตั้งรหัส) -> บันทึกรอบลง tms_auto_pull_runs
 *
 * ตรรกะดึง/แปลง/ส่ง เหมือนรอบ poll ของเว็บ (web/src/hooks/useTmsPull.ts) ทุกขั้น:
 * pullRecentTrips -> pushShipments -> pushTrips -> reconcile (เฉพาะรอบที่อ่านครบ) -> auto_import -> refresh qty
 *
 * ข้อห้าม (เหมือน tms-gateway):
 *  - ไม่ log / ไม่ตอบ รหัสผ่าน token หรือ body ที่ TMS ส่งกลับ (อาจสะท้อนรหัส)
 *  - บันทึกใน tms_auto_pull_runs.error เป็น "รหัสสั้น" เท่านั้น
 *  - อ่านอย่างเดียวกับ TMS (OPS ใน _shared/tmsOps.ts) — ไม่เขียนกลับ
 *  - ไม่เขียน tms_sessions (ตารางนั้นเป็นของรายผู้ใช้)
 */

import { createClient } from 'jsr:@supabase/supabase-js@2'
import { OPS, scanPages, fetchTripPickingLists } from '../_shared/tmsOps.ts'
import {
  PUSH_CHUNK, TRIP_CHUNK, allowedWarehouses, bangkokToday, bearerOf, chunks, jwtExpiryMs,
  loginBackoffActive, ourCarrier, plRowsOf, safeEqual, shipmentPayload, toTripHeader,
  toWarehouse, tripPayload, unwrap,
  type PlHeader, type TripHeader, type Warehouse,
} from '../_shared/tmsPullCore.ts'

const TMS_BASE = Deno.env.get('TMS_BASE_URL') ?? ''
const TENANT = Deno.env.get('TMS_TENANT') ?? 'root'
const CRON_SECRET = Deno.env.get('TMS_AUTO_PULL_CRON_SECRET') ?? ''

/** เหมือน POLL_MAX_PAGES ของเว็บฝั่ง trips: 2 หน้าแรกพอสำหรับงานของวันนี้ */
const POLL_PAGES = 2

/** เพดานเวลาต่อคำขอ — กัน TMS ค้างจนฟังก์ชันถูกฆ่าก่อนเขียนแถวรอบ */
const LOGIN_TIMEOUT_MS = 20_000
const PULL_TIMEOUT_MS = 60_000

/** เพดานทั้งรอบ 140 วินาที (Edge wall clock 150 วินาที) — เกินแล้วหยุดงานที่เหลือและบันทึก tms_timeout */
const RUN_DEADLINE_MS = 140_000
let deadline = Infinity
const checkDeadline = (): void => {
  if (Date.now() > deadline) throw new PullError('tms_timeout')
}
/** timeout ต่อคำขอ แต่ไม่เกินเวลาที่เหลือของทั้งรอบ */
const capped = (ms: number): number => {
  checkDeadline()
  return Math.max(1000, Math.min(ms, deadline - Date.now()))
}

/** catch ที่กลืนความล้มเหลวของขั้นรอง — แต่เส้นตายของทั้งรอบต้องทะลุขึ้นไปให้รอบถูกบันทึกเป็น tms_timeout */
const rethrowDeadline = (e: unknown): void => {
  if (e instanceof PullError && e.message === 'tms_timeout') throw e
}

const isTimeout = (e: unknown): boolean =>
  e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')

/** ข้อผิดพลาดที่รู้จัก — message เป็นรหัสสั้นที่ปลอดภัยต่อการบันทึก ไม่ใช่ข้อความจาก TMS */
class PullError extends Error {}

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const admin = () =>
  createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  )

type Admin = ReturnType<typeof admin>

/* token ใช้ซ้ำในหน่วยความจำของ isolate เดียว ไม่เขียนลงที่ไหน — ลดจำนวนครั้งที่ล็อกอิน (กัน TMS throttle)
   ผูกกับลายนิ้วมือ SHA-256 ของรหัส เพื่อทิ้ง token ทันทีที่แอดมินเปลี่ยนรหัส */
let cached: { fp: string; token: string; expMs: number } | null = null

async function fingerprint(user: string, pass: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${user}\u0000${pass}`))
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function login(user: string, pass: string): Promise<string> {
  const fp = await fingerprint(user, pass)
  if (cached && cached.fp === fp && cached.expMs - Date.now() > 120_000) return cached.token
  cached = null

  let r: Response
  try {
    r = await fetch(`${TMS_BASE}/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', accept: 'application/json', tenant: TENANT },
      body: JSON.stringify({ userName: user, password: pass }),
      signal: AbortSignal.timeout(capped(LOGIN_TIMEOUT_MS)),
    })
  } catch (e) {
    throw new PullError(isTimeout(e) ? 'tms_timeout' : 'tms_unreachable')
  }
  /* ไม่อ่าน body ของกรณีไม่ผ่าน — อาจสะท้อนรหัสกลับมา */
  if (!r.ok) throw new PullError('tms_login_failed')
  const token = (await r.json().catch(() => null))?.token
  if (typeof token !== 'string' || !token) throw new PullError('tms_login_failed')

  /* ไม่รู้วันหมดอายุ = ไม่เก็บ (ล็อกอินใหม่ทุกรอบ) ดีกว่าเดาแล้วใช้ token ตาย */
  const expMs = jwtExpiryMs(token)
  if (expMs) cached = { fp, token, expMs }
  return token
}

/** คลังที่ระบบรับผิดชอบ — ลำดับเดียวกับ listWarehouses() ในเว็บ */
async function listWarehouses(token: string): Promise<Warehouse[]> {
  const get = async (op: 'myWarehouses' | 'warehouses'): Promise<Warehouse[]> => {
    const spec = OPS[op]({})
    const r = await fetch(TMS_BASE + spec.path, {
      method: spec.method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'Content-Type': 'application/json' },
      body: spec.method === 'GET' ? undefined : JSON.stringify(spec.body ?? {}),
      signal: AbortSignal.timeout(capped(PULL_TIMEOUT_MS)),
    })
    if (r.status === 401) { cached = null; throw new PullError('tms_token_rejected') }
    if (!r.ok) throw new PullError('tms_warehouses_failed')
    return unwrap(await r.json().catch(() => null)).map(toWarehouse).filter((w) => w.code)
  }

  const personal = await get('myWarehouses').catch((e) => {
    if (e instanceof PullError && e.message === 'tms_token_rejected') throw e
    return [] as Warehouse[]
  })
  const fromPersonal = allowedWarehouses(personal)
  if (fromPersonal.length) return fromPersonal

  const found = allowedWarehouses(await get('warehouses'))
  if (!found.length) throw new PullError('tms_no_allowed_warehouse')
  return found
}

async function warehouseGuid(token: string, w: Warehouse): Promise<string> {
  if (w.id) return w.id
  const spec = OPS.warehouses({})
  const r = await fetch(TMS_BASE + spec.path, {
    method: spec.method,
    headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(spec.body ?? {}),
    signal: AbortSignal.timeout(capped(PULL_TIMEOUT_MS)),
  })
  if (!r.ok) throw new PullError('tms_warehouses_failed')
  const hit = unwrap(await r.json().catch(() => null)).map(toWarehouse).find((x) => x.code === w.code && x.id)
  if (!hit) throw new PullError('tms_warehouse_guid_missing')
  return hit.id
}

interface WarehouseRun {
  w: Warehouse
  trips: TripHeader[]
  rows: ReturnType<typeof plRowsOf>
  complete: boolean
}

/** เหมือน pullTrips() ในเว็บ แต่ยิงตรงไม่ผ่าน gateway */
async function pullTodayTrips(token: string, w: Warehouse, today: string): Promise<WarehouseRun> {
  const guid = await warehouseGuid(token, w)
  const scan = await scanPages(
    TMS_BASE, token,
    (page) => OPS.trips({ guid, page }),
    { from: today, dateField: 'orderDate', pageSize: 200, maxPages: POLL_PAGES, timeoutMs: capped(PULL_TIMEOUT_MS) },
  )

  const trips: TripHeader[] = []
  for (const t of scan.items.map(toTripHeader)) {
    const d = (t.orderDate ?? '').slice(0, 10)
    if (!d || d < today || d > today) continue
    const carrierName = ourCarrier(t.carrierName ?? '')
    if (!carrierName) continue
    trips.push({ ...t, carrierName, warehouse: t.warehouse || w.code })
  }

  const withId = trips.filter((t) => t.id)
  const detailed = withId.length
    ? await fetchTripPickingLists(TMS_BASE, token, withId.map((t) => String(t.id)), () => capped(PULL_TIMEOUT_MS))
    : { lists: [] as Array<{ id: string; items: unknown[] }> }
  const byTrip = new Map(detailed.lists.map((l) => [l.id, l.items as PlHeader[]]))

  const headers: PlHeader[] = []
  for (const t of trips) {
    const fromScan = t.id ? byTrip.get(String(t.id)) : undefined
    headers.push(...(fromScan?.length ? fromScan : (t.pickingLists ?? [])))
  }
  return { w, trips, rows: plRowsOf(headers), complete: scan.complete }
}

async function call(sb: Admin, op: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  checkDeadline()
  const { data, error } = await sb.rpc('tms_auto_pull_call', { p_op: op, p_args: args })
  /* error.message มาจากฐาน ไม่ใช่จาก TMS แต่ก็ไม่ส่งต่อ — ใช้รหัสตาม op */
  if (error) throw new PullError(error.message?.includes('no_actor') ? 'no_actor' : `db_${op}_failed`)
  return (data ?? {}) as Record<string, unknown>
}

async function runPull(sb: Admin, user: string, pass: string): Promise<number> {
  const token = await login(user, pass)
  const today = bangkokToday()
  const warehouses = await listWarehouses(token)

  const runs: WarehouseRun[] = []
  for (const w of warehouses) { checkDeadline(); runs.push(await pullTodayTrips(token, w, today)) }
  const ours = runs.reduce((n, r) => n + r.trips.length, 0)
  if (!ours) return 0

  let changed = 0
  for (const r of runs) {
    for (const part of chunks(shipmentPayload(r.rows), PUSH_CHUNK)) {
      await call(sb, 'push_shipments', { rows: part })
    }
    for (const part of chunks(tripPayload(r.trips), TRIP_CHUNK)) {
      const res = await call(sb, 'push_trips', { rows: part })
      const p = (res.push ?? {}) as { inserted?: number; updated?: number }
      changed += (p.inserted ?? 0) + (p.updated ?? 0)
    }
  }

  /* เทียบเฉพาะรอบที่อ่านครบ ทีละคลัง — เหมือนเว็บ; ล้มไม่ทำให้ทั้งรอบล้ม ของถูกเก็บลงฐานแล้ว */
  for (const r of runs) {
    if (!r.complete) continue
    try {
      await call(sb, 'reconcile', {
        from: today, to: today, warehouses: [r.w.code],
        seen: r.trips.map((t) => t.id).filter((id): id is string => !!id),
      })
    } catch (e) { rethrowDeadline(e) /* อื่น ๆ ไม่ใช่ความล้มเหลวของรอบดึง */ }
  }

  try { await call(sb, 'auto_import', {}) } catch (e) { rethrowDeadline(e) /* เหมือนเว็บ: ล้มอื่น ๆ ไม่ทำให้รอบล้ม */ }
  if (changed > 0) {
    try { await call(sb, 'refresh_qty', {}) } catch (e) { rethrowDeadline(e) /* เหมือนเว็บ */ }
  }
  return ours
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)

  /* ไม่ตั้ง secret = ปิดประตูทั้งบาน ไม่ใช่เปิดโล่ง */
  const given = bearerOf(req.headers.get('authorization'))
  if (!CRON_SECRET || !given || !(await safeEqual(given, CRON_SECRET))) {
    return reply({ error: 'unauthorized' }, 401)
  }
  if (!TMS_BASE) return reply({ error: 'not_configured' }, 500)

  const sb = admin()

  const { data: cred, error: credErr } = await sb.rpc('get_tms_credential')
  if (credErr) return reply({ error: 'credential_read_failed' }, 500)
  if (!cred || typeof cred.username !== 'string' || typeof cred.password !== 'string') {
    /* ยังไม่ได้ตั้งรหัส = ไม่ใช่ความผิดพลาด ไม่ยิง TMS ไม่เขียนแถวรอบ */
    return reply({ skipped: 'no_credential' })
  }

  /* พักล็อกอินหลังรอบที่รหัสผิด จนกว่าแอดมินจะตั้งรหัสใหม่หรือครบ 30 นาที */
  const [{ data: last }, { data: meta }] = await Promise.all([
    sb.from('tms_auto_pull_runs').select('started_at, error').order('started_at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('tms_credential_meta').select('set_at').eq('id', 1).maybeSingle(),
  ])
  if (loginBackoffActive(last ?? null, meta?.set_at ?? null)) return reply({ skipped: 'login_backoff' })

  /* กันรอบซ้อน: เปิดแถวรอบก่อนยิง TMS — มีรอบอื่นเริ่มไม่ถึง 10 นาทีและยังไม่จบ = ข้าม */
  const { data: runId, error: beginErr } = await sb.rpc('tms_auto_pull_begin', { p_source: 'cron' })
  if (beginErr) return reply({ error: 'run_begin_failed' }, 500)
  if (runId == null) return reply({ skipped: 'already_running' })

  const started = new Date()
  deadline = Date.now() + RUN_DEADLINE_MS
  let ok = false
  let jobs = 0
  let code: string | null = null
  try {
    jobs = await runPull(sb, cred.username, cred.password)
    ok = true
  } catch (e) {
    code = e instanceof PullError ? e.message : isTimeout(e) ? 'tms_timeout' : 'tms_pull_failed'
  }

  const { error: logErr } = await sb.rpc('tms_auto_pull_log_run', {
    p_started_at: started.toISOString(),
    p_finished_at: new Date().toISOString(),
    p_ok: ok,
    p_jobs_count: jobs,
    p_error: code,
    p_source: 'cron',
    p_run_id: runId,
  })
  if (logErr) console.warn('tms-auto-pull: log_run failed')

  /* ตอบแค่ผลรวม ไม่มีรหัส/token/ข้อความจาก TMS */
  return reply({ ok, jobs_count: jobs }, ok ? 200 : 502)
})
