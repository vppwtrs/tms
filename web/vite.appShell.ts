import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'

/** ที่ที่แอปถามหารุ่นใหม่ — deploy-pages.yml เขียนไฟล์นี้ทุกครั้งที่ขึ้นรุ่น */
export const APP_FEED = process.env.VITE_APP_FEED || 'https://vppwtrs.github.io/tms/app/latest.json'

/** เลขรุ่นของ build สำหรับแอปที่ติดตั้งในเครื่อง (เวลา commit) ไม่ตั้ง = build เว็บปกติ */
export const APP_BUILD = process.env.VITE_APP_BUILD || ''

export function injectAppShell(html: string, build: string, feed: string, script: string): string {
  if (!/^\d+$/.test(build)) throw new Error(`VITE_APP_BUILD ต้องเป็นตัวเลข: ${build}`)
  const code = script
    .replace('__BUILD__', () => build)
    .replace('__FEED__', () => new URL(feed).href)
  const held = html.replace(
    /<script type="module"[^>]*\ssrc="([^"]+)"[^>]*><\/script>/g,
    (_m, src: string) => `<script type="tms-app" data-src="${src}"></script>`,
  )
  if (held === html) throw new Error('ไม่พบสคริปต์หลักของแอปใน index.html')
  const at = held.indexOf('<script>')
  if (at < 0) throw new Error('ไม่พบจุดฝังตัวอัปเดตใน index.html')
  return `${held.slice(0, at)}<script>\n${code}</script>\n    ${held.slice(at)}`
}

/* ต้องอยู่ก่อน cspPlugin เพื่อให้ hash ของสคริปต์นี้เข้าไปอยู่ในนโยบายด้วย */
export const appShellPlugin = (): Plugin => ({
  name: 'tms-app-shell',
  apply: 'build',
  transformIndexHtml(html) {
    if (!APP_BUILD) return html
    const script = readFileSync(new URL('./app-shell/app-update.js', import.meta.url), 'utf8')
    return injectAppShell(html, APP_BUILD, APP_FEED, script)
  },
})
