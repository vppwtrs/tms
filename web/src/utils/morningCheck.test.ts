import { describe, expect, it } from 'vitest'
import {
  CHECK_ITEMS, CHECK_SHOTS, checkCards, issueShot, listGap, requiredShots, shotLabel, type Answers, type CheckVehicle,
} from './morningCheck'

const info = { vehicle: '9', backup: 'none', odometer: '12,345' }
const allOk = (): Answers => Object.fromEntries(CHECK_ITEMS.map((i) => [i.id, { v: 'ok' as const, note: '' }]))

describe('morningCheck', () => {
  it('ชื่อช่องรูปรวมรูปปัญหา', () => {
    expect(shotLabel('front')).toBe('ด้านหน้ารถ')
    expect(shotLabel(issueShot('brake'))).toBe('ระบบเบรก')
  })
  it('จำนวนข้อและรูปตรงกับฟอร์ม', () => {
    expect(CHECK_ITEMS).toHaveLength(13)
    expect(CHECK_SHOTS).toHaveLength(6)
    expect(new Set(CHECK_ITEMS.map((i) => i.id)).size).toBe(13)
  })
  it('การ์ด: รถของเที่ยวมาก่อน แล้วคันอื่นที่เราตรวจ ไม่รวมคันที่คนอื่นตรวจ', () => {
    const v = (id: number, mine: boolean): CheckVehicle =>
      ({ id, plate_no: `P${id}`, checked_at: mine ? 'x' : null, checked_by: null, mine, answers: null })
    const all = [v(1, true), v(2, false), v(3, false)]
    expect(checkCards(all, 3).map((x) => x.id)).toEqual([3, 1])
    expect(checkCards(all, 1).map((x) => x.id)).toEqual([1])
    expect(checkCards(all, undefined).map((x) => x.id)).toEqual([1])
  })
  it('หัวฟอร์มต้องครบ', () => {
    expect(listGap({ ...info, vehicle: '' }, allOk(), () => true)).toContain('ทะเบียน')
    expect(listGap({ ...info, backup: '' }, allOk(), () => true)).toContain('สำรอง')
    expect(listGap({ ...info, odometer: '0' }, allOk(), () => true)).toContain('เลขไมล์')
  })
  it('ตอบไม่ครบไปต่อไม่ได้', () => {
    expect(listGap(info, {}, () => true)).toContain('13')
    expect(listGap(info, allOk(), () => false)).toBeNull()
  })
  it('ผิดปกติต้องมีทั้งหมายเหตุและรูป', () => {
    const a = allOk()
    a.tire = { v: 'bad', note: ' ' }
    expect(listGap(info, a, () => true)).toContain('หมายเหตุ')
    a.tire = { v: 'bad', note: 'ยางแบน' }
    expect(listGap(info, a, () => false)).toContain('รูป')
    expect(listGap(info, a, (id) => id === issueShot('tire'))).toBeNull()
  })
  it('อื่นๆ ต้องพิมพ์ แต่ไม่บังคับรูป', () => {
    const a = allOk()
    a.gear = { v: 'other', note: '' }
    expect(listGap(info, a, () => false)).toContain('หมายเหตุ')
    a.gear = { v: 'other', note: 'กรวยหาย 1 อัน' }
    expect(listGap(info, a, () => false)).toBeNull()
  })
  it('ส่งรูปปัญหาเฉพาะข้อที่ยังไม่ปกติ', () => {
    const a = allOk()
    expect(requiredShots(a, () => true)).toHaveLength(CHECK_SHOTS.length)
    a.tire = { v: 'bad', note: 'ยางแบน' }
    expect(requiredShots(a, () => true)).toContain(issueShot('tire'))
  })
})
