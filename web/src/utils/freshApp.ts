/* เครื่องที่ถือหน้าเว็บรุ่นเก่าไว้หลังขึ้นรุ่นใหม่
   ทุกครั้งที่ขึ้นรุ่นใหม่ GitHub Pages ลบไฟล์รุ่นเก่าทิ้ง หน้าเก่าที่ค้างอยู่จึงขอไฟล์ที่ไม่มีแล้ว
   และได้จอขาว ส่วนแอปที่เปิดค้างไว้จะไม่รู้เลยว่ามีเมนูใหม่ */

const KEY = 'tms-fresh-reload'
const GAP_MS = 60_000

/** ไฟล์หลักที่หน้าเว็บอ้างถึง ชื่อเปลี่ยนทุกครั้งที่ขึ้นรุ่นใหม่ */
export function entryOf(html: string): string | null {
  return /assets\/index-[\w-]+\.js/.exec(html)?.[0] ?? null
}

/** โหลดไฟล์ของแอปไม่ได้ (Chrome · Firefox · Safari ใช้คนละข้อความ) */
export function isStaleError(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e)
  return /dynamically imported module|Importing a module script failed|Unable to preload/i.test(m)
}

/** โหลดซ้ำเองได้นาทีละครั้ง กันวนไม่จบตอนโหลดซ้ำแล้วยังพังอยู่ */
export function mayReload(last: string | null, now: number): boolean {
  const t = Number(last)
  return !t || now - t > GAP_MS || now < t
}

/** ดึงหน้าเว็บใหม่ข้ามแคชก่อนค่อยโหลด ไม่งั้นอาจได้หน้าเก่าซ้ำ (แคชของ Pages อยู่ได้ 10 นาที) */
export async function reloadFresh(): Promise<void> {
  try {
    await fetch(import.meta.env.BASE_URL, { cache: 'reload' })
  } catch {
    /* เน็ตหลุด โหลดซ้ำไปก็ยังเปิดจากแคชของเครื่องได้ */
  }
  window.location.reload()
}

/** คืน true เมื่อกำลังโหลดซ้ำให้แล้ว */
export function recover(e: unknown): boolean {
  if (!isStaleError(e) || !navigator.onLine) return false
  try {
    if (!mayReload(sessionStorage.getItem(KEY), Date.now())) return false
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch {
    return false /* จำไม่ได้ว่าเพิ่งโหลดไป เสี่ยงวน ให้คนกดเอง */
  }
  void reloadFresh()
  return true
}

/** เรียก onNew เมื่อบนเว็บเป็นรุ่นใหม่กว่าที่เปิดอยู่ เช็คตอนเปิดและทุกครั้งที่กลับเข้าแอป */
export function watchVersion(onNew: () => void): () => void {
  const mine = entryOf([...document.scripts].map((s) => s.src).join(' '))
  if (!mine) return () => {}
  let last = 0
  const check = async (): Promise<void> => {
    if (document.visibilityState !== 'visible' || Date.now() - last < GAP_MS) return
    last = Date.now()
    try {
      const res = await fetch(import.meta.env.BASE_URL, { cache: 'no-store' })
      const now = res.ok ? entryOf(await res.text()) : null
      if (now && now !== mine) onNew()
    } catch {
      /* ไม่มีเน็ต รอบหน้าค่อยเช็ค */
    }
  }
  const run = (): void => { void check() }
  run()
  document.addEventListener('visibilitychange', run)
  return () => document.removeEventListener('visibilitychange', run)
}
