/* ฝั่งหน้าจอของตัวอัปเดตในแอปที่ติดตั้งในเครื่อง
   งานจริงอยู่ที่ app-shell/app-update.js ซึ่งทำงานแยกจาก React ไฟล์นี้แค่ถามกับสั่ง */

export type AppCheck = 'latest' | 'ready' | 'native' | 'bad'

interface AppUpdater {
  /** เวลา commit ของรุ่นที่เปิดอยู่ (วินาที) */
  build: number
  /** รุ่นที่โหลดไว้แล้วรอสลับ 0 = ไม่มี */
  ready: number
  check: () => Promise<AppCheck>
  apply: () => Promise<void>
}

const updater = (): AppUpdater | undefined => (window as { __tmsAppUpdate?: AppUpdater }).__tmsAppUpdate

export const isInstalledApp = (): boolean => !!updater()

export const appBuild = (): number => updater()?.build ?? 0

export async function checkAppUpdate(): Promise<AppCheck | 'offline'> {
  try {
    return (await updater()?.check()) ?? 'offline'
  } catch {
    return 'offline'
  }
}

export async function applyAppUpdate(): Promise<void> {
  try {
    await updater()?.apply()
  } catch {
    /* ไฟล์ที่โหลดไว้ใช้ไม่ได้ ตัวอัปเดตทิ้งแล้วจะโหลดใหม่เอง ใช้รุ่นเดิมต่อ */
  }
}

export function watchAppUpdate(onChange: (ready: boolean) => void): () => void {
  const run = (): void => onChange(!!updater()?.ready)
  run()
  window.addEventListener('tms-app-update', run)
  return () => window.removeEventListener('tms-app-update', run)
}
