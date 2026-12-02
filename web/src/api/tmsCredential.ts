import { supabase, toDataError } from './supabase.js'

/**
 * รหัสบัญชี TMS กลางของบริษัท สำหรับรอบดึงงานอัตโนมัติ (Edge Function tms-auto-pull)
 *
 * ตั้งได้และดูสถานะได้เฉพาะ admin — ฝั่งฐานตรวจซ้ำทุก RPC (`admin only`)
 * **ไม่มีทางอ่านรหัสหรือชื่อผู้ใช้กลับ** สถานะคืนแค่ "ตั้งไว้ไหม ใครตั้ง เมื่อไหร่ รอบล่าสุดเป็นอย่างไร"
 * รหัสผ่านถูกส่งไปครั้งเดียวตอนบันทึก แล้วฟอร์มต้องล้างทิ้งทันที
 */

export interface TmsCredentialStatus {
  configured: boolean
  setByName: string | null
  setAt: string | null
  clearedAt: string | null
  lastRunStartedAt: string | null
  lastRunOk: boolean | null
  lastRunError: string | null
}

interface StatusRow {
  configured: boolean
  set_by_name: string | null
  set_at: string | null
  cleared_at: string | null
  last_run_started_at: string | null
  last_run_ok: boolean | null
  last_run_error: string | null
}

export async function getTmsCredentialStatus(): Promise<TmsCredentialStatus> {
  const { data, error } = await supabase.rpc('admin_tms_credential_status')
  if (error) throw toDataError(error)
  const row = ((Array.isArray(data) ? data[0] : data) ?? {}) as Partial<StatusRow>
  return {
    configured: row.configured === true,
    setByName: row.set_by_name ?? null,
    setAt: row.set_at ?? null,
    clearedAt: row.cleared_at ?? null,
    lastRunStartedAt: row.last_run_started_at ?? null,
    lastRunOk: row.last_run_ok ?? null,
    lastRunError: row.last_run_error ?? null,
  }
}

export async function setTmsCredential(username: string, password: string): Promise<void> {
  const { error } = await supabase.rpc('admin_set_tms_credential', {
    p_username: username.trim(),
    p_password: password,
  })
  /* ข้อความ error จากฐานไม่เคยมีรหัส (ออกแบบไว้ในไมเกรชัน) — แต่ไม่ส่งต่อทั้งก้อนอยู่ดี */
  if (error) throw toDataError(error)
}

export async function clearTmsCredential(): Promise<void> {
  const { error } = await supabase.rpc('admin_clear_tms_credential')
  if (error) throw toDataError(error)
}

/** ตรวจก่อนส่ง — คืนข้อความ error ภาษาไทย หรือ null ถ้าผ่าน (ไม่ trim รหัสผ่าน เพราะช่องว่างอาจเป็นส่วนของรหัส) */
export function validateCredentialInput(username: string, password: string): string | null {
  if (!username.trim()) return 'กรอกชื่อผู้ใช้ TMS'
  if (username.trim().length > 128) return 'ชื่อผู้ใช้ยาวเกินไป'
  if (!password) return 'กรอกรหัสผ่าน TMS'
  if (password.length > 256) return 'รหัสผ่านยาวเกินไป'
  return null
}

/** รหัสสั้นที่ Edge Function บันทึกไว้ -> ข้อความอ่านง่าย (รหัสที่ไม่รู้จักแสดงตามเดิม ไม่ตัดทิ้ง) */
const RUN_ERROR_LABEL: Record<string, string> = {
  tms_login_failed: 'ล็อกอิน TMS ไม่สำเร็จ (ตรวจชื่อผู้ใช้/รหัสผ่าน)',
  tms_unreachable: 'เชื่อมต่อ TMS ไม่ได้',
  tms_token_rejected: 'TMS ปฏิเสธ token',
  tms_warehouses_failed: 'อ่านรายการคลังจาก TMS ไม่สำเร็จ',
  tms_no_allowed_warehouse: 'บัญชีนี้ไม่เห็นคลังที่ระบบรับผิดชอบ',
  tms_pull_failed: 'ดึงข้อมูลจาก TMS ไม่สำเร็จ',
  no_actor: 'ไม่พบแอดมินที่ตั้งรหัส (ถูกปิดบัญชี?) — ตั้งรหัสใหม่',
  tms_timeout: 'TMS ตอบช้าเกินกำหนด',
  tms_warehouse_guid_missing: 'หา GUID ของคลังจาก TMS ไม่เจอ',
  run_interrupted: 'รอบดึงถูกตัดกลางคัน (ฟังก์ชันค้างหรือถูกหยุด)',
  db_push_shipments_failed: 'บันทึกใบสั่งลงฐานไม่สำเร็จ',
  db_push_trips_failed: 'บันทึกเที่ยวลงฐานไม่สำเร็จ',
  db_reconcile_failed: 'เทียบเที่ยวกับ TMS ไม่สำเร็จ',
  db_auto_import_failed: 'นำเข้าอัตโนมัติไม่สำเร็จ',
  db_refresh_qty_failed: 'ซ่อมจำนวนสินค้าไม่สำเร็จ',
  cron_secret_missing: 'ยังไม่ได้ตั้ง cron secret ฝั่งเซิร์ฟเวอร์',
}

/** รหัสรอบดึง -> ข้อความไทย (รหัสที่ไม่รู้จักแสดงตามเดิม) */
export function runErrorLabel(code: string | null): string {
  return (code && RUN_ERROR_LABEL[code]) || code || 'ไม่ทราบสาเหตุ'
}

export function runResultText(s: Pick<TmsCredentialStatus, 'lastRunStartedAt' | 'lastRunOk' | 'lastRunError'>, fmt: (iso: string) => string): string {
  if (!s.lastRunStartedAt) return 'ยังไม่มีรอบดึงอัตโนมัติ'
  const when = fmt(s.lastRunStartedAt)
  if (s.lastRunOk === null) return `รอบล่าสุด ${when} — กำลังทำงาน`
  if (s.lastRunOk) return `รอบล่าสุด ${when} — สำเร็จ`
  const code = s.lastRunError ?? ''
  const label = RUN_ERROR_LABEL[code] ?? (code || 'ไม่ทราบสาเหตุ')
  return `รอบล่าสุด ${when} — ไม่สำเร็จ: ${label}`
}

export function credentialStatusText(s: TmsCredentialStatus, fmt: (iso: string) => string): string {
  if (!s.configured) return s.clearedAt ? `ยังไม่ได้ตั้งรหัส (ล้างเมื่อ ${fmt(s.clearedAt)})` : 'ยังไม่ได้ตั้งรหัส'
  return `ตั้งไว้แล้ว โดย ${s.setByName ?? '—'} เมื่อ ${s.setAt ? fmt(s.setAt) : '—'}`
}

/** รอบดึงเงียบเกินเวลา = cron/pg_net/ฟังก์ชันไม่ทำงาน (404/401/5xx ไม่เขียนแถวรอบ) — เตือนเมื่อตั้งรหัสแล้วแต่ไม่มีรอบใหม่เกิน 15 นาที
 *  ยกเว้นรอบล่าสุดล้มเพราะล็อกอิน: ตอนนั้นระบบพักล็อกอินเองโดยตั้งใจ ข้อความรอบล่าสุดอธิบายอยู่แล้ว */
export const STALE_RUN_MS = 15 * 60 * 1000

export function runIsStale(s: TmsCredentialStatus, now: number = Date.now()): boolean {
  if (!s.configured) return false
  if (s.lastRunError === 'tms_login_failed') return false
  const since = Date.parse(s.lastRunStartedAt ?? s.setAt ?? '')
  if (!Number.isFinite(since)) return false
  return now - since > STALE_RUN_MS
}
