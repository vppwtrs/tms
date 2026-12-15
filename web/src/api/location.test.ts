import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearCachedFix, getHere, setCachedFix } from './location'

function mockGeo(ok = true) {
  const getCurrentPosition = vi.fn((s: PositionCallback, e: PositionErrorCallback, _o?: PositionOptions) =>
    ok
      ? s({ coords: { latitude: 1, longitude: 2, accuracy: 5 } } as GeolocationPosition)
      : e({ code: 1 } as GeolocationPositionError),
  )
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true })
  return getCurrentPosition
}

describe('getHere', () => {
  beforeEach(() => { clearCachedFix(); vi.useRealTimers() })

  it('returns fresh cached fix without asking GPS', async () => {
    const g = mockGeo()
    setCachedFix({ lat: 9, lng: 8, accuracy: 3 })
    expect(await getHere()).toEqual({ lat: 9, lng: 8, accuracy: 3 })
    expect(g).not.toHaveBeenCalled()
  })
  it('asks GPS when cache is stale', async () => {
    const g = mockGeo()
    setCachedFix({ lat: 9, lng: 8, accuracy: 3 }, Date.now() - 31_000)
    expect(await getHere()).toEqual({ lat: 1, lng: 2, accuracy: 5 })
    expect(g).toHaveBeenCalledTimes(1)
    expect(g.mock.calls[0]?.[2]).toMatchObject({ enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 })
  })
  it('null when denied', async () => {
    mockGeo(false)
    expect(await getHere()).toBeNull()
  })
})
