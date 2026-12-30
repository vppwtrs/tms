import { useState } from 'react'
import { appBuild, checkAppUpdate, isInstalledApp, type AppCheck } from '../utils/appUpdate'

const RESULT: Record<AppCheck | 'offline', string> = {
  latest: 'ใหม่ล่าสุดแล้ว',
  ready: 'มีรุ่นใหม่ กดอัปเดตด้านบน',
  native: 'ต้องติดตั้งแอปใหม่ แจ้งออฟฟิศ',
  bad: 'รุ่นใหม่เปิดไม่ขึ้น ใช้รุ่นเดิมอยู่',
  offline: 'เช็คไม่ได้ ลองใหม่อีกครั้ง',
}

/** แถว "รุ่นแอป" ในแท็บฉัน มีเฉพาะแอปที่ติดตั้งในเครื่อง กดเพื่อเช็ครุ่นใหม่ทันที */
export function AppVersionRow(): React.JSX.Element | null {
  const [state, setState] = useState<string | null>(null)
  if (!isInstalledApp()) return null
  const built = new Date(appBuild() * 1000).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' })
  const run = async (): Promise<void> => {
    setState('กำลังเช็ค...')
    setState(RESULT[await checkAppUpdate()])
  }
  return (
    <button type="button" className="it" onClick={() => void run()}>
      <span className="it-l">รุ่นแอป</span>
      <span className="it-v" role="status">{state ?? built}</span>
    </button>
  )
}
