import { describe, expect, it } from 'vitest'
import { pullBanner, serverPullHealthy, type TmsPullStatus } from './tmsPullStatus'

const NOW = Date.parse('2026-12-02T05:00:00Z')
const mk = (o: Partial<TmsPullStatus> = {}): TmsPullStatus => ({
  configured: true, lastRunAt: '2026-12-02T04:58:00Z', lastRunOk: true, jobsCount: 7, errorCode: null, ...o,
})

describe('pullBanner', () => {
  it('none when not configured or unknown', () => {
    expect(pullBanner(null, NOW).kind).toBe('none')
    expect(pullBanner(mk({ configured: false }), NOW).kind).toBe('none')
  })
  it('ok shows jobs count', () => {
    const b = pullBanner(mk(), NOW)
    expect(b.kind).toBe('ok')
    expect(b.text).toContain('ทุก 5 นาที')
    expect(b.text).toContain('(7 งาน)')
    expect(b.text).toContain('ล่าสุด 11:58')
  })
  it('running (ok null) within window stays ok', () => {
    expect(pullBanner(mk({ lastRunOk: null, jobsCount: null }), NOW).kind).toBe('ok')
  })
  it('failed run is red with Thai reason', () => {
    const b = pullBanner(mk({ lastRunOk: false, errorCode: 'tms_login_failed' }), NOW)
    expect(b.kind).toBe('bad')
    expect(b.text).toContain('ล็อกอิน TMS ไม่สำเร็จ')
  })
  it('stale > 15 min is red', () => {
    expect(pullBanner(mk({ lastRunAt: '2026-12-02T04:40:00Z' }), NOW).kind).toBe('bad')
  })
  it('configured but never ran is red', () => {
    expect(pullBanner(mk({ lastRunAt: null, lastRunOk: null }), NOW).kind).toBe('bad')
  })
})

describe('serverPullHealthy', () => {
  it('only when ok', () => {
    expect(serverPullHealthy(mk(), NOW)).toBe(true)
    expect(serverPullHealthy(mk({ lastRunOk: false }), NOW)).toBe(false)
    expect(serverPullHealthy(null, NOW)).toBe(false)
  })
})
