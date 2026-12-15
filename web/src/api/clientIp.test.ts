import { describe, expect, it } from 'vitest'
import { clientIp } from '../../../supabase/functions/_shared/clientIp'

const h = (o: Record<string, string>) => new Headers(o)

describe('clientIp', () => {
  it('prefers cf-connecting-ip over spoofed XFF', () => {
    expect(clientIp(h({ 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': '6.6.6.6, 2.2.2.2' }))).toBe('1.1.1.1')
  })
  it('then x-real-ip', () => {
    expect(clientIp(h({ 'x-real-ip': '3.3.3.3', 'x-forwarded-for': '6.6.6.6' }))).toBe('3.3.3.3')
  })
  it('uses LAST x-forwarded-for entry, not the first', () => {
    expect(clientIp(h({ 'x-forwarded-for': '6.6.6.6, 7.7.7.7, 4.4.4.4' }))).toBe('4.4.4.4')
  })
  it('unknown when nothing', () => {
    expect(clientIp(h({}))).toBe('unknown')
  })
})
