/** แทน api/vehicleChecks — ผลตรวจอยู่ใน localStorage ของแท็บ ไม่มีฐานปลายทาง */
import type { CheckVehicle, MorningRecord } from '../utils/morningCheck'
import type { BackupDriver, SaveMorningInput, VehicleCheckRow } from './../api/vehicleChecks'

export type { BackupDriver, SaveMorningInput, VehicleCheckRow }

const key = (vehicleId: number): string =>
  `tms-demo-morning|${vehicleId}|${new Date().toLocaleDateString('sv-SE')}`

/* ชุดเดียวกับรถใน dataset.ts */
const PLATES: [number, string][] = [
  [1, '1กก 1111 สมมติ'], [2, '2ขข 2222 สมมติ'], [3, '3คค 3333 สมมติ'], [4, '4งง 4444 สมมติ'],
]

const load = (vehicleId: number): MorningRecord | null => {
  try { return JSON.parse(localStorage.getItem(key(vehicleId)) ?? 'null') as MorningRecord | null } catch { return null }
}

export async function listCheckVehicles(): Promise<CheckVehicle[]> {
  return PLATES.map(([id, plate_no]) => {
    const r = load(id)
    return { id, plate_no, checked_at: r?.at ?? null, checked_by: r?.driver ?? null, mine: !!r, answers: r?.answers ?? null }
  })
}

export async function listBackupDrivers(): Promise<BackupDriver[]> {
  return ['หนึ่ง', 'สอง', 'สาม'].map((n, i) => ({ id: i + 1, name: `คนขับตัวอย่าง ${n}` }))
}

export async function saveMorning(r: SaveMorningInput): Promise<MorningRecord> {
  const rec = { at: new Date().toISOString(), driver: r.driver, answers: r.answers, photos: r.photos }
  localStorage.setItem(key(r.vehicleId), JSON.stringify(rec))
  return rec
}

export async function listVehicleChecks(day: string): Promise<VehicleCheckRow[]> {
  const row = (id: number, plate_no: string, answers: VehicleCheckRow['answers']): VehicleCheckRow => ({
    id, check_date: day, plate_no, driver_name: `คนขับตัวอย่าง ${id}`, backup_name: null, odometer_km: 45210,
    answers, photos: { front: 'morning/1/demo.jpg' }, created_at: `${day}T00:30:00Z`,
    failed_count: Object.values(answers).filter((a) => a && a.v !== 'ok').length,
  })
  return [
    row(1, 'ตย-0001', { tire: { v: 'bad', note: 'ยางหน้าซ้ายอ่อน' }, light: { v: 'ok', note: '' } }),
    row(2, 'ตย-0002', { tire: { v: 'ok', note: '' }, light: { v: 'ok', note: '' } }),
  ]
}

export async function vehicleCheckPhotos(_checkId: number): Promise<Record<string, string>> {
  return {}
}
