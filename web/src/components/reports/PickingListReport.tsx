import { useState } from 'react'
import { Button, ErrorBox, Select } from '../ui'
import { useWarehouses, WarehouseNote, WarehouseFilter } from './useWarehouses'
import { Stat, statGrid, downloadCsv } from './shared'
import { pullPickingListsForReport, PL_STATUS, type PlRow, type PlStatus } from '../../api/tmsPull'
import { fmtNum } from '../../utils/format'

/**
 * รายงาน Picking List — อ่านสดจาก TMS บริษัท ไม่ผ่านฐานของเรา
 *
 * อ่าน Trip ตามวันที่เที่ยว และอ่านใบที่ยังไม่มีวันเที่ยวตามวันที่วางแผนส่ง
 * ผ่าน pullPickingListsForReport เพื่อให้ช่วงวันที่ไม่ทำให้ใบตกหล่น
 *
 * **ไม่ยิงเองตอนเปิดแท็บ** ต้องกดดึง — หนึ่งครั้งคือคำขอจริงข้ามประเทศ
 * ไปหา TMS ที่คนทั้งบริษัทใช้อยู่ การยิงทุกครั้งที่ใครเผลอกดแท็บคือการกินทรัพยากร
 * ของเขาโดยไม่มีใครสั่ง
 */
/** แถวของรายงานนี้ = แถวจาก tmsPull บวกรหัสคลังที่มันมาจาก
 *  ดึงทุกคลังมารวมกันในการกดครั้งเดียว ถ้าไม่ติดรหัสคลังไว้ คนอ่านจะแยกไม่ออก */
type Row = PlRow & { warehouse: string }

export function PickingListReport({ range }: { range: { from: string; to: string } }): React.JSX.Element {
  const wh = useWarehouses()
  const [statuses, setStatuses] = useState<PlStatus[]>([])
  const [rows, setRows] = useState<Row[] | null>(null)
  const [note, setNote] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  /* กรองคลังหลังดึง เหมือนแท็บ Plan Simulate — ของมาครบทุกคลังแล้วตั้งแต่กดครั้งเดียว
     สลับดูได้ทันทีโดยไม่ต้องยิงหา TMS ใหม่ ยอดรวมและไฟล์ CSV เดินตามตัวกรองนี้ */
  const [only, setOnly] = useState('')
  /* กรองตามประเภท PL หลังดึงเหมือนตัวกรองคลัง — ประเภทเป็นค่าจาก TMS จริง
     ไม่ใช่รายการคงที่ในโค้ด รายการตัวเลือกจึงมาจากข้อมูลที่ดึงมาแล้วเท่านั้น */
  const [onlyType, setOnlyType] = useState('')

  const load = async (): Promise<void> => {
    if (!wh.list.length) return
    setLoading(true)
    setError(null)
    try {
      /* ทุกคลังพร้อมกัน — คนละคลังคนละคำขอ ไม่มีอะไรขึ้นต่อกัน
         ข้อความคืบหน้าเขียนทับกันได้ระหว่างทาง แต่ยอดสรุปท้ายรอบเป็นของรวม */
      const all = await Promise.all(wh.list.map(async (w) => {
        const res = await pullPickingListsForReport(
          { from: range.from, to: range.to, warehouse: w, statuses },
          (msg) => setNote(`${w.code}: ${msg}`),
        )
        return { code: w.code, res }
      }))
      setRows(all.flatMap(({ code, res }) => res.rows.map((r) => ({ ...r, warehouse: code }))))
      const sum = (pickFn: (r: (typeof all)[number]['res']) => number): number =>
        all.reduce((t, x) => t + pickFn(x.res), 0)
      const missing = sum((r) => r.missingItems)
      setNote(`สแกน ${fmtNum(sum((r) => r.scanned))} ใบ · ${fmtNum(sum((r) => r.pickingLists))} PL · ${fmtNum(sum((r) => r.trips))} เที่ยว` +
        (missing ? ` · ${fmtNum(missing)} ใบไม่มีรายการสินค้า` : ''))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ดึง Picking List จาก TMS ไม่สำเร็จ')
    } finally {
      setLoading(false)
    }
  }

  const toggle = (st: PlStatus): void =>
    setStatuses((cur) => (cur.includes(st) ? cur.filter((x) => x !== st) : [...cur, st]))

  const shown = (rows ?? []).filter((r) => (!only || r.warehouse === only) && (!onlyType || r.plType === onlyType))
  /* รายชื่อประเภท PL ที่มีจริงในรอบที่ดึงมา — เรียงตามตัวอักษร กันตัวเลือกสลับที่ทุกครั้งที่ดึงใหม่ */
  const types = [...new Set((rows ?? []).map((r) => r.plType).filter(Boolean))].sort()

  const exportCsv = (): void => {
    if (!shown.length) return
    const head = ['คลัง', 'เลข PL', 'ประเภท PL', 'วันที่วางแผนส่ง', 'เที่ยว', 'วันที่ของเที่ยว', 'ที่มาวันกรอง', 'สถานะใบ', 'สถานะเที่ยว', 'รหัสร้าน', 'Customer Name', 'Ship To Name', 'จังหวัด', 'หน่วย', 'จำนวนรวม', 'รหัสสินค้า', 'ชื่อสินค้า', 'จำนวน', 'แบ่งส่ง']
    const body: (string | number)[][] = shown.map((r) => [
      r.warehouse, r.pickingListNo, r.plType, r.planDeliveryDate, r.tripNo, r.tripDate,
      r.tripDate ? 'วันที่เที่ยว' : 'วันที่วางแผนส่ง (สำรอง)', r.plStatus, r.tripStatus,
      r.dealerCode, r.dealerName, r.shipToName, r.province,
      r.unit ?? '', r.totalQty ?? '', r.itemNo, r.itemName, r.itemQty ?? '', r.itemSplitQty ?? '',
    ])
    downloadCsv(`picking-list-${range.from}-${range.to}.csv`, [head, ...body])
  }

  const pls = new Set(shown.map((r) => r.pickingListNo)).size
  const trips = new Set(shown.map((r) => r.tripNo).filter(Boolean)).size
  const dealers = new Set(shown.map((r) => r.dealerCode).filter(Boolean)).size

  return (
    <>
      <div className="card" style={{ padding: 14, marginBottom: 16, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        {(wh.loading || wh.error) && <WarehouseNote {...wh} />}
        <WarehouseFilter
          list={wh.list}
          value={only}
          onChange={setOnly}
          total={(code) => (rows ? (code ? rows.filter((r) => r.warehouse === code).length : rows.length) : null)}
        />
        {rows !== null && types.length > 1 && (
          <Select value={onlyType} onChange={(e) => setOnlyType(e.target.value)} aria-label="กรองตามประเภท PL">
            <option value="">ทุกประเภท PL</option>
            {types.map((t) => (
              <option key={t} value={t}>{t} ({rows.filter((r) => r.plType === t && (!only || r.warehouse === only)).length})</option>
            ))}
          </Select>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {PL_STATUS.map((st) => (
            <label key={st} className="text-xs" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={statuses.includes(st)} onChange={() => toggle(st)} />
              {st}
            </label>
          ))}
        </div>
        {/* ไม่ติ๊กเลย = เอาทุกสถานะ เขียนไว้เพราะช่องติ๊กเปล่าอ่านได้ว่า "ไม่เอาสักอัน" */}
        <span className="text-xs text-muted">ไม่เลือก = ทุกสถานะ</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <Button onClick={() => void load()} loading={loading} disabled={!wh.list.length}>ดึงจาก TMS</Button>
          <Button variant="ghost" onClick={exportCsv} disabled={!shown.length}>ออกไฟล์ CSV</Button>
        </div>
      </div>

      <p className="text-xs text-muted" style={{ marginBottom: 12 }}>
        ช่วงวันที่กรองตามวันที่ของเที่ยว · ใบที่ยังไม่มีวันที่เที่ยวใช้วันที่วางแผนส่งเป็นวันสำรอง
      </p>

      {error && <ErrorBox message={error} onRetry={() => void load()} />}

      {rows === null ? (
        <div className="card" style={{ padding: 24 }}>
          <p className="text-muted">เลือกช่วงวันแล้วกด “ดึงจาก TMS” — ข้อมูลอ่านสดจาก TMS บริษัท ไม่ได้เก็บลงระบบนี้</p>
        </div>
      ) : (
        <>
          <div style={statGrid}>
            <Stat label="บรรทัดรายการ" value={fmtNum(shown.length)} foot={note} />
            <Stat label="ใบ (PL)" value={fmtNum(pls)} />
            <Stat label="เที่ยว" value={fmtNum(trips)} />
            <Stat label="ร้าน" value={fmtNum(dealers)} />
          </div>

          <div className="card" style={{ padding: 0 }}>
            {shown.length === 0 ? (
              <div className="ops-empty">ช่วงนี้ไม่มีใบที่เข้าเงื่อนไข</div>
            ) : (
              <div className="table-wrap">
                <table className="table ops-table">
                  <thead>
                    <tr>
                      <th>เลข PL</th>
                      <th>ประเภท PL</th>
                      <th>วันที่วางแผนส่ง</th>
                      <th>เที่ยว</th>
                      <th>วันที่ของเที่ยว</th>
                      <th>ที่มาวันกรอง</th>
                      <th>สถานะใบ</th>
                      <th>Customer Name</th>
                      <th>Ship To Name</th>
                      <th>จังหวัด</th>
                      <th className="r">หน่วย</th>
                      <th>สินค้า</th>
                      <th className="r">จำนวน</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* จำกัดที่ 500 บรรทัดบนจอ ไฟล์ CSV ยังได้ครบทุกบรรทัด — ตารางหมื่นแถว
                        ทำให้เบราว์เซอร์หนืดจนเลื่อนไม่ลง ซึ่งไม่ได้ช่วยใครอ่านอะไรเพิ่ม */}
                    {shown.slice(0, 500).map((r, i) => (
                      <tr key={`${r.pickingListNo}-${r.itemNo}-${i}`}>
                        <td><b>{r.pickingListNo}</b></td>
                        <td>{r.plType || <span className="text-muted">—</span>}</td>
                        <td>{r.planDeliveryDate}</td>
                        <td>{r.tripNo || <span className="text-muted">ยังไม่มีเที่ยว</span>}</td>
                        <td>{r.tripDate || <span className="text-muted">—</span>}</td>
                        <td>{r.tripDate ? 'วันที่เที่ยว' : 'วันที่วางแผนส่ง (สำรอง)'}</td>
                        <td>{r.plStatus}</td>
                        <td>{r.dealerName || <span className="text-muted">—</span>}</td>
                        <td>{r.shipToName || <span className="text-muted">—</span>}</td>
                        <td>{r.province || r.shipToProvince}</td>
                        <td className="r">{r.unit ?? <span className="text-muted">—</span>}</td>
                        <td>{r.itemName || <span className="text-muted">ไม่มีรายการสินค้า</span>}</td>
                        <td className="r">{r.itemQty ?? <span className="text-muted">—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {shown.length > 500 && (
                  <div className="text-xs text-muted" style={{ padding: '10px 16px' }}>
                    แสดง 500 บรรทัดแรกจาก {fmtNum(shown.length)} — ออกไฟล์ CSV เพื่อดูทั้งหมด
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </>
  )
}
