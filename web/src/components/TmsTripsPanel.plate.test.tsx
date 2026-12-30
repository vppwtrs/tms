import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { TmsTripsPanel } from './TmsTripsPanel'
import { ToastProvider } from '../context/ToastContext'
import { importTrip, previewTrips } from '../api/tms'
import { needsVehiclePick } from '../utils/tmsPlate'

vi.mock('../hooks/useRealtime', () => ({ useRealtime: () => undefined }))
vi.mock('../context/CloudAuthContext', () => ({ useCloudAuth: () => ({ can: () => true }) }))
vi.mock('../api/tms', async (o) => ({
  ...(await o<typeof import('../api/tms')>()),
  previewTrips: vi.fn(), importTrip: vi.fn(), driversBusyOn: vi.fn(async () => []),
}))
vi.mock('../api/vehicles', async (o) => ({
  ...(await o<typeof import('../api/vehicles')>()),
  listDrivers: vi.fn(async () => ({ rows: [{ id: 35, name: 'สมชาย ใจดี' }] })),
  listVehicles: vi.fn(async () => ({ rows: [
    { id: 12, plate_no: '4ฒญ9851', status: 'available' },
    { id: 18, plate_no: 'รถตู้บริษัท', status: 'available' },
    { id: 20, plate_no: 'สมชายใจดี', status: 'inactive' },
  ] })),
}))

const mock = (plate: string, unmapped: string[] = []): void => {
  vi.mocked(previewTrips).mockResolvedValue({
    trips: [{ tms_id: 'x', trip_no: 'T1', license_plate: plate, driver_name: 'สมชาย ใจดี', driver_id: 35,
      unmapped_driver_names: unmapped, status: 'OnDelivery', status_id: 4, imported: false, unmapped_pls: 0, cost: 1, actual_cost: 1 }],
    cancelled_after_import: [], orders_without_customer: 0,
  } as never)
}
const show = (plate: string, unmapped?: string[]): void => {
  mock(plate, unmapped)
  render(<ToastProvider><TmsTripsPanel pull={{ busy: false, lastRun: null } as never} /></ToastProvider>)
}
beforeEach(() => {
  vi.mocked(importTrip).mockReset().mockResolvedValue({ trip_id: 1, created_orders: 1, already: false })
})

it('ชื่อคนในช่องทะเบียน ต้องเลือกรถก่อนนำเข้า', async () => {
  show('สมชาย ใจดี')
  const select = await screen.findByLabelText('รถของเที่ยว T1')
  const button = screen.getByRole('button', { name: 'นำเข้าเที่ยวนี้' })
  expect((button as HTMLButtonElement).disabled).toBe(true)
  expect(select.textContent).not.toContain('สมชายใจดี')
  fireEvent.change(select, { target: { value: '12' } })
  fireEvent.click(button)
  await waitFor(() => expect(importTrip).toHaveBeenCalledWith('x', expect.anything(), 12))
})

it('ทะเบียนปกติไม่ถามรถ', async () => {
  show('4ฒญ9851-02')
  const button = await screen.findByRole('button', { name: 'นำเข้าเที่ยวนี้' })
  expect((button as HTMLButtonElement).disabled).toBe(false)
  expect(screen.queryByLabelText('รถของเที่ยว T1')).toBeNull()
})

it('TMS แก้ทะเบียนหลังเลือกรถแล้ว ไม่ส่งคันที่เลือกค้างไว้', async () => {
  show('สมชาย ใจดี')
  fireEvent.change(await screen.findByLabelText('รถของเที่ยว T1'), { target: { value: '18' } })
  mock('4ฒญ9851')
  fireEvent.change(document.querySelector('input[type=date]')!, { target: { value: '2026-12-28' } })
  await waitFor(() => expect(screen.queryByLabelText('รถของเที่ยว T1')).toBeNull())
  fireEvent.click(await screen.findByRole('button', { name: 'นำเข้าเที่ยวนี้' }))
  await waitFor(() => expect(importTrip).toHaveBeenCalledWith('x', expect.anything(), undefined))
})

it('ทะเบียนในช่องคนขับ ให้เลือกคนเอง ไม่ชวนเพิ่มเป็นคนใหม่', async () => {
  show('4ฒญ9851', ['4ฒญ9851'])
  await screen.findByRole('button', { name: 'สั่งงานเที่ยวนี้' })
  expect(screen.queryByText(/เป็นคนใหม่/)).toBeNull()
})

it('กติกาข้อความที่ไม่ใช่ทะเบียน', () => {
  const cars = [{ plate_no: 'รถตู้บริษัท' }]
  expect(needsVehiclePick('รถตู้บริษัท', cars)).toBe(false)
  expect(needsVehiclePick('9กก1234', cars)).toBe(false)
  expect(needsVehiclePick(null, cars)).toBe(true)
  expect(needsVehiclePick('สมชาย', null)).toBe(false)
})
