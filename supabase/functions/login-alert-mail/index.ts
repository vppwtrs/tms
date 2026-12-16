/**
 * login-alert-mail — ส่งอีเมลแจ้งเหตุ login defense จากตาราง login_alert_outbox
 *
 * เรียกโดย pg_cron (public.login_alert_mail_trigger) ด้วย Authorization: Bearer <TMS_AUTO_PULL_CRON_SECRET>
 * จึง deploy ด้วย verify_jwt = false (ดู supabase/config.toml) — ตัวกันจริงคือ bearer นี้
 *
 * ผู้รับ: Tanatee.h@vppw.co.th เท่านั้น (ไม่ใช้ LINE)
 * SMTP อ่านจาก Supabase secrets: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD (ห้าม log/ตอบค่าเหล่านี้)
 * ข้อความในเมลเป็นแค่ชนิดเหตุ + จำนวน ไม่มีรหัสผ่าน/ชื่อผู้ใช้
 */
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { SMTPClient } from 'https://deno.land/x/denomailer@1.6.0/mod.ts'
import { bearerOf, safeEqual } from '../_shared/tmsPullCore.ts'

const CRON_SECRET = Deno.env.get('TMS_AUTO_PULL_CRON_SECRET') ?? ''
const TO = 'Tanatee.h@vppw.co.th'

const reply = (b: unknown, status = 200): Response =>
  new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)
  const given = bearerOf(req.headers.get('authorization'))
  if (!CRON_SECRET || !given || !(await safeEqual(given, CRON_SECRET))) return reply({ error: 'unauthorized' }, 401)

  const host = Deno.env.get('SMTP_HOST') ?? ''
  const port = Number(Deno.env.get('SMTP_PORT') ?? '587')
  const user = Deno.env.get('SMTP_USER') ?? ''
  const pass = Deno.env.get('SMTP_PASSWORD') ?? ''
  if (!host || !user || !pass) return reply({ skipped: 'smtp_not_configured' })

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })
  const { data: rows, error } = await sb.from('login_alert_outbox')
    .select('id, at, body').is('sent_at', null).order('id').limit(20)
  if (error) return reply({ error: 'read_failed' }, 500)
  if (!rows || rows.length === 0) return reply({ sent: 0 })

  const text = rows.map((r) => `${r.at}  ${r.body}`).join('\n')
  const client = new SMTPClient({
    connection: { hostname: host, port, tls: port === 465, auth: { username: user, password: pass } },
  })
  try {
    await client.send({ from: user, to: TO, subject: `[TMS] แจ้งเตือนความปลอดภัยการเข้าสู่ระบบ (${rows.length})`, content: text })
  } catch {
    return reply({ error: 'send_failed' }, 502)
  } finally {
    try { await client.close() } catch { /* ignore */ }
  }
  await sb.from('login_alert_outbox').update({ sent_at: new Date().toISOString() }).in('id', rows.map((r) => r.id))
  return reply({ sent: rows.length })
})
