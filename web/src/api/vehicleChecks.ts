import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase, unwrap, unwrapMaybe } from './supabase.js'
import { callFn } from './storage.js'
import type { Answers, MorningRecord } from '../utils/morningCheck'

/**
 * ผลตรวจรถตอนเช้า — คนขับเขียนผ่าน save_vehicle_check เท่านั้น ฝั่ง ops อ่านด้วย dispatch.view
 * รูปอยู่บน Cloudflare R2 ใต้ morning/<tripId>/ อัปด้วย uploadTripPhoto แล้วส่งแค่ path มาบันทึก
 */

/* ตารางนี้ยังไม่อยู่ใน database.generated.ts — แบบเดียวกับ trip_checkpoints */
const db = supabase as unknown as SupabaseClient

export interface BackupDriver { id: number; name: string }

export interface SaveMorningInput {
  tripId: number
  vehicleId: number
  driver: string
  odometer: number
  backupId: number | null
  answers: Answers
  photos: Record<string, string>
}

export interface VehicleCheckRow {
  id: number
  check_date: string
  plate_no: string
  driver_name: string
  backup_name: string | null
  odometer_km: number
  answers: Answers
  photos: Record<string, string>
  failed_count: number
  created_at: string
}

/** ผลตรวจวันนี้ของรถในเที่ยวนี้ — null คือยังไม่ตรวจ */
export const loadMorning = (tripId: number, _vehicleId: number): Promise<MorningRecord | null> =>
  unwrapMaybe<MorningRecord>(db.rpc('vehicle_check_today', { p_trip_id: tripId }))

export const listBackupDrivers = (): Promise<BackupDriver[]> =>
  unwrap<BackupDriver[]>(db.rpc('backup_driver_options'))

export const saveMorning = (r: SaveMorningInput): Promise<MorningRecord> =>
  unwrap<MorningRecord>(db.rpc('save_vehicle_check', {
    p_trip_id: r.tripId, p_odometer_km: r.odometer, p_backup_driver_id: r.backupId,
    p_answers: r.answers, p_photos: r.photos,
  }))

export const listVehicleChecks = (day: string): Promise<VehicleCheckRow[]> =>
  unwrap<VehicleCheckRow[]>(db.from('vehicle_checks')
    .select('id,check_date,plate_no,driver_name,backup_name,odometer_km,answers,photos,failed_count,created_at')
    .eq('check_date', day).order('failed_count', { ascending: false }).order('plate_no'))

/** ลิงก์รูปทุกช่องของผลตรวจหนึ่งใบ อายุ 10 นาที */
export async function vehicleCheckPhotos(checkId: number): Promise<Record<string, string>> {
  const out = await callFn<{ urls: Record<string, string> }>('vehicle-check-photo-url', {
    body: JSON.stringify({ check_id: checkId }), contentType: 'application/json',
  })
  return out.urls
}
