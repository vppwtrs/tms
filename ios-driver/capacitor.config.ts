import type { CapacitorConfig } from '@capacitor/cli'

/**
 * แอปคนขับสำหรับ iOS และ Android — เปลือก Capacitor ที่ห่อหน้าเว็บเดิมไว้
 *
 * แยกออกมาจาก web/capacitor.config.ts เพราะแอปตัวนี้ไม่ใช่ระบบทั้งระบบ
 * มีแต่จอของคนขับ และมีสิทธิ์ที่ฝั่งออฟฟิศไม่ต้องขอ (พิกัดเบื้องหลัง กล้อง)
 *
 * ลำดับ:
 *   1. npm run build:cloud -w web      # ได้ web/dist
 *   2. npm run sync -w ios-driver      # คัดลอก dist มาที่ ios-driver/www แล้ว cap sync
 *   3. build จริงต้องใช้ macOS — ดู .github/workflows/ios-driver.yml
 */
const config: CapacitorConfig = {
  appId: 'com.transplus.tms.driver',
  appName: 'TMS คนขับ',
  webDir: 'www',
  ios: {
    /* คนขับใช้กลางแดดในรถ ธีมสว่างอ่านง่ายกว่า และตรงกับค่าตั้งต้นของเว็บ */
    preferredContentMode: 'mobile',
  },
  android: {
    /* ไม่ตั้งแล้วพิกัดเบื้องหลังหยุดส่งหลังล็อกจอ 5 นาที (README ของ background-geolocation) */
    useLegacyBridge: true,
    /* Android 15 วาดแอปใต้แถบสถานะ เว้นขอบให้เมนูไม่โดนบัง */
    adjustMarginsForEdgeToEdge: 'auto',
  },
  plugins: {
    /* อัปเดตหน้าจอในแอปโดยไม่ต้องลงใหม่ — ตัวสั่งงานคือ web/app-shell/app-update.js
       ใช้แค่ โหลด สลับ และถอยรุ่น ไม่ส่งข้อมูลอะไรไปที่ server ของผู้ทำปลั๊กอิน */
    CapacitorUpdater: {
      autoUpdate: false,
      updateUrl: '',
      statsUrl: '',
      channelUrl: '',
      /* สลับรุ่นแล้วไม่ขึ้นภายในเวลานี้ = ถอยกลับรุ่นที่ใช้ได้ล่าสุด */
      appReadyTimeout: 15000,
      /* เทสต์ใช้ server ในเครื่องที่เป็น http ของจริงรับเฉพาะ https */
      httpsOnly: process.env.TMS_UPDATE_E2E !== '1',
    },
  },
}

export default config
