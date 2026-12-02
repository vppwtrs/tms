import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TmsOrdersSection } from './TmsOrdersSection'
import { ToastProvider } from '../context/ToastContext'
import { getTmsPullStatus, type TmsPullStatus } from '../api/tmsPullStatus'
import { runErrorLabel } from '../api/tmsCredential'
import { listWarehouses, pullRecentTrips, pullTrips, tmsBoard, pullCoverage } from '../api/tmsPull'

vi.mock('../api/tmsPullStatus', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/tmsPullStatus')>()),
  getTmsPullStatus: vi.fn(),
}))
/* แผงลิ้นชักเรียก useCloudAuth ต้องมี provider จริง — เทสนี้ไม่ทดสอบสิทธิ์ จึงให้ไม่มีสิทธิ์ทุกอย่าง */
vi.mock('../context/CloudAuthContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../context/CloudAuthContext')>()),
  useCloudAuth: () => ({ can: () => false }),
}))
vi.mock('../api/tmsPull', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/tmsPull')>()),
  listWarehouses: vi.fn(),
  pullRecentTrips: vi.fn(),
  pullTrips: vi.fn(),
  tmsBoard: vi.fn(),
  pullCoverage: vi.fn(),
}))

/* 05:00Z = 12:00 เวลาไทย · รอบล่าสุดเริ่มต้นที่ 04:58Z = 11:58 ไทย */
const NOW = Date.parse('2026-12-02T05:00:00Z')
const MIN = 60_000
const NO_TMS = 'NO_TMS_SESSION: ยังไม่ได้เชื่อมกับ TMS'

function status(o: Partial<TmsPullStatus> = {}): TmsPullStatus {
  return { configured: true, lastRunAt: '2026-12-02T04:58:00Z', lastRunOk: true, jobsCount: 7, errorCode: null, ...o }
}
const bar = (): HTMLElement => document.querySelector('.tms-pullbar') as HTMLElement

function renderSection(open = false) {
  const onChanged = vi.fn()
  const utils = render(
    <ToastProvider>
      <TmsOrdersSection open={open} onOpenChange={vi.fn()} onPending={vi.fn()} onChanged={onChanged} />
    </ToastProvider>,
  )
  return { ...utils, onChanged }
}

beforeEach(() => {
  /* restoreMocks ไม่ล้าง calls — ไม่ล้างเอง เทสก่อนหน้านับรวมเข้ามา */
  vi.clearAllMocks()
  vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW })
  vi.mocked(listWarehouses).mockResolvedValue([{ code: 'WH1' } as never])
  vi.mocked(tmsBoard).mockResolvedValue(null as never)
  vi.mocked(pullCoverage).mockResolvedValue(null as never)
  vi.mocked(pullRecentTrips).mockRejectedValue(new Error(NO_TMS))
  vi.mocked(pullTrips).mockRejectedValue(new Error(NO_TMS))
  vi.mocked(getTmsPullStatus).mockResolvedValue(status())
})

afterEach(() => {
  vi.useRealTimers()
})

describe('TmsOrdersSection pull status banner (server mode)', () => {
  it('(a) configured + ok recent -> green, Bangkok HH:MM and job count', async () => {
    renderSection()
    await waitFor(() => expect(bar().className).toContain('is-ok'))
    expect(bar().textContent).toContain('ดึงอัตโนมัติทุก 5 นาที · ล่าสุด 11:58 (7 งาน)')
    expect(bar().className).not.toContain('is-error')
    expect(bar().getAttribute('role')).toBeNull()
    expect(bar().querySelector('.tms-pulldot')?.className).toContain('is-ok')
  })

  it('(b) last_run_ok=false -> red with Thai reason', async () => {
    vi.mocked(getTmsPullStatus).mockResolvedValue(status({ lastRunOk: false, errorCode: 'tms_login_failed' }))
    renderSection()
    await waitFor(() => expect(bar().className).toContain('is-error'))
    expect(bar().textContent).toContain(`ดึงอัตโนมัติล้มเหลว (11:58): ${runErrorLabel('tms_login_failed')}`)
    expect(bar().className).not.toContain('is-ok')
    expect(bar().getAttribute('role')).toBe('alert')
  })

  it('(c) last run older than 15 min -> red stale', async () => {
    vi.mocked(getTmsPullStatus).mockResolvedValue(status({ lastRunAt: '2026-12-02T04:40:00Z' }))
    renderSection()
    await waitFor(() => expect(bar().className).toContain('is-error'))
    expect(bar().textContent).toContain('ดึงอัตโนมัติเงียบเกิน 15 นาที (ล่าสุด 11:40)')
    expect(bar().getAttribute('role')).toBe('alert')
  })

  it('(c2) run 14.5 min old still green (boundary)', async () => {
    vi.mocked(getTmsPullStatus).mockResolvedValue(status({ lastRunAt: '2026-12-02T04:45:30Z' }))
    renderSection()
    await waitFor(() => expect(bar().className).toContain('is-ok'))
    expect(bar().textContent).toContain('ล่าสุด 11:45')
  })

  it('(e) NO_TMS_SESSION hidden from main banner, shown near range pull and in drawer', async () => {
    renderSection(true)
    await waitFor(() => expect(bar().className).toContain('is-ok'))
    fireEvent.click(within(bar()).getByRole('button', { name: 'รายละเอียด' }))
    const rangeBtn = (await screen.findByRole('button', { name: /ดึง Trip ช่วง/ })) as HTMLButtonElement
    await waitFor(() => expect(rangeBtn.disabled).toBe(false))
    fireEvent.click(rangeBtn)
    await waitFor(() => expect(screen.getByText(/ต้องเข้าสู่ระบบ TMS ใหม่หนึ่งครั้ง/)).toBeTruthy())
    expect(screen.getByText(/ต้องใช้บัญชี TMS ของคุณเอง/)).toBeTruthy()
    expect(bar().className).toContain('is-ok')
    expect(bar().textContent).not.toContain('ยังไม่ได้เชื่อมกับ TMS')
    expect(bar().textContent).toContain('ล่าสุด 11:58 (7 งาน)')
  })
})

describe('TmsOrdersSection pull status banner (not configured / fallback)', () => {
  it('(d) not configured -> old banner with NO_TMS prompt and browser poll', async () => {
    vi.mocked(getTmsPullStatus).mockResolvedValue(status({ configured: false, lastRunAt: null, lastRunOk: null, jobsCount: null }))
    renderSection()
    await waitFor(() => expect(bar().textContent).toContain('ยังไม่ได้เชื่อมกับ TMS'))
    expect(bar().className).toContain('is-warn')
    expect(bar().className).not.toContain('is-ok')
    expect(bar().className).not.toContain('is-error')
    expect(bar().textContent).not.toContain('ดึงอัตโนมัติ')
    expect(bar().getAttribute('role')).toBe('alert')
    expect(vi.mocked(pullRecentTrips).mock.calls.length).toBeGreaterThanOrEqual(1)
  })

  it('(d2) status RPC error -> treated as not configured, browser poll runs', async () => {
    vi.mocked(getTmsPullStatus).mockRejectedValue(new Error('network'))
    renderSection()
    await waitFor(() => expect(vi.mocked(pullRecentTrips).mock.calls.length).toBeGreaterThanOrEqual(1))
    expect(bar().className).not.toContain('is-ok')
  })

  it('(f) browser per-user poll stops while server healthy; status still refreshed', async () => {
    renderSection()
    await waitFor(() => expect(bar().className).toContain('is-ok'))
    const statusBefore = vi.mocked(getTmsPullStatus).mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(16 * MIN) })
    expect(vi.mocked(pullRecentTrips)).not.toHaveBeenCalled()
    expect(vi.mocked(getTmsPullStatus).mock.calls.length).toBeGreaterThan(statusBefore + 10)
  })

  it('(f-ctrl) browser poll runs every 5 min when not configured (positive control)', async () => {
    vi.mocked(getTmsPullStatus).mockResolvedValue(status({ configured: false, lastRunAt: null, lastRunOk: null, jobsCount: null }))
    renderSection()
    await waitFor(() => expect(vi.mocked(pullRecentTrips).mock.calls.length).toBeGreaterThanOrEqual(1))
    const before = vi.mocked(pullRecentTrips).mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * MIN + 1000) })
    expect(vi.mocked(pullRecentTrips).mock.calls.length).toBeGreaterThan(before)
  })

  it('(f-unhealthy) browser poll resumes when server run failed', async () => {
    vi.mocked(getTmsPullStatus).mockResolvedValue(status({ lastRunOk: false, errorCode: 'tms_timeout' }))
    renderSection()
    await waitFor(() => expect(bar().className).toContain('is-error'))
    await waitFor(() => expect(vi.mocked(pullRecentTrips).mock.calls.length).toBeGreaterThanOrEqual(1))
    const before = vi.mocked(pullRecentTrips).mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * MIN + 1000) })
    expect(vi.mocked(pullRecentTrips).mock.calls.length).toBeGreaterThan(before)
  })

  it('(g) intervals cleared on unmount (no timers or polls after unmount)', async () => {
    vi.mocked(getTmsPullStatus).mockResolvedValue(status({ configured: false, lastRunAt: null, lastRunOk: null, jobsCount: null }))
    const setSpy = vi.spyOn(globalThis, 'setInterval')
    const clearSpy = vi.spyOn(globalThis, 'clearInterval')
    const { unmount } = renderSection()
    await waitFor(() => expect(vi.mocked(pullRecentTrips).mock.calls.length).toBeGreaterThanOrEqual(1))
    const created = setSpy.mock.results.map((r) => r.value)
    expect(created.length).toBeGreaterThanOrEqual(3)
    unmount()
    const cleared = clearSpy.mock.calls.map((c) => c[0])
    for (const id of created) expect(cleared).toContain(id)
    const statusBefore = vi.mocked(getTmsPullStatus).mock.calls.length
    const pollBefore = vi.mocked(pullRecentTrips).mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(16 * MIN) })
    expect(vi.mocked(getTmsPullStatus).mock.calls.length).toBe(statusBefore)
    expect(vi.mocked(pullRecentTrips).mock.calls.length).toBe(pollBefore)
  })
})
