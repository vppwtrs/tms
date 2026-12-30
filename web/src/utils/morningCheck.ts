/**
 * เช็คลิสตรวจรถตอนเช้าของคนขับ — กติกาล้วน ๆ ไม่มี React
 *
 * ผลเก็บในตาราง vehicle_checks รูปอยู่บน R2 ใต้ morning/ (api/vehicleChecks)
 * ไม่บังคับ: ไม่ตรวจก็รับงานและเริ่มเดินทางได้ มีแค่การ์ดเตือน
 *
 * หัวข้อ ตัวเลือก และรูป ตาม Google Form "แบบฟอร์มการตรวจสอบรถบรรทุกก่อนขับขี่" (บอสส่งภาพ 30 ธ.ค. 69)
 */
import { parseKm } from './driverActions'

/** ok = ปกติ · bad = ผิดปกติ (ต้องมีหมายเหตุและรูป) · other = อื่นๆ (ต้องพิมพ์ รูปมีหรือไม่ก็ได้) */
export type Verdict = 'ok' | 'bad' | 'other'
export interface CheckItem { id: string; label: string; choices: [Verdict, string][] }
export interface CheckGroup { title: string; items: CheckItem[] }

const NORMAL: CheckItem['choices'] = [['ok', 'ปกติ'], ['bad', 'ผิดปกติ'], ['other', 'อื่นๆ']]
const item = (id: string, label: string, choices = NORMAL): CheckItem => ({ id, label, choices })

export const CHECK_GROUPS: CheckGroup[] = [
  { title: 'ตรวจสอบภายนอกรถ', items: [
    item('tire', 'สภาพยางทุกล้อ (ลมยาง/ดอกยาง/บวม/แตก)'),
    item('light', 'ไฟหน้า/ไฟหรี่/ไฟท้าย/ไฟเบรก'),
    item('signal', 'ไฟเลี้ยว/ไฟฉุกเฉิน'),
    item('mirror', 'ไฟส่องป้ายทะเบียน/กระจก/กระจกมองข้าง'),
    item('wiper', 'ที่ปัดน้ำฝน/น้ำฉีดกระจก'),
    item('leak', 'การรั่วซึม (น้ำมัน/น้ำหล่อเย็น/ลมเบรก)'),
    item('fluid', 'ระดับน้ำมันเครื่อง/ระดับน้ำหล่อเย็น'),
    item('belt', 'สายพาน/แบตเตอรี่'),
    item('brake', 'ระบบเบรก'),
  ] },
  { title: 'อุปกรณ์บรรทุก และ Lift', items: [
    item('body', 'สภาพกระบะ/พื้นตู้'),
    item('lift', 'Lift ยก และประตูตู้'),
    item('gear', 'ถังดับเพลิง, กรวย, ยางหนุนล้อ, เชือกมัดรถ, รถเข็น', [['ok', 'ครบถ้วน/ใช้งานได้'], ['other', 'อื่นๆ']]),
    item('dashcam', 'กล้องหน้ารถ', [['ok', 'ใช้งานได้ปกติ'], ['bad', 'ใช้งานไม่ได้']]),
  ] },
]
export const CHECK_ITEMS: CheckItem[] = CHECK_GROUPS.flatMap((g) => g.items)

export const CHECK_SHOTS: { id: string; label: string }[] = [
  { id: 'front', label: 'ด้านหน้ารถ' },
  { id: 'left', label: 'รถด้านซ้าย' },
  { id: 'right', label: 'รถด้านขวา' },
  { id: 'back', label: 'รถด้านหลัง' },
  { id: 'cargo', label: 'ด้านในตู้สินค้า' },
  { id: 'cabin', label: 'ด้านในห้องโดยสาร' },
]

/** หัวฟอร์ม — วันที่กับคนขับหลักแอปรู้อยู่แล้ว
 *  vehicle = id รถ มีเที่ยวแล้วเลือกรถของเที่ยวไว้ให้ก่อน · ว่าง = ยังไม่เลือก
 *  backup = id คนขับ หรือ 'none' เมื่อไม่มี · ว่าง = ยังไม่เลือก */
export interface TripInfo { vehicle: string; backup: string; odometer: string }
export const NO_BACKUP = 'ไม่มีคนขับสำรอง'

export interface Answer { v: Verdict; note: string }
export type Answers = Record<string, Answer | undefined>

/** คีย์รูปของข้อที่ไม่ผ่าน — แยกจากรูปมาตรฐานเพื่อไม่ให้ชนกัน */
export const issueShot = (itemId: string): string => `issue:${itemId}`

/** ข้อที่ไม่ได้ตอบว่าปกติ — ทั้งผิดปกติและอื่นๆ */
export const failedItems = (a: Answers): CheckItem[] =>
  CHECK_ITEMS.filter((i) => { const x = a[i.id]; return !!x && x.v !== 'ok' })

type HasShot = (id: string) => boolean

/** รูปที่ต้องส่งขึ้น Cloudflare — ข้อที่แก้กลับเป็นปกติแล้วไม่ต้องส่งรูปปัญหา */
export const requiredShots = (a: Answers, hasShot: HasShot): string[] =>
  [...CHECK_SHOTS.map((s) => s.id),
    ...failedItems(a).map((i) => issueShot(i.id)).filter(hasShot)]

/** สิ่งที่ยังขาดในหน้าตรวจรายการ — null คือไปถ่ายรูปต่อได้ */
export function listGap(info: TripInfo, a: Answers, hasShot: HasShot): string | null {
  if (!info.vehicle) return 'เลือกทะเบียนรถ'
  if (!info.backup) return 'เลือกพนักงานขับรถสำรอง'
  if (parseKm(info.odometer) === null) return 'กรอกเลขไมล์ปัจจุบัน'
  const left = CHECK_ITEMS.filter((i) => !a[i.id]).length
  if (left > 0) return `เหลืออีก ${left} ข้อ`
  for (const i of failedItems(a)) {
    const x = a[i.id]!
    if (!x.note.trim()) return `ใส่หมายเหตุ: ${i.label}`
    if (x.v === 'bad' && !hasShot(issueShot(i.id))) return `ถ่ายรูปปัญหา: ${i.label}`
  }
  return null
}

/** ชื่อช่องรูป รวมรูปปัญหาของแต่ละข้อ */
export const shotLabel = (id: string): string =>
  CHECK_SHOTS.find((s) => s.id === id)?.label ?? CHECK_ITEMS.find((i) => issueShot(i.id) === id)?.label ?? id

/** ผลตรวจของวันนี้เท่าที่จอคนขับต้องรู้ */
export interface MorningRecord { at: string; driver: string; answers: Answers }

/** รถในช่องเลือกทะเบียน พร้อมผลตรวจวันนี้ (checked_at null = ยังไม่มีใครตรวจ)
 *  answers null = คนอื่นตรวจ และไม่ใช่รถในเที่ยวของเรา */
export interface CheckVehicle {
  id: number
  plate_no: string
  checked_at: string | null
  checked_by: string | null
  mine: boolean
  answers: Answers | null
}

/** รถที่ต้องขึ้นการ์ดในเมนูตรวจรถ: รถของเที่ยววันนี้ก่อน ตามด้วยคันอื่นที่เราตรวจแล้ว */
export const checkCards = (all: CheckVehicle[], tripVehicle: number | undefined): CheckVehicle[] =>
  [...all.filter((v) => v.id === tripVehicle), ...all.filter((v) => v.mine && v.id !== tripVehicle)]
