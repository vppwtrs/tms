/* ตรรกะป้องกันล็อกอิน (pure — ไม่แตะ DB/เครือข่าย เพื่อให้เทสต์ได้ตรง ๆ)
   สเปก: mnemo #241. ป้องกันอย่างเดียว ไม่โจมตีกลับ
   กฎเหล็ก: คนที่เคยเข้าสำเร็จจากเครื่อง/IP นี้ (trusted) ไม่ถูกหลอก ไม่ถูกบล็อกตาย
   ยกเว้นใช้ชื่อบัญชีกับดัก (honeytoken) ซึ่งคนจริงไม่มีทางรู้ */

export interface DefenseConfig {
  defense_off: boolean
  ip_limit: number            // ล้มเหลวต่อ IP ใน 15 นาที → 429
  user_soft_limit: number     // ล้มเหลวต่อ username → ต้อง CAPTCHA (soft lock)
  global_fail_per_min: number // G > ค่านี้ → โหมดป้องกัน
  global_calm_per_min: number // G < ค่านี้ ถึงปิดโหมดได้
  decoy_score: number
  captcha_score: number
  tarpit_max_s: number
  min_response_ms: number
  failsafe_per_min: number
  ip24_fail_limit: number
  spray_users: number
  turnstile_enabled: boolean
  decoy_enabled: boolean
  alerts_enabled: boolean
  allow_ips: string[]
}

export const DEFAULT_CONFIG: DefenseConfig = {
  defense_off: false,
  ip_limit: 30,
  user_soft_limit: 8,
  global_fail_per_min: 100,
  global_calm_per_min: 20,
  decoy_score: 5,
  captcha_score: 3,
  tarpit_max_s: 15,
  min_response_ms: 800,
  failsafe_per_min: 5,
  ip24_fail_limit: 50,
  spray_users: 5,
  turnstile_enabled: false,
  decoy_enabled: false,
  alerts_enabled: false,
  allow_ips: [],
}

/** รวมค่าจากตารางตั้งค่า (key → jsonb) ทับค่าเริ่มต้น; ค่าที่ชนิดผิดถูกข้าม */
export function mergeConfig(rows: { key: string; value: unknown }[] | null | undefined): DefenseConfig {
  const cfg: Record<string, unknown> = { ...DEFAULT_CONFIG }
  for (const r of rows ?? []) {
    if (!(r.key in DEFAULT_CONFIG)) continue
    const d = (DEFAULT_CONFIG as unknown as Record<string, unknown>)[r.key]
    if (typeof r.value === typeof d && Array.isArray(r.value) === Array.isArray(d)) cfg[r.key] = r.value
  }
  return cfg as unknown as DefenseConfig
}

export interface Stats {
  ip_fails: number      // ล้มเหลวจาก IP นี้ใน 15 นาที
  user_fails: number    // ล้มเหลวกับ username นี้ใน 15 นาที
  ip24_fails: number    // ล้มเหลวจากกลุ่ม /24 ใน 15 นาที
  ip_users: number      // จำนวน username ต่างกันที่ IP นี้ลองใน 15 นาที
  g_fails_1m: number    // ล้มเหลวทั้งระบบใน 1 นาที
  honey_30m: number     // จำนวนเหตุ honeytoken ใน 30 นาที (ทั้งระบบ)
  def_on_30m: boolean   // เคยเปิดโหมดป้องกันใน 30 นาที
  cap_fails: number     // CAPTCHA ไม่ผ่านจาก IP นี้ใน 15 นาที
}

export const EMPTY_STATS: Stats = {
  ip_fails: 0, user_fails: 0, ip24_fails: 0, ip_users: 0,
  g_fails_1m: 0, honey_30m: 0, def_on_30m: false, cap_fails: 0,
}

export interface Signals {
  honeytoken: boolean
  honeypotFilled: boolean
  ua: string
}

const BOT_UA = /^$|curl|python|wget|httpclient|go-http|axios|node-fetch|okhttp\/|scrapy|bot\b|spider|headless/i

/** คะแนนความน่าสงสัย (decay โดยธรรมชาติ เพราะทุกสัญญาณนับในหน้าต่างเวลา) */
export function computeScore(sig: Signals, st: Stats, cfg: DefenseConfig): number {
  let s = 0
  if (sig.honeytoken) s += 5
  if (sig.honeypotFilled) s += 3
  if (BOT_UA.test(sig.ua.trim())) s += 2
  s += Math.min(6, st.cap_fails * 2)
  if (st.ip24_fails > cfg.ip24_fail_limit) s += 2
  if (st.ip_users > cfg.spray_users) s += 1
  s += Math.floor(st.ip_fails / 5)
  return s
}

/** โหมดป้องกันทั้งระบบ: G สูง หรือเพิ่งมี honeytoken; ปิดเองเมื่อ G ต่ำ */
export function defenseMode(st: Stats, cfg: DefenseConfig): boolean {
  if (st.g_fails_1m > cfg.global_fail_per_min) return true
  if (st.honey_30m > 0) return true
  return st.def_on_30m && st.g_fails_1m >= cfg.global_calm_per_min
}

export type Route = 'legacy' | 'decoy' | 'block' | 'captcha' | 'pass'

export interface Decision {
  route: Route
  score: number
  def: boolean
  delayMs: number
}

/** ตัดสินเส้นทาง (สเปกข้อ 1,3,4,6,7)
 *  trusted → ไม่ถูกหลอก/หน่วง/บล็อก (ยกเว้นชื่อกับดัก) */
export function decide(
  sig: Signals, st: Stats, cfg: DefenseConfig, trusted: boolean,
): Decision {
  if (cfg.defense_off) return { route: 'legacy', score: 0, def: false, delayMs: 0 }
  const def = defenseMode(st, cfg)
  let score = computeScore(sig, st, cfg)
  if (trusted && !sig.honeytoken) score = 0
  const suspect = !trusted || sig.honeytoken
  const delayMs = suspect ? tarpitMs(score)(cfg) : 0
  if (cfg.decoy_enabled && score >= cfg.decoy_score) return { route: 'decoy', score, def, delayMs }
  if (suspect && st.ip_fails >= cfg.ip_limit) return { route: 'block', score, def, delayMs }
  if (suspect && st.user_fails >= cfg.user_soft_limit) return { route: 'captcha', score, def, delayMs }
  if (suspect && (def || score >= cfg.captcha_score)) return { route: 'captcha', score, def, delayMs }
  return { route: 'pass', score, def, delayMs }
}

/** หน่วง 1,2,4,8… วินาที สูงสุด tarpit_max_s (s=0 → ไม่หน่วง) */
export const tarpitMs = (score: number) => (cfg: DefenseConfig): number =>
  score < 1 ? 0 : Math.min(cfg.tarpit_max_s, 2 ** (Math.floor(score) - 1)) * 1000

/** เวลาที่ต้องรอเพิ่มเพื่อให้ตอบไม่เร็วกว่า min — ทุกผลล้มเหลวใช้เวลาเท่ากัน */
export const padMs = (elapsedMs: number, minMs: number): number => Math.max(0, minMs - elapsedMs)

/** ตัวนับสำรองในหน่วยความจำ ใช้เมื่อตัวนับใน DB ล่ม (fail-safe แทน fail-open) */
export class MemGate {
  private hits = new Map<string, { n: number; at: number }>()
  constructor(private perMin: number, private now: () => number = Date.now) {}
  /** true = ยังผ่านได้ */
  allow(ip: string): boolean {
    const t = this.now()
    if (this.hits.size > 5000) {
      for (const [k, v] of this.hits) if (t - v.at >= 60_000) this.hits.delete(k)
    }
    const h = this.hits.get(ip)
    if (!h || t - h.at >= 60_000) { this.hits.set(ip, { n: 1, at: t }); return true }
    h.n += 1
    return h.n <= this.perMin
  }
}

/** แปลง IPv4 เป็นกลุ่ม /24 (IPv6/อื่น ๆ ใช้ค่าเดิม) */
export function ip24(ip: string): string {
  const m = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(ip)
  return m ? `${m[1]}.0/24` : ip
}
