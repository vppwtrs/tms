/**
 * ตัวแปลงข้อมูล TMS (ฟังก์ชันล้วน ไม่มี I/O) — ใช้โดย Edge Function tms-auto-pull
 *
 * **สำเนาของ web/src/api/tmsPull.ts** (Warehouse, PlRow, PlHeader, plRowsOf, toTripHeader,
 * ourCarrier, toWarehouse ...) เพราะ Deno กับ Vite ใช้ import ร่วมข้ามโฟลเดอร์ไม่ได้อย่างปลอดภัย
 * ตัวกันไม่ให้สองชุดเพี้ยนกันคือเทส web/src/api/tmsAutoPullCore.test.ts ที่เทียบผลลัพธ์ตัวต่อตัว
 * แก้กติกาที่ใดที่หนึ่งแล้วเทสนั้นต้องแดง ห้ามแก้ที่เดียวแล้วปล่อยผ่าน
 */

export interface Warehouse {
  code: string
  id: string
  description: string | null
}
/** 1 แถว = 1 item ของ 1 ใบ — ใบที่ไม่มี item ก็ยังได้แถวหนึ่งแถว ไม่ใช่หายไป */
export interface PlRow {
  pickingListNo: string
  planDeliveryDate: string
  tripDate: string
  tripNo: string
  plStatus: string
  tripStatus: string
  plType: string
  area: string
  dealerCode: string
  dealerName: string
  branch: string
  province: string
  customerAddress: string
  shipToName: string
  shipToAddress: string
  shipToProvince: string
  shipToPostCode: string
  unit: number | null
  totalQty: number | null
  pickupDate: string
  deliveryDate: string
  itemNo: string
  itemName: string
  itemQty: number | null
  itemSplitQty: number | null
  qtySource: 'qty' | 'split' | ''
}

const s = (v: unknown): string => (v == null ? '' : String(v))
const n = (v: unknown): number | null => (v === '' || v == null ? null : Number(v))
const day = (v: unknown): string => s(v).slice(0, 10)



/** รหัสคลังใน TMS บางหน้าถูกส่งมารวมกับชื่อเต็ม เช่น
 * `KM23-CW-01 - Vespiario (Thailand) Co., Ltd.` จึงต้องตัดให้เหลือรหัส
 * ก่อนนำไปเทียบกับคลังที่ระบบรับผิดชอบ */
function warehouseCode(value: unknown): string {
  const text = s(value).trim()
  const matched = text.match(/\bKM\d{2}-[A-Z]{2}-\d{2}\b/i)
  return (matched?.[0] ?? text).toUpperCase()
}

export function toWarehouse(item: unknown): Warehouse {
  /* **แต่ละรายการเป็นสตริงเปล่า ๆ ก็ได้** — บาง build ของ TMS ส่ง ["KM23-CW-01", ...]
     ไม่ใช่ object ตอนย้ายจาก extractor เข้าแอปเผลอตัดเคสนี้ทิ้ง ผลคือช่องเลือกคลัง
     ว่างเปล่าโดยไม่มี error ขึ้นเลย เพราะ map ได้ code เป็น '' แล้วโดน filter ออกหมด */
  if (typeof item === 'string') return { code: warehouseCode(item), id: '', description: null }
  const w = (item ?? {}) as Record<string, unknown>
  return {
    /* TMS มีหลาย build ที่ใช้ warehouseCode/warehouseName แทน code/name
       ถ้าไม่รองรับจะได้ response จริงแต่แปลงเป็นรหัสว่าง แล้ว filter เหลือ 0 คลัง */
    code: warehouseCode(w.warehouseCode ?? w.warehouseNo ?? w.name ?? w.warehouse ?? w.warehouseName ?? w.code),
    id: s(w.warehouseGuid ?? w.guid ?? w.id ?? w.warehouseId ?? w.warehouseID),
    description: (w.description as string | null) ?? null,
  }
}

export function unwrap(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw
  const o = (raw ?? {}) as { data?: unknown[] | { items?: unknown[]; data?: unknown[] }; items?: unknown[] }
  if (Array.isArray(o.items)) return o.items
  if (Array.isArray(o.data)) return o.data
  if (o.data && typeof o.data === 'object') {
    const nested = o.data as { items?: unknown[]; data?: unknown[] }
    return Array.isArray(nested.items) ? nested.items : Array.isArray(nested.data) ? nested.data : []
  }
  return []
}

/** คลังที่ระบบรับผิดชอบ — ค่าเดียวกับ ALLOWED_WAREHOUSES ในเว็บ (เทสเทียบให้) */
export const ALLOWED_WAREHOUSES = ['KM23-CW-01', 'KM23-CW-02']

export const allowedWarehouses = (list: Warehouse[]): Warehouse[] =>
  ALLOWED_WAREHOUSES.length ? list.filter((w) => ALLOWED_WAREHOUSES.includes(w.code)) : list

export interface PlDetail {
  itemNo?: string
  description?: string
  qty?: number
  splitQty?: number
  /* TMS ตั้งชื่อช่องจำนวนไม่เหมือนกันตามชนิดใบ — ใบโอนย้าย (TF) ไม่ได้ส่ง qty มา
     อ่านชื่อที่เจอจริงทั้งหมด ดีกว่าปล่อยให้จำนวนเป็น 0 ทั้งใบโดยไม่มีใครรู้ว่าทำไม */
  quantity?: number
  totalQty?: number
  unit?: number
  qtySplit?: number
  splitQuantity?: number
}

export interface PlHeader {
  pickingListNo?: string
  status?: string
  tripStatus?: string
  pickingListTypeName?: string
  planDeliveryDate?: string
  orderDate?: string
  pickupDate?: string
  deliveryDate?: string
  area?: string
  customerCode?: string
  customerName?: string
  customerAddress?: string
  customerProvince?: string
  shipToName?: string
  shipToAddress?: string
  shipToProvince?: string
  shipToPostCode?: string
  totalQty?: number
  /* ชื่อสำรองของยอดรวมในใบ ด้วยเหตุผลเดียวกับใน PlDetail */
  totalUnit?: number
  quantity?: number
  unit?: number
  tripNo?: string
  details?: PlDetail[]
}

/** หาช่องจำนวนที่ TMS อาจเรียกด้วยชื่ออื่น (ดู web/src/api/tmsPull.ts) */
export const unknownQtyKeys = new Set<string>()

function scanQty(d: PlDetail): number | null {
  const rec = d as unknown as Record<string, unknown>
  for (const [k, v] of Object.entries(rec)) {
    if (/split/i.test(k)) continue
    if (!/(qty|quantity|pcs|piece|amount)/i.test(k)) continue
    const num = Number(v)
    if (Number.isFinite(num) && num > 0) return num
  }
  /* ไม่เจอเลย = ใบนี้จะได้จำนวน 0 ต้องมีใครสักคนรู้ว่าเกิดขึ้น */
  for (const k of Object.keys(rec)) unknownQtyKeys.add(k)
  return null
}

/** แปลง PL header เป็นแถวละ item — ใช้ทั้งเส้น PL และใบที่ติดมากับเที่ยว
 *  ใบที่ไม่มี item ยังได้แถวหนึ่งแถว ไม่ใช่หายไปเงียบ ๆ
 *
 *  export ให้หน้ารายงานใช้ด้วย (api/tmsReports.ts) — กติกาอ่านจำนวนต่อรุ่นในนี้
 *  ผ่านการวัดกับใบจริงมาแล้ว 64 ใบ (ดูคอมเมนต์ข้างล่าง) เขียนตัวแปลงชุดที่สอง
 *  ที่อื่นแปลว่ามีสองที่ให้ผิดไม่ตรงกันได้ */
export function plRowsOf(headers: PlHeader[]): PlRow[] {
  const rows: PlRow[] = []
  for (const h of headers) {
    const common = {
      pickingListNo: s(h.pickingListNo),
      planDeliveryDate: day(h.planDeliveryDate),
      /* orderDate = วันของเที่ยวที่ TMS จับใบนี้เข้าไป ว่างได้ถ้ายังไม่จัดเที่ยว
         คนละตัวกับ planDeliveryDate ห้ามยุบรวม (ดู 0012) */
      tripDate: day(h.orderDate),
      tripNo: s(h.tripNo),
      plStatus: s(h.status),
      tripStatus: s(h.tripStatus),
      plType: s(h.pickingListTypeName),
      area: s(h.area),
      dealerCode: s(h.customerCode),
      dealerName: s(h.customerName),
      branch: s(h.shipToName),
      province: s(h.customerProvince),
      customerAddress: s(h.customerAddress).trim(),
      shipToName: s(h.shipToName),
      shipToAddress: s(h.shipToAddress).trim(),
      shipToProvince: s(h.shipToProvince),
      shipToPostCode: s(h.shipToPostCode),
      unit: n(h.totalQty ?? h.totalUnit ?? h.quantity ?? h.unit),
      totalQty: n(h.totalQty ?? h.totalUnit ?? h.quantity ?? h.unit),
      pickupDate: day(h.pickupDate),
      deliveryDate: day(h.deliveryDate),
      /* ไม่มีทะเบียนกับคนขับใน PL — ใบที่ยังไม่ได้จัดเที่ยวยังไม่มีใครรับ
         ตั้งใจปล่อยว่าง ไม่ใช่ข้อมูลหาย */
    }
    const det = h.details ?? []
    if (!det.length) {
      rows.push({ ...common, itemNo: '', itemName: '', itemQty: null, itemSplitQty: null, qtySource: '' })
      continue
    }

    /* วัดของจริง 64 ใบแล้ว totalQty เท่ากับผลรวม qty ทุกใบ splitQty ยังไม่เคยจำเป็น
       แต่ยังบันทึกผลเทียบไว้เป็นตัวเฝ้าระวัง — วันไหน qtySource เริ่มว่างบ่อย ๆ
       แปลว่า TMS เปลี่ยนความหมายของ totalQty */
    /* 0 ไม่ใช่ "จำนวนศูนย์" แต่คือ "ใบนี้ไม่ได้ใช้ช่องนี้" — ใบที่ไม่ได้แตกกล่อง
       TMS ส่ง splitQty = 0 มาพร้อม qty ที่ถูกต้อง ถ้านับ 0 เป็นค่าที่ใช้ได้
       ฝั่งฐานที่หยิบ splitQty ก่อนจะได้จำนวนเป็น 0 ทั้งใบ ซึ่งคือบั๊ก "×0" ที่เห็นบนหน้าจอ */
    const nz = (v: number | null): number | null => (v === 0 ? null : v)
    const detQty = (d: PlDetail): number | null =>
      nz(n(d.qty ?? d.quantity ?? d.totalQty ?? d.unit)) ?? scanQty(d)
    const detSplit = (d: PlDetail): number | null =>
      nz(n(d.splitQty ?? d.qtySplit ?? d.splitQuantity))

    const sumQty = det.reduce((t, d) => t + (detQty(d) ?? 0), 0)
    const sumSplit = det.reduce((t, d) => t + (detSplit(d) ?? 0), 0)
    const u = Number(h.totalQty ?? h.totalUnit ?? h.quantity ?? h.unit) || 0
    const qtySource: PlRow['qtySource'] = sumQty === u ? 'qty' : sumSplit === u ? 'split' : ''

    for (const d of det) {
      rows.push({
        ...common,
        itemNo: s(d.itemNo),
        itemName: s(d.description),
        itemQty: detQty(d),
        itemSplitQty: detSplit(d),
        qtySource,
      })
    }
  }
  return rows
}

export const OUR_CARRIERS = ['Fleet Owner', 'Fleet Owner (Scooter)']

export const ourCarrier = (value: string): string | null => {
  const normalized = value.trim().toLowerCase()
  return OUR_CARRIERS.find((name) => name.toLowerCase() === normalized) ?? null
}

/**
 * Trip API ของ TMS แต่ละรุ่นวาง Carrier ไม่เหมือนกัน บางรุ่นเป็น
 * `carrierName`, บางรุ่นซ่อนไว้ใน object ที่มากับ header จึงอ่านชื่อที่รู้จัก
 * จากทั้ง payload โดยไม่เดาชื่อ field อีกต่อไป
 *
 * จำกัดความลึกและจำนวน node เพื่อให้ payload ที่ผิดปกติไม่ทำให้หน้าเว็บค้าง
 */
function findOurCarrier(value: unknown, depth = 0, seen = new Set<unknown>()): string | null {
  if (typeof value === 'string') return ourCarrier(value)
  if (!value || typeof value !== 'object' || depth >= 5 || seen.has(value)) return null
  seen.add(value)

  const values = Array.isArray(value)
    ? value
    : Object.values(value as Record<string, unknown>)
  for (const child of values) {
    const found = findOurCarrier(child, depth + 1, seen)
    if (found) return found
  }
  return null
}

export const TRIP_STATUS: Record<number, string> = {
  2: 'Confirm',
  3: 'Handling',
  4: 'OnDelivery',
  5: 'Completed',
  6: 'Cancelled',
}

export interface TripHeader {
  id?: string
  tripNo?: string
  warehouseId?: string
  warehouse?: string
  orderDate?: string
  licensePlate?: string
  driver?: string
  carrierId?: string
  carrierName?: string
  vehicleTypeName?: string
  area?: string
  cost?: number
  actualCost?: number
  statusId?: number
  status?: string
  reason?: string | null
  onDeliveryDate?: string | null
  totalPL?: number
  totalUnit?: number
  pickingLists?: PlHeader[]
}

/* ชื่อคอลัมน์ที่เห็นบนหน้า Trip ไม่ได้ตรงกับ JSON ทุก build ของ TMS
   normalize ตรงนี้ให้เหลือรูปเดียวก่อนกรอง/ส่งฐานข้อมูล จะได้ไม่เกิดกรณี
   หน้า Trip มีข้อมูลแต่ client อ่าน orderDate/carrierName เป็นค่าว่างทั้งหมด */
export function toTripHeader(item: unknown): TripHeader {
  const t = (item ?? {}) as Record<string, unknown>
  const carrier = (t.carrier ?? {}) as Record<string, unknown>
  const driver = (t.driver ?? {}) as Record<string, unknown>
  const vehicle = (t.vehicleType ?? t.vehicle ?? {}) as Record<string, unknown>
  return {
    id: s(t.id ?? t.tripId ?? t.tripID),
    tripNo: s(t.tripNo ?? t.tripNumber ?? t.trip_no),
    warehouseId: s(t.warehouseId ?? t.warehouseGuid ?? t.warehouseID),
    warehouse: s(t.warehouse ?? t.warehouseCode ?? t.warehouseName),
    orderDate: s(t.orderDate ?? t.tripDate ?? t.trip_date),
    licensePlate: s(t.licensePlate ?? t.license_plate ?? t.plateNo),
    driver: s(t.driverName ?? t.driver_name ?? driver.name ?? driver.fullName ?? t.driver),
    carrierId: s(t.carrierId ?? carrier.id),
    carrierName: s(t.carrierName ?? t.carrier_name ?? carrier.name ?? carrier.carrierName ?? t.carrier) || findOurCarrier(t) || '',
    vehicleTypeName: s(t.vehicleTypeName ?? t.vehicle_type ?? vehicle.name ?? vehicle.type ?? t.vehicleType),
    area: s(t.area ?? t.areaName),
    cost: Number(t.cost ?? 0),
    actualCost: Number(t.actualCost ?? t.actual_cost ?? 0),
    statusId: Number(t.statusId ?? t.status_id ?? 0),
    status: s(t.status ?? t.statusName ?? t.tripStatus),
    reason: (t.reason as string | null) ?? null,
    onDeliveryDate: (t.onDeliveryDate ?? t.on_delivery_date ?? null) as string | null,
    totalPL: Number(t.totalPL ?? t.totalPl ?? t.totalPickingLists ?? 0),
    totalUnit: Number(t.totalUnit ?? t.totalUnits ?? 0),
    pickingLists: (t.pickingLists ?? t.pickingList ?? []) as PlHeader[],
  }
}

/* ---------- ตัวช่วยของรอบดึงอัตโนมัติ (ไม่มีใน web) ---------- */

/** ก้อนที่ส่งเข้า push_tms_shipments — ตรงกับ pushShipments() ใน web/src/api/tmsPull.ts */
export const PUSH_CHUNK = 400
/** ก้อนที่ส่งเข้า push_tms_trips_and_sync — ตรงกับ pushTrips() */
export const TRIP_CHUNK = 50

export function shipmentPayload(rows: PlRow[]): Record<string, string>[] {
  const num = (v: number | null): string => (v == null ? '' : String(v))
  return rows
    .filter((r) => r.pickingListNo && r.planDeliveryDate)
    .map((r) => ({
      pickingListNo: r.pickingListNo,
      itemNo: r.itemNo,
      itemName: r.itemName,
      itemQty: num(r.itemQty),
      itemSplitQty: num(r.itemSplitQty),
      qtySource: r.qtySource,
      tripNo: r.tripNo,
      tripDate: r.tripDate,
      planDeliveryDate: r.planDeliveryDate,
      plStatus: r.plStatus,
      tripStatus: r.tripStatus,
      plType: r.plType,
      area: r.area,
      dealerCode: r.dealerCode,
      dealerName: r.dealerName,
      branch: r.branch,
      province: r.province,
      customerAddress: r.customerAddress,
      shipToName: r.shipToName,
      shipToAddress: r.shipToAddress,
      shipToProvince: r.shipToProvince,
      shipToPostCode: r.shipToPostCode,
      unit: num(r.unit),
      totalQty: num(r.totalQty),
      pickupDate: r.pickupDate,
      deliveryDate: r.deliveryDate,
    }))
}

/** ตัด details[] ของใบออก เหลือแค่เลขใบ — ตรงกับ pushTrips() */
export function tripPayload(trips: TripHeader[]): Record<string, unknown>[] {
  return trips.map((t) => ({
    ...t,
    warehouse: t.warehouse ?? '',
    pickingLists: (t.pickingLists ?? []).map((p) => ({ pickingListNo: p.pickingListNo })),
  }))
}

export function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** วันนี้ตามเวลาไทย (UTC+7) — รอบเว็บใช้วันของเครื่องคนเปิดหน้า ซึ่งคือไทย
 *  ฟังก์ชันรันบนเซิร์ฟเวอร์ UTC จึงต้องบวกเองไม่งั้นช่วง 00:00–07:00 ไทยจะได้เมื่อวาน */
export function bangkokToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10)
}

/** วันหมดอายุของ JWT (ms) จาก payload โดยไม่ตรวจลายเซ็น — ใช้แค่ตัดสินว่าจะใช้ token ซ้ำได้ไหม */
export function jwtExpiryMs(token: string): number | null {
  try {
    const part = token.split('.')[1] ?? ''
    const exp = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))).exp
    return typeof exp === 'number' ? exp * 1000 : null
  } catch {
    return null
  }
}

/** ดึง bearer จาก header Authorization — ไม่ใช่ "Bearer x" คืน null */
export function bearerOf(header: string | null): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? '')
  return m?.[1] ?? null
}

/** เทียบสตริงแบบเวลาคงที่ (เทียบผ่าน SHA-256 ก่อน เพื่อให้ความยาวไม่รั่ว) */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder()
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ])
  const x = new Uint8Array(ha)
  const y = new Uint8Array(hb)
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

/** หยุดพักล็อกอินเมื่อรอบก่อนล็อกอินไม่ผ่าน — กันยิงรหัสผิดทุก 5 นาทีจนบัญชีบริษัทโดนล็อก
 *  พักต่อเมื่อ: รอบล่าสุดพลาดด้วย tms_login_failed, ยังไม่ครบ cooldown, และรหัสยังไม่ถูกตั้งใหม่หลังรอบนั้น */
export const LOGIN_COOLDOWN_MS = 30 * 60 * 1000

export function loginBackoffActive(
  last: { started_at: string; error: string | null } | null,
  credSetAt: string | null,
  now: number = Date.now(),
): boolean {
  if (!last || last.error !== 'tms_login_failed') return false
  const failedAt = Date.parse(last.started_at)
  if (!Number.isFinite(failedAt)) return false
  if (credSetAt && Date.parse(credSetAt) > failedAt) return false
  return now - failedAt < LOGIN_COOLDOWN_MS
}
