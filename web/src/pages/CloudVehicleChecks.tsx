import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, EmptyState, ErrorBox, Input, Modal, PageHeader, Skeleton, TableSkeleton } from '../components/ui'
import { IconClipboard } from '../components/icons'
import { listVehicleChecks, vehicleCheckPhotos, type VehicleCheckRow } from '../api/vehicleChecks'
import { CHECK_GROUPS, failedItems, NO_BACKUP, shotLabel } from '../utils/morningCheck'
import { fmtNum, fmtTime, todayIso } from '../utils/format'
import '../styles/vehicle-checks.css'

const Result = ({ n }: { n: number }): React.JSX.Element =>
  <Badge dot tone={n ? 'warning' : 'success'} label={n ? `ไม่ปกติ ${n} ข้อ` : 'ปกติทุกข้อ'} />

function CheckDetail({ row }: { row: VehicleCheckRow }): React.JSX.Element {
  const [urls, setUrls] = useState<Record<string, string> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback((): void => {
    setError(null)
    vehicleCheckPhotos(row.id).then(setUrls, (e: Error) => setError(e.message))
  }, [row.id])
  useEffect(load, [load])

  return (
    <div className="vc-detail">
      <p className="text-sm text-muted">
        {row.driver_name} · สำรอง: {row.backup_name ?? NO_BACKUP} · {fmtNum(row.odometer_km)} กม. · {fmtTime(row.created_at)} น.
      </p>
      {error ? <ErrorBox message={error} onRetry={load} /> : !urls ? <Skeleton height={140} /> : (
        <div className="vc-photos">
          {Object.keys(row.photos).map((slot) => (
            <a key={slot} href={urls[slot]} target="_blank" rel="noreferrer">
              {urls[slot] ? <img src={urls[slot]} alt={shotLabel(slot)} loading="lazy" /> : <span className="vc-none">ไม่มีรูป</span>}
              <span>{shotLabel(slot)}</span>
            </a>
          ))}
        </div>
      )}
      {CHECK_GROUPS.map((g) => (
        <section key={g.title}>
          <h3>{g.title}</h3>
          <ul>
            {g.items.map((i) => {
              const a = row.answers[i.id]
              return (
                <li key={i.id}>
                  <span>{i.label}</span>
                  <b className={a && a.v !== 'ok' ? 'is-bad' : ''}>
                    {a ? i.choices.find(([v]) => v === a.v)?.[1] ?? a.v : '–'}{a?.v !== 'ok' && a?.note ? `: ${a.note}` : ''}
                  </b>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** ผลตรวจรถตอนเช้าที่คนขับส่งมา — คันที่มีปัญหาขึ้นก่อน */
export default function CloudVehicleChecks(): React.JSX.Element {
  const [day, setDay] = useState(todayIso())
  const [rows, setRows] = useState<VehicleCheckRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<VehicleCheckRow | null>(null)
  const [rev, setRev] = useState(0)

  useEffect(() => {
    /* เปลี่ยนวันเร็ว ๆ คำตอบเก่าที่มาช้าต้องไม่ทับของวันใหม่ */
    let live = true
    setRows(null)
    setError(null)
    listVehicleChecks(day).then((r) => { if (live) setRows(r) }, (e: Error) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [day, rev])

  return (
    <>
      <PageHeader title="ผลตรวจรถ" subtitle="ผลตรวจรถตอนเช้าที่คนขับส่งจากแอป"
        filters={<Input type="date" aria-label="วันที่ตรวจ" value={day} max={todayIso()} style={{ width: 170 }}
          onChange={(e) => { if (e.target.value) setDay(e.target.value) }} />} />
      {error ? <ErrorBox message={error} onRetry={() => setRev((n) => n + 1)} />
        : !rows ? <TableSkeleton rows={6} cols={6} />
        : rows.length === 0 ? (
          <div className="card">
            <EmptyState icon={<IconClipboard size={40} />} title="ยังไม่มีผลตรวจในวันที่เลือก" desc="คนขับส่งผลได้จากเมนู ตรวจรถ ในแอป" />
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table ops-table">
              <thead><tr><th>ทะเบียน</th><th>ผลตรวจ</th><th>ข้อที่ไม่ปกติ</th><th>คนขับ</th><th>เลขไมล์</th><th>เวลา</th><th /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td><b>{r.plate_no}</b></td>
                    <td><Result n={r.failed_count} /></td>
                    <td>{failedItems(r.answers).map((i) => `${i.label}: ${r.answers[i.id]?.note}`).join(' · ') || '–'}</td>
                    <td>{r.driver_name}</td>
                    <td>{fmtNum(r.odometer_km)}</td>
                    <td>{fmtTime(r.created_at)}</td>
                    <td><Button size="sm" variant="ghost" onClick={() => setOpen(r)}>ดูรูปและรายการ</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      <Modal open={!!open} onClose={() => setOpen(null)} title={open ? `ผลตรวจรถ ${open.plate_no}` : ''} size="lg">
        {open && <CheckDetail key={open.id} row={open} />}
      </Modal>
    </>
  )
}
