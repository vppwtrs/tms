/**
 * ห่อผล build ของแอปเป็น zip และเขียน latest.json ให้แอปที่ติดตั้งในเครื่องมาโหลดเอง
 *
 *   node web/scripts/app-bundle.mjs <โฟลเดอร์ build> <โฟลเดอร์ปลายทาง> <เลขรุ่น>
 *
 * ใช้คำสั่ง zip ของระบบ จึงรันบน Linux / macOS (GitHub Actions)
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** ตัวแอปเก่ากว่านี้รับรุ่นนี้ไม่ได้ ขยับเมื่อหน้าเว็บเริ่มใช้ปลั๊กอินที่ตัวแอปเก่าไม่มี */
const MIN_NATIVE = '1.1'

const [dist, out, version] = process.argv.slice(2)
if (!dist || !out || !/^\d+$/.test(version ?? '')) {
  console.error('ใช้: app-bundle.mjs <dist> <out> <version เป็นตัวเลข>')
  process.exit(1)
}
if (!readFileSync(join(dist, 'index.html'), 'utf8').includes(`var BUILD = ${version}\n`)) {
  console.error(`index.html ไม่ใช่ build ของแอปรุ่น ${version} (ลืม VITE_APP_BUILD?)`)
  process.exit(1)
}

mkdirSync(out, { recursive: true })
const file = `tms-${version}.zip`
const zip = resolve(out, file)
rmSync(zip, { force: true })
execFileSync('zip', ['-qrX', zip, '.'], { cwd: dist, stdio: 'inherit' })
const checksum = createHash('sha256').update(readFileSync(zip)).digest('hex')
writeFileSync(join(out, 'latest.json'), JSON.stringify({ version: Number(version), file, checksum, minNative: MIN_NATIVE }) + '\n')
console.log(`${file} ${checksum}`)
