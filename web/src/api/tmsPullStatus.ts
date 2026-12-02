import { supabase, toDataError } from './supabase.js'
import { runErrorLabel, STALE_RUN_MS } from './tmsCredential.js'

/**
 * สถานะรอบดึงอัตโนมัติฝั่งเซิร์ฟเวอร์ สำหรับแถบหน้าออเดอร์ (คนที่มี tms.view อ่านได้)
 * ไม่มี username/password/ผู้ตั้ง — ฝั่งฐานคืนแค่ 5 ช่องนี้
 */
export interface TmsPullStatus {
  configured: boolean
  lastRunAt: string | null
  /** null = ยังทำงานอยู่ หรือไม่มีรอบ */
  lastRunOk: boolean | null
  jobsCount: number | null
  errorCode: string | null
}

interface Row {
  configured: boolean
  last_run_at: string | null
  last_run_ok: boolean | null
  jobs_count: number | null
  error_code: string | null
}

export async function getTmsPullStatus(): Promise<TmsPullStatus> {
  const { data, error } = await supabase.rpc('tms_pull_status')
  if (error) throw toDataError(error)
  const r = ((Array.isArray(data) ? data[0] : data) ?? {}) as Partial<Row>
  return {
    configured: r.configured === true,
    lastRunAt: r.last_run_at ?? null,
    lastRunOk: r.last_run_ok ?? null,
    jobsCount: r.jobs_count ?? null,
    errorCode: r.error_code ?? null,
  }
}

export type PullBannerKind = 'none' | 'ok' | 'bad'

export interface PullBanner {
  kind: PullBannerKind
  text: string
}

const hhmm = (iso: string): string => {
  const d = new Date(iso)
  return Number.isFinite(d.getTime())
    ? d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false })
    : '—'
}

/** ไม่ได้ตั้งรหัสบริษัท = none (แถบเดิมของรอบเบราว์เซอร์ทำงานต่อ) */
export function pullBanner(s: TmsPullStatus | null, now: number = Date.now()): PullBanner {
  if (!s || !s.configured) return { kind: 'none', text: '' }
  if (!s.lastRunAt) return { kind: 'bad', text: 'ตั้งดึงอัตโนมัติแล้ว แต่ยังไม่มีรอบดึงเลย — ตรวจตารางเวลา/ฟังก์ชันฝั่งเซิร์ฟเวอร์' }
  if (s.lastRunOk === false) {
    return { kind: 'bad', text: `ดึงอัตโนมัติล้มเหลว (${hhmm(s.lastRunAt)}): ${runErrorLabel(s.errorCode)}` }
  }
  const t = Date.parse(s.lastRunAt)
  if (Number.isFinite(t) && now - t > STALE_RUN_MS) {
    return { kind: 'bad', text: `ดึงอัตโนมัติเงียบเกิน 15 นาที (ล่าสุด ${hhmm(s.lastRunAt)}) — ตรวจ cron/ฟังก์ชันฝั่งเซิร์ฟเวอร์` }
  }
  const n = s.jobsCount !== null ? ` (${s.jobsCount} งาน)` : ''
  return { kind: 'ok', text: `ดึงอัตโนมัติทุก 5 นาที · ล่าสุด ${hhmm(s.lastRunAt)}${n}` }
}

/** รอบเบราว์เซอร์ของแต่ละคนหยุดได้เมื่อเซิร์ฟเวอร์ดึงอยู่และปกติ — กันดึงซ้ำสองทาง */
export function serverPullHealthy(s: TmsPullStatus | null, now: number = Date.now()): boolean {
  return pullBanner(s, now).kind === 'ok'
}
