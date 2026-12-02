/* ---------- รายการงานที่ยิงได้ (ใช้ร่วมกันระหว่าง tms-gateway กับ tms-auto-pull) ----------
   ย้ายมาจาก tms-gateway/index.ts โดยไม่เปลี่ยนพฤติกรรม — base URL ส่งเป็นพารามิเตอร์แทนค่าคงที่ระดับโมดูล
   ที่เหลือจากบรรทัดนี้คือของเดิม ----------
   client ส่งชื่อ op กับพารามิเตอร์เท่าที่จำเป็น ตัวสร้าง path กับ body อยู่ที่นี่
   จำนวนต่อหน้าอยู่ที่นี่ด้วย — เดิม client ส่ง pageSize มาเอง ใส่เลขเท่าไหร่ก็ได้ */
export interface Op { path: string; method: 'GET' | 'POST'; body?: unknown }

const pageNo = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 1 && n <= 200 ? Math.floor(n) : 1
}

/* กัน path traversal: รหัสคลังกับ GUID มาจาก TMS ก็จริง แต่เดินผ่าน client มาแล้ว
   จึงต้องถือว่าเป็นของที่คนยิงกำหนดได้ '../' อันเดียวพาไปได้ทั้ง API */
const seg = (v: unknown): string => {
  const s = String(v ?? '')
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(s)) throw new Error('bad segment')
  return encodeURIComponent(s)
}

/** วันที่ล้วน — ค่าที่ไม่ใช่รูปแบบ YYYY-MM-DD ถูกปฏิเสธ ไม่ใช่ตัดให้พอผ่าน
 *  ค่าที่เพี้ยนแล้วยังยิงต่อ = ได้ลิสต์ว่างกลับมาโดยไม่มีใครรู้ว่าเพราะวันที่ผิด */
const dateOnly = (v: unknown): string => {
  const s = String(v ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('bad date')
  return s
}

export const OPS: Record<string, (p: Record<string, unknown>) => Op> = {
  /** คลังทั้งหมดที่บัญชีนี้เห็น
   *  ชื่อพารามิเตอร์ต้องเป็น pageNumber/pageSize — เคยส่ง page/keyword ตามที่เดาเอง
   *  แล้วได้ผลว่างแบบไม่มี error ชื่อที่ถูกมาจาก extractor ที่ยิงกับของจริงมาก่อน */
  warehouses: () => ({
    path: '/v1/warehouses/search',
    method: 'POST',
    body: { pageNumber: 1, pageSize: 200 },
  }),

  /** คลังที่ผูกกับตัวบุคคล — หลายบัญชีเป็นค่าว่างทั้งที่เปิดดูได้จริงในหน้า TMS */
  myWarehouses: () => ({ path: '/personal/warehouses', method: 'GET' }),

  /** ใบสั่งของคลังหนึ่ง ทีละหน้า */
  pickingLists: p => ({
    path: `/v1/pickinglistheaders/${seg(p.warehouse)}/search`,
    method: 'POST',
    body: {
      orderBy: ['planDeliveryDate Descending'],
      pageNumber: pageNo(p.page),
      pageSize: 500,
      keyword: null,
    },
  }),

  /** ค้นใบเดียวด้วยเลขใบ — ใช้ตอนต้องการรายการสินค้าของใบที่ไม่อยู่ในช่วงที่ไล่มา
   *
   *  ต่างจาก pickingLists ตรงที่ส่ง keyword ไปด้วย TMS รับเลขที่มีหาง -C-04 ได้ตรง ๆ
   *  (ทดสอบกับของจริงมาแล้วสมัยใช้ actualshipment เป็นแหล่งหลัก)
   *
   *  keyword ยาวจำกัดไว้ 64 ตัว และตัดอักขระที่ไม่ใช่เลขใบทิ้ง — ช่องค้นหาที่ส่ง
   *  อะไรก็ได้เข้าไปในระบบบริษัทคือของที่ไม่ควรเปิดให้ client กำหนดอิสระ
   *  pageSize เล็กเพราะคำตอบที่ต้องการคือใบเดียว ไม่ใช่รายการ */
  pickingListByNo: p => ({
    path: `/v1/pickinglistheaders/${seg(p.warehouse)}/search`,
    method: 'POST',
    body: {
      orderBy: ['planDeliveryDate Descending'],
      pageNumber: 1,
      pageSize: 20,
      keyword: seg(p.no),
    },
  }),

  /** ใบเดียวเต็มใบพร้อมรายการสินค้า — เส้นที่หน้า "Picking List Detail" ของ TMS ใช้
   *  (จับมาจากหน้าจริง 31 ส.ค. 2569: GET /v1/pickinglistheaders/{คลัง}/{guid})
   *
   *  ต้องมีเพราะเส้น search บางใบส่ง header มาโดยไม่มี details ติดมาด้วย
   *  รายการสินค้าของใบพวกนั้นอยู่ที่เส้นนี้เท่านั้น */
  pickingListById: p => ({
    path: `/v1/pickinglistheaders/${seg(p.warehouse)}/${seg(p.id)}`,
    method: 'GET',
  }),

  /** เที่ยวของคลังหนึ่ง — อ้างคลังด้วย GUID ไม่ใช่รหัส ต่างจาก pickingLists ข้างบน */
  trips: p => ({
    path: `/v1/tripheaders/${seg(p.guid)}/search`,
    method: 'POST',
    body: {
      orderBy: ['orderDate Descending'],
      pageNumber: pageNo(p.page),
      pageSize: 200,
      keyword: null,
    },
  }),

  /** ใบของเที่ยวหนึ่งพร้อมรายการสินค้า — เส้น search ส่ง pickingLists มาแบบไม่มี
   *  details จำนวนต่อรุ่นจึงหายทั้งระบบ ต้องถามเส้นนี้ทีละเที่ยวถึงจะได้มา */
  tripPickingList: p => ({
    path: '/v1/tripheaders/pickingList',
    method: 'POST',
    body: { Id: seg(p.id) },
  }),

  /** รายงาน Actual Shipment ของช่วงวัน — เคยใช้เป็นแหล่งข้อมูลหลักแล้วเลิกไป
   *  (ดู tmsPull.ts) แต่ในฐานะ **รายงาน** มันยังเป็นเส้นเดียวที่ TMS ให้ยอดส่งจริง
   *  ต่อบรรทัดมาเป็นก้อนเดียว
   *
   *  อ้างคลังด้วย GUID ไม่ใช่รหัส ส่งรหัสไปได้ลิสต์ว่างแบบไม่มี error
   *  วันส่งเป็น UTC เที่ยงคืนเสมอ ส่ง local time แล้วคนที่ +07 จะได้ข้อมูลเหลื่อมวัน */
  actualShipment: p => ({
    path: '/v1/reports/actualshipment',
    method: 'POST',
    body: {
      planDeliveryDate: [`${dateOnly(p.from)}T00:00:00.000Z`, `${dateOnly(p.to)}T00:00:00.000Z`],
      warehouseId: seg(p.warehouseId),
    },
  }),

  /** รายงาน Plan Simulate — แผนที่ระบบ TMS จำลองไว้ ก่อนที่เที่ยวจริงจะถูกยืนยัน
   *  เส้นทางและ body จับมาจากหน้า TMS จริง (Report > Plan Simulate > Search)
   *  รูปแบบเดียวกับ actualshipment เป๊ะ ทั้งช่วงวันและการอ้างคลังด้วย GUID */
  planSimulate: p => ({
    path: '/v1/reports/plansimulate',
    method: 'POST',
    body: {
      planDeliveryDate: [`${dateOnly(p.from)}T00:00:00.000Z`, `${dateOnly(p.to)}T00:00:00.000Z`],
      warehouseId: seg(p.warehouseId),
    },
  }),
}



/* ---------- งานแบบวนหลายรอบ ----------
 *
 * ทำไมต้องอยู่ฝั่งนี้: หน้าเว็บเคยวนเองแล้วยิงผ่าน /call ทีละหน้า วัดจาก log จริงได้
 * 8 คำขอเรียงต่อกัน ใบละ 600–1300ms รวมหกวินาที เพราะทุกใบเดินทาง
 * เบราว์เซอร์ → โซล → TMS ที่ไทย → กลับ
 *
 * ย้ายลูปมาไว้ตรงนี้ ขาที่ยาวที่สุด (โซล ↔ ไทย) ยังอยู่ แต่วิ่งอยู่ในฝั่งเซิร์ฟเวอร์
 * และเบราว์เซอร์เหลือคำขอเดียว
 *
 * **กฎกรองยังอยู่ฝั่งหน้าเว็บทั้งหมด** ที่นี่ทำแค่ "วนจนกว่าจะพอ" — เกณฑ์ว่าใบไหน
 * เข้าเงื่อนไข คลังไหนเป็นของกองรถเรา ยังตัดสินที่เดิมที่เดียว ไม่ให้กฎธุรกิจ
 * แตกเป็นสองชุดที่ต้องแก้พร้อมกัน
 */

/** เพดานที่ยอมให้ขอได้ต่อหนึ่งคำขอ — กันไม่ให้ใครสั่งให้เรายิงหา TMS รัวไม่จำกัด */
export const SCAN_MAX_PAGES = 60
export const SCAN_MAX_IDS = 60
/** ไล่ค้นข้ามคลังได้ไม่เกินเท่านี้ต่อหนึ่งเลขใบ — กันไม่ให้รายชื่อคลังยาว ๆ
    กลายเป็นตัวคูณจำนวนคำขอที่ยิงไปหา TMS */
export const SCAN_MAX_WAREHOUSES = 4
/** ยิงพร้อมกันได้เท่านี้ตอนถามรายละเอียดทีละเที่ยว — มากกว่านี้คือกดดัน TMS
    โดยไม่ได้อะไรเพิ่ม เพราะคอขวดคือฝั่งเขา ไม่ใช่ฝั่งเรา */
export const SCAN_CONCURRENCY = 4

/** วันของค่าอะไรก็ตามที่ TMS ส่งมา — ตรงกับ day() ใน web/src/api/tmsPull.ts */
export const dayOf = (v: unknown): string => String(v ?? '').slice(0, 10)

export interface ScanResult {
  items: unknown[]
  pages: number
  /** อ่านครบทั้งช่วงที่ขอแล้ว (ไม่ได้หยุดเพราะชนเพดานหน้า) */
  complete: boolean
}

/** วนอ่านทีละหน้าจนเจอของที่เก่ากว่าช่วงที่ขอ หรือหน้าไม่เต็ม
 *  เรียงจากใหม่ไปเก่าเสมอ — หน้าที่เก่ากว่าวันเริ่มต้นแล้ว ที่เหลือก็เก่ากว่าทั้งหมด */
export async function scanPages(
  base: string,
  token: string,
  build: (page: number) => Op,
  opts: { from: string; dateField: string; pageSize: number; maxPages: number; timeoutMs?: number },
): Promise<ScanResult> {
  const items: unknown[] = []
  let complete = false
  let page = 1

  for (; page <= opts.maxPages; page++) {
    const spec = build(page)
    const r = await fetch(base + spec.path, {
      method: spec.method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: spec.method === 'GET' ? undefined : JSON.stringify(spec.body ?? {}),
      /* timeout เป็นทางเลือก — gateway ไม่ส่ง จึงไม่เปลี่ยนพฤติกรรมเดิม; tms-auto-pull ส่งเพื่อกันค้างจนถูกฆ่า */
      signal: opts.timeoutMs ? AbortSignal.timeout(opts.timeoutMs) : undefined,
    })
    /* หน้าไหนพัง หยุดตรงนั้นแล้วคืนของที่ได้มาแล้ว พร้อมบอกว่ายังไม่ครบ
       ดีกว่าโยนทิ้งทั้งรอบเพราะหน้าที่เจ็ดตอบไม่ดี */
    if (!r.ok) return { items, pages: page - 1, complete: false }

    const body = await r.json().catch(() => null)
    const batch: unknown[] = Array.isArray(body) ? body
      : Array.isArray(body?.data) ? body.data
      : Array.isArray(body?.items) ? body.items
      : []

    items.push(...batch)

    let oldest = '9999-99-99'
    for (const row of batch) {
      const d = dayOf((row as Record<string, unknown>)?.[opts.dateField])
      if (d && d < oldest) oldest = d
    }

    if (oldest !== '9999-99-99' && oldest < opts.from) { complete = true; break }
    if (batch.length < opts.pageSize) { complete = true; break }
  }

  return { items, pages: Math.min(page, opts.maxPages), complete }
}

/** ใบพร้อมรายการสินค้าของหลายเที่ยวพร้อมกัน — ยิงทีละ SCAN_CONCURRENCY
 *  เที่ยวเดียวที่ถามไม่ผ่านต้องไม่ทำให้ทั้งรอบล้ม — คืน items ว่างของเที่ยวนั้นแทน */
export async function fetchTripPickingLists(
  base: string,
  token: string,
  rawIds: unknown,
  /* ตัวเลข = timeout ต่อคำขอ; ฟังก์ชัน = เรียกก่อนทุกรอบ (ให้ผู้เรียกโยนเมื่อพ้นเส้นตายของทั้งรอบ) แล้วใช้ค่าที่คืนเป็น timeout */
  timeout?: number | (() => number),
): Promise<{ lists: Array<{ id: string; items: unknown[] }> }> {
  const ids = Array.isArray(rawIds) ? rawIds.slice(0, SCAN_MAX_IDS).map(String) : []
  const out: Array<{ id: string; items: unknown[] }> = []

  for (let i = 0; i < ids.length; i += SCAN_CONCURRENCY) {
    const chunk = ids.slice(i, i + SCAN_CONCURRENCY)
    const timeoutMs = typeof timeout === 'function' ? timeout() : timeout
    const done = await Promise.all(chunk.map(async (id) => {
      try {
        const spec = OPS.tripPickingList({ id })
        const r = await fetch(base + spec.path, {
          method: spec.method,
          headers: {
            authorization: `Bearer ${token}`,
            accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(spec.body ?? {}),
          signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
        })
        if (!r.ok) return { id, items: [] as unknown[] }
        const body = await r.json().catch(() => null)
        const items: unknown[] = Array.isArray(body) ? body
          : Array.isArray(body?.data) ? body.data
          : Array.isArray(body?.items) ? body.items
          : []
        return { id, items }
      } catch {
        return { id, items: [] as unknown[] }
      }
    }))
    out.push(...done)
  }

  return { lists: out }
}
