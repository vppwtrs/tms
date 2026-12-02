import { describe, expect, it } from 'vitest'
import * as web from './tmsPull'
import * as core from '../../../supabase/functions/_shared/tmsPullCore'

/* สำเนาใน supabase/functions/_shared/tmsPullCore.ts ต้องให้ผลเท่ากับตัวในเว็บทุกกรณี —
   ถ้าแก้ที่ใดที่หนึ่งแล้วเทสนี้แดง แปลว่าอีกที่ยังไม่ตาม */

const headers = [
  {
    pickingListNo: 'PL-1', status: 'New', tripStatus: 'Confirm', planDeliveryDate: '2026-12-02T00:00:00',
    orderDate: '2026-12-02', tripNo: 'T-1', customerCode: 'C1', customerName: 'ร้านหนึ่ง', shipToName: 'สาขา',
    shipToAddress: ' 104 หมู่ 7 ', totalQty: 5,
    details: [
      { itemNo: 'A', description: 'สินค้า A', qty: 3, splitQty: 0 },
      { itemNo: 'B', description: 'สินค้า B', quantity: 2 },
    ],
  },
  { pickingListNo: 'PL-2', status: 'New', planDeliveryDate: '2026-12-02', totalUnit: 4, details: [] },
  { pickingListNo: 'PL-3', status: 'Completed', planDeliveryDate: '2026-12-02', totalQty: 2, details: [{ itemNo: 'X', splitQty: 2, qty: 0 }] },
]

const trips = [
  { id: 'g1', tripNo: 'T-1', orderDate: '2026-12-02T00:00:00', carrier: { name: 'Fleet Owner' }, statusId: 2, driver: { name: 'สมชาย' }, pickingLists: [{ pickingListNo: 'PL-1' }] },
  { tripId: 'g2', tripNumber: 'T-2', tripDate: '2026-12-02', carrierName: 'ATM', status_id: 3 },
  { id: 'g3', tripNo: 'T-3', orderDate: '2026-12-02', nested: { deep: 'Fleet Owner (Scooter)' } },
]

describe('tmsPullCore parity with web', () => {
  it('plRowsOf matches', () => {
    expect(core.plRowsOf(headers)).toEqual(web.plRowsOf(headers))
  })
  it('toTripHeader matches', () => {
    for (const t of trips) expect(core.toTripHeader(t)).toEqual(web.toTripHeader(t))
  })
  it('toWarehouse / unwrap match', () => {
    const raws: unknown[] = ['KM23-CW-01', { warehouseCode: 'KM23-CW-02 - Vespiario', guid: 'x' }, { name: 'km12-mq-01', id: 'y' }]
    for (const r of raws) expect(core.toWarehouse(r)).toEqual(web.toWarehouse(r))
    for (const r of [[1], { data: [1] }, { data: { items: [2] } }, { items: [3] }, null]) {
      expect(core.unwrap(r)).toEqual(web.unwrap(r))
    }
  })
  it('allowed warehouses and carriers match', () => {
    expect(core.ALLOWED_WAREHOUSES).toEqual(web.ALLOWED_WAREHOUSES)
    expect(core.OUR_CARRIERS).toEqual(web.OUR_CARRIERS)
    expect(core.TRIP_STATUS).toEqual(web.TRIP_STATUS)
  })
})

describe('payload builders', () => {
  it('shipmentPayload stringifies numbers and drops rows without PL no/date', () => {
    const rows = core.plRowsOf(headers)
    const p = core.shipmentPayload(rows)
    expect(p.length).toBe(rows.length)
    expect(p[0]?.itemQty).toBe('3')
    expect(typeof p[0]?.unit).toBe('string')
    expect(core.shipmentPayload([{ ...rows[0]!, planDeliveryDate: '' }])).toEqual([])
  })
  it('tripPayload keeps only pickingListNo of lists', () => {
    const t = core.toTripHeader({ id: 'g', tripNo: 'T', pickingLists: [{ pickingListNo: 'PL-1', details: [{ itemNo: 'A' }] }] })
    const [out] = core.tripPayload([t])
    expect(out?.pickingLists).toEqual([{ pickingListNo: 'PL-1' }])
  })
  it('chunks splits evenly', () => {
    expect(core.chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(core.chunks([], 3)).toEqual([])
  })
})

describe('helpers', () => {
  it('bangkokToday rolls over at 17:00 UTC', () => {
    expect(core.bangkokToday(new Date('2026-12-02T16:59:00Z'))).toBe('2026-12-02')
    expect(core.bangkokToday(new Date('2026-12-02T17:00:00Z'))).toBe('2026-12-03')
  })
  it('jwtExpiryMs reads exp, null on garbage', () => {
    const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    expect(core.jwtExpiryMs(`h.${b64({ exp: 100 })}.s`)).toBe(100000)
    expect(core.jwtExpiryMs('nope')).toBeNull()
    expect(core.jwtExpiryMs(`h.${b64({ a: 1 })}.s`)).toBeNull()
  })
  it('bearerOf', () => {
    expect(core.bearerOf('Bearer abc')).toBe('abc')
    expect(core.bearerOf('bearer abc')).toBe('abc')
    expect(core.bearerOf('abc')).toBeNull()
    expect(core.bearerOf(null)).toBeNull()
  })
  it('safeEqual', async () => {
    expect(await core.safeEqual('secret', 'secret')).toBe(true)
    expect(await core.safeEqual('secret', 'secreT')).toBe(false)
    expect(await core.safeEqual('a', 'aa')).toBe(false)
  })
  it('loginBackoffActive', () => {
    const now = Date.parse('2026-12-02T10:00:00Z')
    const failed = { started_at: '2026-12-02T09:50:00Z', error: 'tms_login_failed' }
    expect(core.loginBackoffActive(failed, null, now)).toBe(true)
    expect(core.loginBackoffActive(failed, '2026-12-02T09:55:00Z', now)).toBe(false) // รหัสถูกตั้งใหม่หลังพลาด
    expect(core.loginBackoffActive(failed, '2026-12-02T09:00:00Z', now)).toBe(true)
    expect(core.loginBackoffActive({ ...failed, started_at: '2026-12-02T09:00:00Z' }, null, now)).toBe(false) // ครบ cooldown
    expect(core.loginBackoffActive({ started_at: failed.started_at, error: 'tms_pull_failed' }, null, now)).toBe(false)
    expect(core.loginBackoffActive(null, null, now)).toBe(false)
  })
})
