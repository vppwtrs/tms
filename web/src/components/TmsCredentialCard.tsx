import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, ConfirmDialog, ErrorBox, Field, Input } from './ui'
import {
  clearTmsCredential, credentialStatusText, getTmsCredentialStatus, runIsStale, runResultText,
  setTmsCredential, validateCredentialInput, type TmsCredentialStatus,
} from '../api/tmsCredential'
import { useCloudAuth } from '../context/CloudAuthContext'
import { fmtDateTime } from '../utils/format'

/**
 * บัญชี TMS กลางสำหรับดึงงานอัตโนมัติ — เห็นและตั้งได้เฉพาะ admin
 *
 * รหัสไม่ถูกอ่านกลับมาแสดงที่ไหน (ฐานไม่มีทางคืนให้) และช่องรหัสถูกล้างทันทีหลังบันทึก
 * ไม่ว่าสำเร็จหรือล้มเหลว — ไม่ปล่อยรหัสค้างอยู่ใน state ของหน้า
 */
export function TmsCredentialCard(): React.JSX.Element | null {
  const { user } = useCloudAuth()
  const isAdmin = user?.role === 'admin'

  const [status, setStatus] = useState<TmsCredentialStatus | null>(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<'save' | 'clear' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    try { setStatus(await getTmsCredentialStatus()); setError(null) }
    catch (e) { setError(e instanceof Error ? e.message : 'โหลดสถานะไม่สำเร็จ') }
  }, [])

  useEffect(() => { if (isAdmin) void load() }, [isAdmin, load])

  if (!isAdmin) return null

  const save = async (): Promise<void> => {
    const problem = validateCredentialInput(username, password)
    if (problem) { setError(problem); return }
    setBusy('save'); setError(null); setNotice(null)
    try {
      await setTmsCredential(username, password)
      setNotice('บันทึกรหัสแล้ว — รอบดึงอัตโนมัติจะใช้ในรอบถัดไป')
      setUsername('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'บันทึกไม่สำเร็จ')
    } finally {
      setPassword('')   // ล้างเสมอ ไม่ว่าผลเป็นอย่างไร
      setBusy(null)
    }
    await load()
  }

  const clear = async (): Promise<void> => {
    setConfirmClear(false)
    setBusy('clear'); setError(null); setNotice(null)
    try {
      await clearTmsCredential()
      setUsername(''); setPassword('')
      setNotice('ล้างรหัสแล้ว — รอบดึงอัตโนมัติหยุดทำงาน')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ล้างไม่สำเร็จ')
    } finally {
      setBusy(null)
    }
    await load()
  }

  return (
    <div className="card" style={{ padding: 18, marginBottom: 18 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
        <h3 style={{ margin: 0, fontSize: 15, flex: 1 }}>บัญชี TMS กลาง (ดึงงานอัตโนมัติ)</h3>
        {status && <Badge label={status.configured ? 'ตั้งแล้ว' : 'ยังไม่ตั้ง'} tone={status.configured ? 'success' : 'pending'} />}
      </div>
      <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--muted)' }}>
        ระบบใช้บัญชีนี้ดึงเที่ยวจาก TMS ทุก 5 นาทีโดยไม่ต้องมีใครเปิดหน้าเว็บ · เก็บเข้ารหัสในฐานข้อมูล
        เฉพาะ admin ตั้งได้ · อ่านรหัสกลับมาดูไม่ได้ (ตั้งใหม่ทับเท่านั้น)
      </p>

      {status && (
        <div role="status" style={{ marginBottom: 12, fontSize: 13 }}>
          <div>{credentialStatusText(status, fmtDateTime)}</div>
          {status.configured && <div className="text-xs text-muted">{runResultText(status, fmtDateTime)}</div>}
          {runIsStale(status) && (
            <div role="alert" style={{ marginTop: 6, color: 'var(--warning, var(--danger))' }}>
              ไม่มีรอบดึงอัตโนมัติเกิน 15 นาที — ตรวจว่า Edge Function tms-auto-pull ถูก deploy และ cron secret ตรงกัน
            </div>
          )}
        </div>
      )}

      {error && <ErrorBox message={error} />}
      {notice && (
        <div role="status" style={{ padding: '10px 12px', marginBottom: 12, borderRadius: 8, color: 'var(--success)', background: 'var(--success-bg)' }}>
          {notice}
        </div>
      )}

      <form
        autoComplete="off"
        onSubmit={(e) => { e.preventDefault(); void save() }}
        style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', alignItems: 'end' }}
      >
        <Field label="ชื่อผู้ใช้ TMS" required>
          <Input
            type="text" name="tms-company-username" autoComplete="off" spellCheck={false}
            value={username} onChange={(e) => setUsername(e.target.value)}
          />
        </Field>
        <Field label="รหัสผ่าน TMS" required>
          <Input
            type="password" name="tms-company-password" autoComplete="new-password"
            value={password} onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingBottom: 2 }}>
          <Button type="submit" loading={busy === 'save'} disabled={busy !== null}>
            {status?.configured ? 'ตั้งรหัสใหม่' : 'บันทึก'}
          </Button>
          <Button
            type="button" variant="outline" loading={busy === 'clear'}
            disabled={busy !== null || !status?.configured}
            onClick={() => setConfirmClear(true)}
          >
            ล้างรหัส
          </Button>
        </div>
      </form>

      <ConfirmDialog
        open={confirmClear}
        title="ล้างรหัส TMS กลาง?"
        message="รอบดึงงานอัตโนมัติจะหยุดจนกว่าจะตั้งรหัสใหม่ (การดึงตอนเปิดหน้าเว็บยังใช้ได้ตามปกติ)"
        confirmLabel="ล้างรหัส"
        danger
        loading={busy === 'clear'}
        onConfirm={() => void clear()}
        onClose={() => setConfirmClear(false)}
      />
    </div>
  )
}
