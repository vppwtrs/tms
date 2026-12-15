/**
 * จุดเดียวที่ขอ "ตำแหน่งตอนนี้" ของแอปคนขับ
 *
 * ตัวติดตามเที่ยว (useTripTracking) ได้พิกัดทุก ~30 วิอยู่แล้ว จึงเก็บพิกัดล่าสุดไว้ที่นี่
 * ถ้าอายุไม่เกิน 30 วิ ก็ตอบทันที ไม่ต้องรอ GPS อีกรอบ ไม่มีค่อยขอใหม่ครั้งเดียว
 */
export interface Here {
  lat: number
  lng: number
  accuracy: number | null
}

export const FIX_MAX_AGE_MS = 30_000
const GEO_OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: 8000, maximumAge: FIX_MAX_AGE_MS }

let cached: { fix: Here; at: number } | null = null

/** เรียกจาก useTripTracking ทุกครั้งที่ watcher ได้พิกัด */
export function setCachedFix(fix: Here, at: number = Date.now()): void {
  cached = { fix, at }
}

export function clearCachedFix(): void {
  cached = null
}

/** พิกัดล่าสุด (cache ถ้าสด ไม่งั้นขอใหม่ 1 ครั้ง) — ไม่ได้/ปฏิเสธ = null */
export function getHere(): Promise<Here | null> {
  if (cached && Date.now() - cached.at <= FIX_MAX_AGE_MS) return Promise.resolve(cached.fix)
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null)
    try {
      navigator.geolocation.getCurrentPosition(
        (p) => {
          const fix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy ?? null }
          cached = { fix, at: Date.now() }
          resolve(fix)
        },
        () => resolve(null),
        GEO_OPTIONS,
      )
    } catch {
      resolve(null)
    }
  })
}
