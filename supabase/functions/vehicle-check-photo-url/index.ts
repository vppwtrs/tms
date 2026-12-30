import { cors, json, callerClient } from '../_shared/http.ts'
import { r2SignGet } from '../_shared/r2.ts'

/* ลิงก์อ่านรูปตรวจรถตอนเช้า (อายุ 10 นาที) ทุกรูปของผลตรวจหนึ่งใบ
 *
 * ฝั่งเว็บส่ง json: { check_id }  ได้ { urls: { <ช่องรูป>: <ลิงก์> } }
 * ด่านสิทธิ์ = RLS ของ vehicle_checks (dispatch.view) ไม่เห็นแถว = ไม่ได้ลิงก์
 * ไม่รับ path จากผู้เรียก — เซ็นเฉพาะ path ที่ save_vehicle_check ตรวจและบันทึกไว้แล้ว
 */

const TTL = 60 * 10

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const authorization = req.headers.get('Authorization') ?? ''
  if (!authorization) return json({ error: 'ต้องเข้าสู่ระบบก่อน' }, 401)

  try {
    const body = await req.json().catch(() => ({})) as { check_id?: number }
    const id = Number(body.check_id)
    if (!Number.isSafeInteger(id) || id <= 0) return json({ error: 'พารามิเตอร์ไม่ครบ' }, 400)

    const { data, error } = await callerClient(authorization)
      .from('vehicle_checks').select('photos').eq('id', id).maybeSingle()
    if (error) return json({ error: error.message }, 400)
    if (!data) return json({ error: 'ไม่พบผลตรวจ หรือไม่มีสิทธิ์ดู' }, 403)

    const photos = Object.entries(data.photos as Record<string, string>)
      .filter(([, path]) => path.startsWith('morning/'))
    const urls = Object.fromEntries(
      await Promise.all(photos.map(async ([slot, path]) => [slot, await r2SignGet(path, TTL)])))
    return json({ urls })
  } catch (e) {
    console.error(e instanceof Error ? e.message : 'unknown')
    return json({ error: 'ขอลิงก์รูปไม่สำเร็จ' }, 500)
  }
})
