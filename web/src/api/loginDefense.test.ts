import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CONFIG, EMPTY_STATS, MemGate, computeScore, decide, defenseMode, ip24, mergeConfig, padMs, tarpitMs,
} from '../../../supabase/functions/_shared/loginDefense'

const cfg = DEFAULT_CONFIG
const on = { ...DEFAULT_CONFIG, decoy_enabled: true }
const sig = { honeytoken: false, honeypotFilled: false, ua: 'Mozilla/5.0 (iPhone)' }
const st = (o: Partial<typeof EMPTY_STATS>) => ({ ...EMPTY_STATS, ...o })

describe('score', () => {
  it('normal browser, no fails = 0', () => expect(computeScore(sig, EMPTY_STATS, cfg)).toBe(0))
  it('honeytoken +5, honeypot +3, bot ua +2', () => {
    expect(computeScore({ ...sig, honeytoken: true }, EMPTY_STATS, cfg)).toBe(5)
    expect(computeScore({ ...sig, honeypotFilled: true }, EMPTY_STATS, cfg)).toBe(3)
    expect(computeScore({ ...sig, ua: '' }, EMPTY_STATS, cfg)).toBe(2)
    expect(computeScore({ ...sig, ua: 'python-requests/2' }, EMPTY_STATS, cfg)).toBe(2)
  })
  it('+1 per 5 ip fails, spray +1, ip24 +2, capfails capped at 6', () => {
    expect(computeScore(sig, st({ ip_fails: 12 }), cfg)).toBe(2)
    expect(computeScore(sig, st({ ip_users: 6 }), cfg)).toBe(1)
    expect(computeScore(sig, st({ ip24_fails: 51 }), cfg)).toBe(2)
    expect(computeScore(sig, st({ cap_fails: 9 }), cfg)).toBe(6)
  })
})

describe('decide', () => {
  it('kill switch -> legacy', () => {
    expect(decide(sig, EMPTY_STATS, { ...cfg, defense_off: true }, false).route).toBe('legacy')
  })
  it('40 spoofed tries: blocked from the 31st fail', () => {
    expect(decide(sig, st({ ip_fails: 29 }), cfg, false).route).not.toBe('block')
    // 34 fake users from one IP (spray) with decoy OFF (default) -> 429
    expect(decide(sig, st({ ip_fails: 30, ip_users: 30 }), cfg, false).route).toBe('block')
  })
  it('trusted real driver is never decoyed/blocked/delayed, even after 8 attacker fails', () => {
    const d = decide(sig, st({ user_fails: 8, ip_fails: 40, ip_users: 9 }), on, true)
    expect(d.route).toBe('pass')
    expect(d.delayMs).toBe(0)
  })
  it('honeytoken goes to decoy even for trusted', () => {
    expect(decide({ ...sig, honeytoken: true }, EMPTY_STATS, on, true).route).toBe('decoy')
    expect(decide({ ...sig, honeytoken: true }, EMPTY_STATS, cfg, true).route).toBe('captcha')
  })
  it('untrusted user over soft limit -> captcha, not hard block', () => {
    expect(decide(sig, st({ user_fails: 8 }), cfg, false).route).toBe('captcha')
  })
  it('defense mode requires captcha for untrusted', () => {
    expect(decide(sig, st({ g_fails_1m: 150 }), cfg, false).route).toBe('captcha')
    expect(decide(sig, st({ g_fails_1m: 150 }), cfg, true).route).toBe('pass')
  })
})

describe('defenseMode', () => {
  it('on at G>100, off when calm', () => {
    expect(defenseMode(st({ g_fails_1m: 101 }), cfg)).toBe(true)
    expect(defenseMode(st({ def_on_30m: true, g_fails_1m: 50 }), cfg)).toBe(true)
    expect(defenseMode(st({ def_on_30m: true, g_fails_1m: 5 }), cfg)).toBe(false)
    expect(defenseMode(st({ honey_30m: 1 }), cfg)).toBe(true)
  })
})

describe('tarpit / pad / memgate / config', () => {
  it('delay 0,1,2,4,8 then capped 15', () => {
    const d = (s: number) => tarpitMs(s)(cfg)
    expect([0, 1, 2, 3, 4].map(d)).toEqual([0, 1000, 2000, 4000, 8000])
    expect(d(10)).toBe(15000)
  })
  it('pads to >=800ms', () => {
    expect(padMs(100, 800)).toBe(700)
    expect(padMs(900, 800)).toBe(0)
  })
  it('MemGate: 5/min/ip then block, resets after a minute', () => {
    let t = 0
    const g = new MemGate(5, () => t)
    expect([1, 2, 3, 4, 5, 6].map(() => g.allow('1.1.1.1'))).toEqual([true, true, true, true, true, false])
    expect(g.allow('2.2.2.2')).toBe(true)
    t = 61_000
    expect(g.allow('1.1.1.1')).toBe(true)
  })
  it('mergeConfig ignores unknown/wrongly typed keys', () => {
    const c = mergeConfig([{ key: 'ip_limit', value: 10 }, { key: 'tarpit_max_s', value: 'x' }, { key: 'zzz', value: 1 }])
    expect(c.ip_limit).toBe(10)
    expect(c.tarpit_max_s).toBe(15)
  })
  it('ip24', () => {
    expect(ip24('10.1.2.3')).toBe('10.1.2.0/24')
    expect(ip24('::1')).toBe('::1')
  })
})

describe('trust never hurts real drivers', () => {
  it('trusted + allowlisted-style pass under heavy attack on same IP', () => {
    const d = decide(sig, st({ ip_fails: 100, user_fails: 50, g_fails_1m: 500, ip_users: 40 }), on, true)
    expect(d).toMatchObject({ route: 'pass', score: 0, delayMs: 0 })
  })
})
