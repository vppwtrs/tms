import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECK_ITEMS, type CheckVehicle } from '../../utils/morningCheck'
import { MorningCheck } from './MorningCheck'

const stamps: string[] = []
const save = vi.fn()
const toast = vi.fn()
vi.mock('../CameraCapture', () => ({
  CameraCapture: ({ stamp, onCapture }: { stamp: () => string[]; onCapture: (i: unknown) => void }) => (
    <button onClick={() => { stamps.push(stamp()[0]!); onCapture({ blob: new Blob(['x'], { type: 'image/jpeg' }), url: 'blob:x' }) }}>ชัตเตอร์</button>
  ),
}))
vi.mock('../../api/storage', () => ({ uploadCheckPhoto: () => Promise.resolve('morning/d1/x.jpg') }))
vi.mock('../../api/vehicleChecks', () => ({
  listBackupDrivers: () => Promise.resolve([]), saveMorning: (r: unknown) => save(r) as unknown,
}))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ push: toast }) }))

const car = (id: number, taken = false): CheckVehicle => ({
  id, plate_no: `PLATE-${id}`, checked_at: taken ? '2026-12-30T01:00:00Z' : null, checked_by: taken ? 'คนอื่น' : null, mine: false, answers: null,
})
const onTaken = vi.fn()
const ui = (vehicles: CheckVehicle[], trip?: number): React.JSX.Element => (
  <MorningCheck open vehicles={vehicles} tripVehicle={trip} driver="ฉัน" onClose={() => {}} onDone={() => {}} onTaken={onTaken} />
)
const plate = (): HTMLSelectElement => screen.getByLabelText<HTMLSelectElement>('ทะเบียนรถ')
const fillStep1 = (): void => {
  fireEvent.change(screen.getByLabelText('พนักงานขับรถสำรอง'), { target: { value: 'none' } })
  fireEvent.change(screen.getByLabelText('เลขไมล์ปัจจุบัน (กม.)'), { target: { value: '100' } })
  CHECK_ITEMS.forEach((i) => fireEvent.click(screen.getByRole('group', { name: i.label }).querySelector('button')!))
  fireEvent.click(screen.getByText('ต่อไป: ถ่ายรูป'))
}
const shoot = (n: number): void => { for (let i = 0; i < n; i++) fireEvent.click(screen.getByText('ชัตเตอร์')) }

beforeEach(() => {
  stamps.length = 0
  vi.clearAllMocks()
  URL.revokeObjectURL = vi.fn()
})

describe('ทะเบียนบนรูปต้องตรงกับรถที่บันทึก', () => {
  it('คันที่ถ่ายอยู่ถูกคนอื่นตรวจตัดหน้า: หยุดถ่าย ไม่สลับไปรถของเที่ยว', () => {
    const { rerender } = render(ui([car(1), car(2)], 2))
    fireEvent.change(plate(), { target: { value: '1' } })
    fillStep1()
    fireEvent.click(screen.getByLabelText('ถ่ายรูป ด้านหน้ารถ'))
    shoot(2)
    rerender(ui([car(1, true), car(2)], 2))
    expect(screen.queryByText('ชัตเตอร์')).toBeNull()
    expect(plate().value).toBe('1')
    expect(screen.getByText<HTMLButtonElement>('รถคันนี้ตรวจแล้ววันนี้ เลือกคันอื่น').disabled).toBe(true)
    expect(new Set(stamps)).toEqual(new Set(['PLATE-1']))

    /* เลือกคันใหม่: รูปเก่าต้องหายหมด */
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.change(plate(), { target: { value: '2' } })
    fireEvent.click(screen.getByText('ต่อไป: ถ่ายรูป'))
    expect(screen.queryByLabelText(/^ถ่ายใหม่/)).toBeNull()
  })

  it('เที่ยวเปลี่ยนคันหลังเริ่มกรอก: คงคันเดิม', () => {
    const { rerender } = render(ui([car(1), car(2)], 1))
    fillStep1()
    rerender(ui([car(1), car(2)], 2))
    fireEvent.click(screen.getByLabelText('กลับ'))
    expect(plate().value).toBe('1')
  })

  it('ฐานตอบว่ามีคนตรวจแล้ว: โหลดรายการใหม่ ไม่บอกให้กดซ้ำ', async () => {
    save.mockRejectedValue(new Error('รถคันนี้มีคนตรวจแล้ววันนี้ (คนอื่น)'))
    render(ui([car(1)], 1))
    fillStep1()
    fireEvent.click(screen.getByLabelText('ถ่ายรูป ด้านหน้ารถ'))
    shoot(6)
    fireEvent.click(screen.getByText('บันทึกผลตรวจ'))
    await waitFor(() => expect(onTaken).toHaveBeenCalledOnce())
    expect(save.mock.calls[0]![0]).toMatchObject({ vehicleId: 1 })
    expect(toast.mock.lastCall![1]).not.toContain('กดบันทึกอีกครั้ง')
  })
})
