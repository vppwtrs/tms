/* ฉากหลอก (decoy) สำหรับคนที่ถูกจัดว่าเป็นผู้โจมตี — pure, ไม่แตะฐานข้อมูลจริง
 *
 * - token หลอกเป็น HMAC ที่เซ็นเอง (aud=decoy) ไม่ใช่ JWT ของ Supabase: เอาไปยิง
 *   Supabase/RLS ไม่ผ่านแน่นอน และ gateway เห็นว่าเป็นของหลอกก่อนแตะข้อมูลจริง
 * - ข้อมูลหลอกเป็นค่าคงที่ในไฟล์นี้ ไม่อ่านตารางจริงเลย
 * - ปริศนา 3 ชั้น: trips(เบาะแส) -> admin-old(ต้องมีคีย์จาก config.js) -> backup(ของล่อ)
 *   แล้ววนกลับไปชั้นแรกเวอร์ชันอื่น ให้เสียเวลาไม่รู้จบ */

const enc = new TextEncoder()
const b64u = (b: ArrayBuffer | Uint8Array): string =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromB64u = (s: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))

async function hmacKey(secret: string): Promise<CryptoKey> {
  /* แยกโดเมนออกจากการใช้คีย์เดิม: ต่อท้ายป้ายกำกับ ไม่ใช้ค่าดิบโดยตรง */
  return crypto.subtle.importKey('raw', enc.encode(`decoy-v1:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

export interface DecoyClaims { aud: 'decoy'; sub: string; exp: number }

export async function signDecoy(secret: string, sid: string, nowS: number, ttlS = 3600): Promise<string> {
  const head = b64u(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))
  const claims: DecoyClaims = { aud: 'decoy', sub: sid, exp: nowS + ttlS }
  const body = b64u(enc.encode(JSON.stringify(claims)))
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(`${head}.${body}`))
  return `${head}.${body}.${b64u(sig)}`
}

export async function verifyDecoy(secret: string, token: string, nowS: number): Promise<DecoyClaims | null> {
  const [h, b, s] = token.split('.')
  if (!h || !b || !s) return null
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64u(s), enc.encode(`${h}.${b}`))
    if (!ok) return null
    const c = JSON.parse(new TextDecoder().decode(fromB64u(b))) as DecoyClaims
    return c.aud === 'decoy' && typeof c.sub === 'string' && c.exp > nowS ? c : null
  } catch {
    return null
  }
}

/** แฮชสั้นคงที่จาก sid — ทำให้ของหลอกต่อเซสชันไม่ซ้ำกัน แกะรอยได้ว่ารั่วจากเซสชันไหน */
export function tag(sid: string, salt: string): string {
  let h = 2166136261
  for (const ch of `${sid}|${salt}`) { h ^= ch.codePointAt(0)!; h = Math.imul(h, 16777619) >>> 0 }
  return h.toString(36).padStart(6, '0').slice(0, 6)
}

export const decoyKey = (sid: string): string => `dk_${tag(sid, 'key')}${tag(sid, 'key2')}`

export interface DecoyReply { tier: 1 | 2 | 3; status: number; body: Record<string, unknown> }

/** op ที่ผู้โจมตีส่งมาหลังล็อกอินหลอกสำเร็จ -> คำตอบหลอก; ไม่รู้จัก = ชั้น 1 (เบาะแสใหม่) */
export function decoyRespond(sid: string, op: string, params: Record<string, unknown>, variant = 0): DecoyReply {
  const v = Math.abs(variant) % 3
  const clue = ['/admin-old', '/admin-old-2', '/legacy-admin'][v]
  if (op === 'config.js') {
    return { tier: 2, status: 200, body: { apiBase: '/functions/v1/tms-gateway', adminKey: decoyKey(sid), env: 'prod' } }
  }
  if (op === 'admin-old' || op === 'admin-old-2' || op === 'legacy-admin') {
    if (params.key !== decoyKey(sid)) {
      return { tier: 2, status: 403, body: { error: 'forbidden', hint: 'key is in config.js' } }
    }
    return {
      tier: 2, status: 200,
      body: { users: [{ name: 'driver_' + tag(sid, 'u1'), role: 'driver' }, { name: 'dispatch_' + tag(sid, 'u2'), role: 'admin' }], backup: '/backup.zip' },
    }
  }
  if (op === 'backup' || op === 'backup.zip') {
    if (params.key !== decoyKey(sid)) return { tier: 3, status: 403, body: { error: 'forbidden' } }
    return {
      tier: 3, status: 200,
      body: {
        files: [
          { name: `trips_${tag(sid, 'f1')}.csv`, rows: canaryRows(sid) },
          { name: 'notes.txt', text: `restore from ${['/admin-old-2', '/legacy-admin', '/admin-old'][v]} next` },
        ],
      },
    }
  }
  /* ชั้น 1: รายการเที่ยวปลอมพร้อมของล่อ + เบาะแสไปหน้าแอดมินเก่า */
  return { tier: 1, status: 200, body: { trips: canaryRows(sid), note: `legacy admin still at ${clue}` } }
}

/** แถวปลอมที่ไม่ซ้ำต่อเซสชัน: ทะเบียน/เบอร์/เลขออเดอร์ที่ไม่มีอยู่จริง */
export function canaryRows(sid: string): Array<Record<string, string>> {
  return [1, 2, 3].map(i => ({
    order: `DEC-ORD-${tag(sid, 'o' + i).toUpperCase()}`,
    plate: `ฆฆ-${tag(sid, 'p' + i).slice(0, 4)}`,
    phone: `060${tag(sid, 'h' + i).replace(/\D/g, '0').padEnd(7, '0').slice(0, 7)}`,
    status: 'in_transit',
  }))
}
