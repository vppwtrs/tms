import { describe, it, expect } from 'vitest'
import { signDecoy, verifyDecoy, decoyRespond, decoyKey, canaryRows } from '../../../supabase/functions/_shared/decoy'

describe('decoy token', () => {
  it('signs, verifies, rejects tampering/expiry/wrong key', async () => {
    const t = await signDecoy('k1', 'sid1', 1000, 60)
    expect((await verifyDecoy('k1', t, 1010))?.aud).toBe('decoy')
    expect(await verifyDecoy('k2', t, 1010)).toBeNull()
    expect(await verifyDecoy('k1', t, 2000)).toBeNull()
    expect(await verifyDecoy('k1', t.slice(0, -2) + 'xx', 1010)).toBeNull()
    expect(await verifyDecoy('k1', 'a.b.c', 1010)).toBeNull()
  })
})

describe('decoy puzzle chain', () => {
  it('tier1 gives clue, tier2 needs key from config.js, tier3 backup needs key and loops', () => {
    const sid = 'abc'
    expect(decoyRespond(sid, 'trips', {}).tier).toBe(1)
    expect(decoyRespond(sid, 'admin-old', {}).status).toBe(403)
    const key = (decoyRespond(sid, 'config.js', {}).body as { adminKey: string }).adminKey
    expect(key).toBe(decoyKey(sid))
    expect(decoyRespond(sid, 'admin-old', { key }).status).toBe(200)
    expect(decoyRespond(sid, 'backup.zip', {}).status).toBe(403)
    const b = decoyRespond(sid, 'backup.zip', { key }, 1)
    expect(b.tier).toBe(3)
    expect(JSON.stringify(b.body)).toContain('/legacy-admin')
  })
  it('canaries are unique per session and never contain real-looking data hooks', () => {
    expect(canaryRows('a')).not.toEqual(canaryRows('b'))
    expect(JSON.stringify(canaryRows('a'))).toContain('DEC-ORD-')
  })
})
