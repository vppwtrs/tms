import { useEffect, useRef, useState } from 'react'
import { CameraCapture } from '../CameraCapture'
import { uploadCheckPhoto } from '../../api/storage'
import { listBackupDrivers, saveMorning, type BackupDriver } from '../../api/vehicleChecks'
import { parseKm } from '../../utils/driverActions'
import { fmtLongToday } from '../../utils/format'
import { useToast } from '../../context/ToastContext'
import {
  CHECK_GROUPS, CHECK_ITEMS, CHECK_SHOTS, failedItems, issueShot, listGap, NO_BACKUP, requiredShots,
  shotLabel, type Answers, type MorningRecord, type CheckVehicle, type TripInfo, type Verdict,
} from '../../utils/morningCheck'
import '../../styles/driver-break.css'
import '../../styles/driver-morning.css'

interface Shot { blob: Blob; url: string; /** object key หลังอัปขึ้น Cloudflare แล้ว */ path?: string }

const Back = () => <svg className="dbk-ic" aria-hidden="true" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" /></svg>
const Cam = () => <svg className="dbk-ic" aria-hidden="true" viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>

const DEMO = import.meta.env.MODE === 'demo'

/** รูปตัวอย่างของโหมดสาธิต — คอมที่ไม่มีกล้องต้องลองได้จนจบ */
function sampleShot(label: string): Promise<Shot> {
  const c = document.createElement('canvas')
  c.width = 640; c.height = 480
  const g = c.getContext('2d')!
  g.fillStyle = '#5B6B84'; g.fillRect(0, 0, 640, 480)
  g.fillStyle = '#fff'; g.textAlign = 'center'
  g.font = '600 44px sans-serif'; g.fillText(label, 320, 235)
  g.font = '26px sans-serif'; g.fillText('รูปตัวอย่าง', 320, 285)
  return new Promise((res, rej) => c.toBlob(
    (b) => (b ? res({ blob: b, url: URL.createObjectURL(b) }) : rej(new Error('สร้างรูปไม่สำเร็จ'))), 'image/jpeg'))
}

/** ตรวจรถตอนเช้า: ตรวจรายการ → ถ่ายรูป → ส่งรูปขึ้น Cloudflare → บันทึก
 *  ปิดแล้วเปิดใหม่ ของที่กรอกไว้ต้องอยู่ จึงคุมด้วย open ไม่ใช่ถอดออกจากจอ */
export function MorningCheck({ open, vehicles, tripVehicle, driver, onClose, onDone, onTaken }: {
  open: boolean
  vehicles: CheckVehicle[]
  /** รถของเที่ยววันนี้ เลือกไว้ให้ก่อน คนขับเปลี่ยนได้ */
  tripVehicle: number | undefined
  /** พนักงานขับรถหลัก = คนที่ล็อกอินอยู่ */
  driver: string
  onClose: () => void
  onDone: (rec: MorningRecord) => void
  /** มีคนตรวจคันนี้ตัดหน้า — ให้หน้าหลักโหลดรายการรถใหม่ */
  onTaken: () => void
}): React.JSX.Element | null {
  const toast = useToast()
  const [step, setStep] = useState<1 | 2>(1)
  const [info, setInfo] = useState<TripInfo>({ vehicle: '', backup: '', odometer: '' })
  const [answers, setAnswers] = useState<Answers>({})
  const [shots, setShots] = useState<Record<string, Shot>>({})
  const [shooting, setShooting] = useState<string | null>(null)
  const [sending, setSending] = useState<string | null>(null)
  const urls = useRef<string[]>([])
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), [])
  /* รายชื่อคนขับสำรองโหลดตอนเปิดฟอร์ม พลาดแล้วลองใหม่ได้ในช่องเลือก ไม่ต้องปิดฟอร์ม */
  const [backups, setBackups] = useState<BackupDriver[] | null>(null)
  const [backupErr, setBackupErr] = useState(false)
  useEffect(() => {
    if (!open || backups || backupErr) return
    let live = true
    listBackupDrivers().then((b) => { if (live) setBackups(b) }, () => { if (live) setBackupErr(true) })
    return () => { live = false }
  }, [open, backups, backupErr])
  if (!open) return null

  /* ยังไม่ได้เลือกเอง = ตามรถของเที่ยว เที่ยวเข้ามาตอนกรอกค้างอยู่ก็ขึ้นให้โดยของที่กรอกไม่หาย */
  const vehicle = info.vehicle
    ? vehicles.find((v) => String(v.id) === info.vehicle)
    : vehicles.find((v) => v.id === tripVehicle && !v.checked_at)
  const vehicleId = vehicle ? String(vehicle.id) : ''
  /* คันที่ตรึงไว้ถูกตรวจไปแล้วระหว่างกรอก: ห้ามถ่ายหรือบันทึกต่อ และห้ามสลับไปคันอื่นเอง
     เพราะรูปที่ถ่ายไว้ประทับทะเบียนคันนี้ คนขับต้องเลือกคันใหม่เองที่ขั้น 1 */
  const taken = !!vehicle?.checked_at
  const page = taken ? 1 : step
  /* เริ่มกรอกแล้วตรึงคันที่เห็นอยู่ เที่ยวที่เข้ามาทีหลังต้องไม่เปลี่ยนคันใต้คำตอบ */
  const pin = (): void => { if (vehicleId) setInfo((i) => ({ ...i, vehicle: vehicleId })) }
  const plate = vehicle?.plate_no ?? 'ยังไม่เลือกรถ'
  /* ทะเบียนประทับอยู่บนรูปแล้ว เปลี่ยนรถจึงต้องถ่ายใหม่ ไม่งั้นรูปกับผลตรวจคนละคัน */
  const pickVehicle = (id: string): void => {
    if (Object.keys(shots).length) {
      if (!window.confirm('เปลี่ยนทะเบียนแล้วต้องถ่ายรูปใหม่ทั้งหมด เปลี่ยนเลยไหม')) return
      setShots({})
    }
    setStep(1)
    setShooting(null)
    setInfo({ ...info, vehicle: id })
  }
  const shootIssue = (id: string): void =>
    (vehicle && !taken ? setShooting(issueShot(id)) : toast.push('warning', 'เลือกทะเบียนรถก่อนถ่ายรูป'))

  const gap = taken ? 'รถคันนี้ตรวจแล้ววันนี้ เลือกคันอื่น' : listGap({ ...info, vehicle: vehicleId }, answers, (id) => !!shots[id])
  const shotsLeft = CHECK_SHOTS.filter((s) => !shots[s.id]).length
  const failed = failedItems(answers)
  const answered = CHECK_ITEMS.filter((i) => answers[i.id]).length

  const setAnswer = (id: string, v: Verdict): void => {
    pin()
    setAnswers((a) => ({ ...a, [id]: { v, note: a[id]?.note ?? '' } }))
  }

  const keep = (id: string, shot: Shot): void => {
    urls.current.push(shot.url)
    pin()
    const next = { ...shots, [id]: { blob: shot.blob, url: shot.url } }
    setShots(next)
    /* รูปมาตรฐานเดินไปมุมถัดไปเอง คนขับเดินรอบรถถ่ายต่อเนื่องได้ */
    setShooting(id.startsWith('issue:') ? null : CHECK_SHOTS.find((s) => !next[s.id])?.id ?? null)
  }

  const save = async (): Promise<void> => {
    if (gap || shotsLeft || sending || !vehicle) return
    const ids = requiredShots(answers, (id) => !!shots[id])
    const paths: Record<string, string> = {}
    try {
      for (const [n, id] of ids.entries()) {
        const shot = shots[id]!
        setSending(`กำลังส่งรูป ${n + 1}/${ids.length}`)
        /* รูปที่ขึ้นไปแล้วไม่ส่งซ้ำ — เน็ตหลุดกลางทางกดใหม่แล้วไปต่อจากรูปที่ค้าง */
        const path = shot.path ?? await uploadCheckPhoto(
          new File([shot.blob], `${id.replace(':', '-')}.jpg`, { type: shot.blob.type }))
        paths[id] = path
        setShots((all) => ({ ...all, [id]: { ...shot, path } }))
      }
      setSending('กำลังบันทึก')
      onDone(await saveMorning({
        vehicleId: vehicle.id, driver, odometer: parseKm(info.odometer) ?? 0,
        backupId: info.backup === 'none' ? null : Number(info.backup),
        /* เปลี่ยนใจกลับเป็นปกติแล้ว หมายเหตุเก่าต้องไม่ติดไป */
        answers: Object.fromEntries(CHECK_ITEMS.map((i) => {
          const a = answers[i.id]!
          return [i.id, { v: a.v, note: a.v === 'ok' ? '' : a.note.trim() }]
        })),
        photos: paths,
      }))
    } catch (e) {
      const why = (e as Error).message
      if (why.includes('มีคนตรวจแล้ว')) {
        /* กดซ้ำกี่ครั้งก็ไม่ผ่าน */
        toast.push('error', `${why} เลือกคันอื่น`)
        onTaken()
      } else toast.push('error', `บันทึกไม่สำเร็จ กดบันทึกอีกครั้งเพื่อส่งต่อ: ${why}`)
    } finally {
      setSending(null)
    }
  }

  if (shooting && !taken) {
    return (
      <div className="dbk-root dbk-page" role="dialog" aria-modal="true" aria-label={`ถ่ายรูป ${shotLabel(shooting)}`}>
        <header className="dbk-head">
          <button type="button" className="dbk-back" aria-label="กลับ" onClick={() => setShooting(null)}><Back /></button>
          <div>
            <div className="dbk-head-t">ถ่ายรูป: {shotLabel(shooting)}</div>
            <div className="dbk-head-s">{plate}</div>
          </div>
        </header>
        <main>
          <CameraCapture
            stage
            liveOnly
            stamp={() => [plate, shotLabel(shooting), new Date().toLocaleString('th-TH')]}
            onCapture={(img) => keep(shooting, img)}
          />
          {DEMO && <button type="button" className="dbk-btn dbk-ghost"
            onClick={() => { const id = shooting; void sampleShot(shotLabel(id)).then((s) => keep(id, s)) }}>
            ใช้รูปตัวอย่าง (เฉพาะเดโม)
          </button>}
        </main>
      </div>
    )
  }

  return (
    <div className="dbk-root dbk-page" role="dialog" aria-modal="true" aria-label="ตรวจรถตอนเช้า">
      <header className="dbk-head">
        <button type="button" className="dbk-back" aria-label="กลับ" disabled={sending !== null}
          onClick={() => (page === 2 ? setStep(1) : onClose())}><Back /></button>
        <div>
          <div className="dbk-head-t">ตรวจรถตอนเช้า</div>
          <div className="dbk-head-s">{plate} · {page === 1 ? `ตรวจรายการ ${answered}/${CHECK_ITEMS.length}` : `ถ่ายรูป ${CHECK_SHOTS.length - shotsLeft}/${CHECK_SHOTS.length}`}</div>
        </div>
      </header>
      <main key={page}>
        {page === 1 ? (<>
          <section className="dbk-card mc-group mc-info">
            <h2>ข้อมูลรถและคนขับ</h2>
            <dl>
              <div><dt>วันที่ตรวจสอบ</dt><dd>{fmtLongToday()}</dd></div>
              <div><dt>พนักงานขับรถหลัก</dt><dd>{driver}</dd></div>
            </dl>
            <label>ทะเบียนรถ
              <select className="dbk-inp" value={vehicleId} onChange={(e) => pickVehicle(e.target.value)}>
                <option value="" disabled>เลือก</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id} disabled={!!v.checked_at}>
                    {v.plate_no}{v.checked_at ? ` (ตรวจแล้ว โดย ${v.checked_by})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>พนักงานขับรถสำรอง
              <select className="dbk-inp" value={info.backup} onChange={(e) => setInfo({ ...info, backup: e.target.value })}>
                <option value="" disabled>เลือก</option>
                <option value="none">{NO_BACKUP}</option>
                {backups?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              {backupErr && <button type="button" className="dbk-btn dbk-ghost" onClick={() => setBackupErr(false)}>โหลดรายชื่อไม่สำเร็จ ลองใหม่</button>}
            </label>
            <label>เลขไมล์ปัจจุบัน (กม.)
              <input className="dbk-inp" inputMode="numeric" autoComplete="off" maxLength={9} value={info.odometer}
                onChange={(e) => setInfo({ ...info, vehicle: vehicleId, odometer: e.target.value.replace(/[^0-9]/g, '') })} />
            </label>
          </section>
          {CHECK_GROUPS.map((g) => (
          <section key={g.title} className="dbk-card mc-group">
            <h2>{g.title}</h2>
            {g.items.map((i) => {
              const a = answers[i.id]
              const photo = shots[issueShot(i.id)]
              return (
                <div key={i.id} className="mc-item">
                  <div className="mc-q">{i.label}</div>
                  <div className="mc-choice" role="group" aria-label={i.label}>
                    {i.choices.map(([v, text]) => (
                      <button key={v} type="button" aria-pressed={a?.v === v} className={a?.v === v ? `is-${v}` : ''}
                        onClick={() => setAnswer(i.id, v)}>{text}</button>
                    ))}
                  </div>
                  {a && a.v !== 'ok' && (
                    <div className="mc-fix">
                      <input className="dbk-inp" aria-label={`หมายเหตุ ${i.label}`} placeholder={a.v === 'bad' ? 'พบปัญหาอะไร' : 'ระบุ'} value={a.note}
                        onChange={(e) => setAnswers({ ...answers, [i.id]: { ...a, note: e.target.value } })} />
                      <button type="button" className={`mc-shot${a.v === 'other' ? ' opt' : ''}`} aria-label={`ถ่ายรูปปัญหา ${i.label}`}
                        style={photo ? { backgroundImage: `url(${photo.url})` } : undefined} onClick={() => shootIssue(i.id)}>
                        {!photo && <Cam />}
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </section>
          ))}
        </>) : (
          <>
            {failed.length > 0 && (
              <p className="mc-warn">ไม่ปกติ {failed.length} ข้อ: {failed.map((i) => i.label).join(' · ')}</p>
            )}
            <div className="mc-shots">
              {CHECK_SHOTS.map((s) => {
                const shot = shots[s.id]
                return (
                  <button key={s.id} type="button" className={`mc-tile${shot ? ' has' : ''}`} disabled={sending !== null}
                    style={shot ? { backgroundImage: `url(${shot.url})` } : undefined}
                    aria-label={shot ? `ถ่ายใหม่ ${s.label}` : `ถ่ายรูป ${s.label}`} onClick={() => setShooting(s.id)}>
                    {!shot && <Cam />}<span>{s.label}{shot ? ' ✓' : ''}</span>
                  </button>
                )
              })}
            </div>
          </>
        )}
      </main>
      <div className="dbk-foot">
        {page === 1 ? (
          <button type="button" className="dbk-btn dbk-pri" disabled={gap !== null} onClick={() => setStep(2)}>{gap ?? 'ต่อไป: ถ่ายรูป'}</button>
        ) : (
          <button type="button" className="dbk-btn dbk-pri" disabled={shotsLeft > 0 || sending !== null} onClick={() => void save()}>
            {sending ?? (shotsLeft > 0 ? `เหลืออีก ${shotsLeft} รูป` : 'บันทึกผลตรวจ')}
          </button>
        )}
      </div>
    </div>
  )
}
