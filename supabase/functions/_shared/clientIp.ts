/* IP ของผู้เรียกสำหรับตัวจำกัดการลองรหัส
   ห้ามใช้ค่าแรกของ x-forwarded-for: ผู้เรียกใส่เองได้ จึงปลอม IP หลบโควตาได้
   ลำดับที่เชื่อถือได้: cf-connecting-ip (Cloudflare ใส่ให้) → x-real-ip → ค่าสุดท้ายของ
   x-forwarded-for (ตัวที่ proxy ฝั่งเราต่อท้าย) → 'unknown' */
export function clientIp(headers: { get(name: string): string | null }): string {
  const cf = headers.get('cf-connecting-ip')?.trim()
  if (cf) return cf
  const real = headers.get('x-real-ip')?.trim()
  if (real) return real
  const parts = (headers.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  return parts[parts.length - 1] ?? 'unknown'
}
