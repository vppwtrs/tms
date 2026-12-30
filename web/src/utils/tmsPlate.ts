const plateKey = (raw: string): string => (raw.trim().split('-')[0] ?? '').replace(/ /g, '')

/** ช่องทะเบียนจาก TMS ใช้ไม่ได้ ต้องให้คนเลือกรถเอง — กติกาเดียวกับ import_tms_trip
 *  ทะเบียนจริงมีตัวเลขเสมอ ข้อความไม่มีเลขใช้ได้เมื่อตรงกับรถที่ยังใช้งาน (เช่น "รถตู้บริษัท")
 *  vehicles = null คือยังโหลดรายการรถไม่ได้ ปล่อยให้ฐานข้อมูลเป็นคนกัน */
export function needsVehiclePick(plate: string | null, vehicles: { plate_no: string }[] | null): boolean {
  if (!vehicles || /[0-9๐-๙]/.test(plate ?? '')) return false
  const key = plateKey(plate ?? '')
  return !key || !vehicles.some((v) => plateKey(v.plate_no) === key)
}
