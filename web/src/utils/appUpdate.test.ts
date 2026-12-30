import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { injectAppShell } from '../../vite.appShell'

const SCRIPT = readFileSync(resolve(process.cwd(), process.cwd().endsWith('web') ? '' : 'web', 'app-shell/app-update.js'), 'utf8')
const FEED = 'https://example.test/app/latest.json'
const SUM = 'a'.repeat(64)
const KEY = 'tms-app-update'

type Win = typeof window & { Capacitor?: unknown; __tmsAppUpdate?: { ready: number; check: () => Promise<string>; apply: () => Promise<void> } }
const win = window as Win

let calls: [string, Record<string, unknown>][]
let feed: () => Promise<unknown>
let bundleId: string
let setFails: boolean
let listeners: [string, EventListenerOrEventListenerObject][]

/** เปิดแอปหนึ่งครั้งด้วยรุ่นที่กำหนด เหมือน WebView โหลดหน้าใหม่ */
function open(build: number, native = true): void {
  document.head.innerHTML = '<script type="tms-app" data-src="/assets/index-x.js"></script>'
  document.body.innerHTML = '<div id="root"></div>'
  win.Capacitor = native
    ? {
        isNativePlatform: () => true,
        nativePromise: (_p: string, method: string, opts: Record<string, unknown>) => {
          calls.push([method, opts])
          if (method === 'current') return Promise.resolve({ native: '1.1', bundle: { id: bundleId } })
          if (method === 'download') return Promise.resolve({ id: `b${String(opts.version)}` })
          if (method === 'set') return setFails ? Promise.reject(new Error('gone')) : new Promise(() => {})
          return Promise.resolve({})
        },
      }
    : undefined
  new Function(SCRIPT.replace('__BUILD__', String(build)).replace('__FEED__', FEED))()
}
const appStarted = (): boolean => !!document.querySelector('script[type="module"]')
const render = (): void => { document.getElementById('root')!.innerHTML = '<p>งาน</p>' }
const did = (method: string): Record<string, unknown>[] => calls.filter(([m]) => m === method).map(([, o]) => o)
const mem = (): Record<string, any> => JSON.parse(localStorage.getItem(KEY) ?? '{}')
const latest = (version: number, extra = {}) => () => Promise.resolve({ version, file: `tms-${version}.zip`, checksum: SUM, minNative: '1.1', ...extra })
const tick = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  calls = []
  listeners = []
  bundleId = 'builtin'
  setFails = false
  feed = latest(100)
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: () => feed() })))
  const add = document.addEventListener.bind(document)
  vi.spyOn(document, 'addEventListener').mockImplementation((t: string, l: any, o?: any) => { listeners.push([t, l]); add(t, l, o) })
})
afterEach(() => {
  listeners.forEach(([t, l]) => document.removeEventListener(t, l))
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete win.Capacitor
  delete win.__tmsAppUpdate
})

describe('ตัวอัปเดตในแอป', () => {
  it('ไม่ใช่แอปในเครื่อง: เริ่มแอปทันที ไม่ถามหารุ่นใหม่', async () => {
    open(100, false)
    await tick()
    expect(appStarted()).toBe(true)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('โหลดรุ่นใหม่เบื้องหลัง แต่ไม่สลับกลางงาน แล้วสลับตอนเปิดครั้งถัดไป', async () => {
    feed = latest(200)
    open(100)
    await tick()
    expect(appStarted()).toBe(true)
    render()
    await tick(5000)
    expect(did('download')).toEqual([{ url: 'https://example.test/app/tms-200.zip', version: '200', checksum: SUM }])
    expect(win.__tmsAppUpdate?.ready).toBe(200)
    expect(did('notifyAppReady')).toHaveLength(1)
    expect(did('set')).toHaveLength(0)

    open(100)
    await tick()
    expect(did('set')).toEqual([{ id: 'b200' }])
    expect(appStarted()).toBe(false)
  })

  it('จอขาว: ไม่บอกว่าใช้ได้ (native จึงถอยรุ่น) และสลับไปรุ่นแก้เองทันทีที่มี', async () => {
    open(100)
    await tick(9000)
    expect(did('notifyAppReady')).toHaveLength(0)
    feed = latest(200)
    await tick(62_000)
    expect(did('set')).toEqual([{ id: 'b200' }])
  })

  it('ใช้ได้แล้วพังทีหลัง: ยังเช็คต่อและรับรุ่นแก้', async () => {
    open(100)
    await tick()
    render()
    await tick(5000)
    document.getElementById('root')!.innerHTML = '<div class="fresh-fail">เปิดแอปไม่สำเร็จ</div>'
    feed = latest(200)
    await tick(62_000)
    expect(did('set')).toHaveLength(1)
  })

  it('ครั้งก่อนค้าง: เช็คให้จบก่อนเริ่มแอป และใช้รุ่นแก้โดยไม่แตะโค้ดที่ค้าง', async () => {
    localStorage.setItem(KEY, JSON.stringify({ fails: 1, failsOf: 100, good: 100 }))
    feed = () => new Promise((r) => setTimeout(() => r({ version: 200, file: 'tms-200.zip', checksum: SUM }), 6000))
    open(100)
    await tick(5000)
    expect(appStarted()).toBe(false)
    expect(document.getElementById('tms-update-note')).not.toBeNull()
    await tick(2000)
    expect(did('set')).toHaveLength(1)
    expect(appStarted()).toBe(false)
  })

  it('ครั้งก่อนค้างแต่ไม่มีเน็ต: เปิดแอปต่อได้เลย', async () => {
    localStorage.setItem(KEY, JSON.stringify({ fails: 3, failsOf: 100 }))
    feed = () => Promise.reject(new Error('offline'))
    open(100)
    await tick(100)
    expect(appStarted()).toBe(true)
  })

  it('รุ่นที่ยังไม่เคยใช้ได้รอไม่เกิน 4 วินาที ไม่ชนเวลาถอยรุ่นของ native', async () => {
    localStorage.setItem(KEY, JSON.stringify({ fails: 5, failsOf: 100, good: 90 }))
    bundleId = 'b100'
    feed = () => new Promise(() => {})
    open(100)
    await tick(3900)
    expect(appStarted()).toBe(false)
    await tick(300)
    expect(appStarted()).toBe(true)
  })

  it('รุ่นที่เสียลองไม่เกิน 2 ครั้ง แต่รุ่นที่ใหม่กว่ายังรับเสมอ', async () => {
    localStorage.setItem(KEY, JSON.stringify({ tries: { 200: 2 } }))
    feed = latest(200)
    open(100)
    await tick(2000)
    expect(did('download')).toHaveLength(0)
    expect(await win.__tmsAppUpdate?.check()).toBe('bad')
    feed = latest(300)
    expect(await win.__tmsAppUpdate?.check()).toBe('ready')
  })

  it('ไฟล์ที่โหลดไว้หาย: เปิดรุ่นเดิม แล้วโหลดใหม่', async () => {
    localStorage.setItem(KEY, JSON.stringify({ pending: { id: 'b200', version: 200 } }))
    setFails = true
    feed = latest(200)
    open(100)
    await tick(10)
    expect(appStarted()).toBe(true)
    expect(did('download')).toHaveLength(1)
  })

  it('ไม่รับ feed ที่ผิดรูปหรือชี้ไปที่อื่น และไม่รับรุ่นที่ต้องใช้ตัวแอปใหม่กว่า', async () => {
    open(100)
    await tick()
    for (const bad of [{ file: '../x.zip' }, { file: 'https://evil.test/x.zip' }, { checksum: '' }, { version: '200' }]) {
      feed = latest(200, bad)
      await expect(win.__tmsAppUpdate?.check()).rejects.toThrow()
    }
    feed = latest(200, { minNative: '1.2' })
    expect(await win.__tmsAppUpdate?.check()).toBe('native')
    expect(did('download')).toHaveLength(0)
  })

  it('เช็คซ้ำทุก 15 นาที และทุกครั้งที่กลับเข้าแอป', async () => {
    open(100)
    await tick()
    render()
    expect(fetch).toHaveBeenCalledTimes(1)
    await tick(15 * 60_000 + 2000)
    expect(fetch).toHaveBeenCalledTimes(2)
    document.dispatchEvent(new Event('visibilitychange'))
    await tick()
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('ใช้ได้ครบ 2 นาทีแล้วล้างตัวนับ แต่ค้างก่อนนั้นยังนับอยู่', async () => {
    open(100)
    await tick()
    render()
    await tick(9000)
    expect(mem()).toMatchObject({ fails: 1, good: 100 })
    await tick(120_000)
    expect(mem().fails).toBe(0)
  })

  it('พับแอปได้ตามปกติ: ล้างตัวนับ', async () => {
    open(100)
    await tick()
    render()
    await tick(5000)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(mem().fails).toBe(0)
  })

  it.each([['รุ่นเสียได้เริ่มทำงาน', true], ['รุ่นเสียไม่ทันได้ทำงาน', false]])('เพิ่งถูกถอยรุ่น (%s): ยืนยันรุ่นเดิมทันที ไม่เด้งกลับไปรุ่นเสีย และรับรุ่นที่ใหม่กว่าได้', async (_name, ran) => {
    localStorage.setItem(KEY, JSON.stringify({ pending: { id: 'b300', version: 300 }, tries: { 300: 1 }, fails: 1, failsOf: 200, good: 200 }))
    feed = latest(300)
    if (ran) {
      open(300)
      vi.clearAllTimers()
      calls = []
      document.head.innerHTML = ''
    }
    open(200)
    expect(did('notifyAppReady')).toHaveLength(1)
    await tick()
    expect(appStarted()).toBe(true)
    render()
    await tick(5000)
    expect(did('set')).toHaveLength(0)
    expect(did('download')).toHaveLength(0)
    feed = latest(400)
    expect(await win.__tmsAppUpdate?.check()).toBe('ready')
  })

  it('รุ่นที่ถูกถอย ลองซ้ำได้อีกครั้งหลังพัก 1 ชั่วโมง', async () => {
    localStorage.setItem(KEY, JSON.stringify({ pending: { id: 'b300', version: 300 }, tries: { 300: 1 }, good: 200 }))
    feed = latest(300)
    open(200)
    await tick()
    render()
    expect(await win.__tmsAppUpdate?.check()).toBe('bad')
    await tick(61 * 60_000)
    expect(did('download')).toHaveLength(1)
  })
})

describe('injectAppShell', () => {
  const html = '<head><meta charset="UTF-8" /><script>theme()</script><script type="module" crossorigin src="/assets/index-a.js"></script></head>'
  it('พักสคริปต์หลักไว้ และฝังตัวอัปเดตก่อนทุกอย่าง', () => {
    const out = injectAppShell(html, '123', FEED, 'var BUILD = __BUILD__; var F = "__FEED__"')
    expect(out).toContain('<script type="tms-app" data-src="/assets/index-a.js"></script>')
    expect(out).not.toContain('type="module"')
    expect(out.indexOf('var BUILD = 123')).toBeLessThan(out.indexOf('theme()'))
    expect(out).toContain(FEED)
  })
  it('เลขรุ่นหรือหน้าเว็บผิดรูปต้องล้ม ไม่ปล่อยแอปที่อัปเดตไม่ได้ออกไป', () => {
    expect(() => injectAppShell(html, 'abc', FEED, '')).toThrow()
    expect(() => injectAppShell('<head></head>', '1', FEED, '')).toThrow()
  })
})
