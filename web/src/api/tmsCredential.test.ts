import { describe, expect, it } from 'vitest'
import { credentialStatusText, runResultText, validateCredentialInput, type TmsCredentialStatus } from './tmsCredential'

const fmt = (iso: string): string => `<${iso}>`
const base: TmsCredentialStatus = {
  configured: true, setByName: 'สมหญิง', setAt: 'T1', clearedAt: null,
  lastRunStartedAt: null, lastRunOk: null, lastRunError: null,
}

describe('validateCredentialInput', () => {
  it('rejects empty and over-long values', () => {
    expect(validateCredentialInput('', 'x')).toMatch(/ชื่อผู้ใช้/)
    expect(validateCredentialInput('  ', 'x')).toMatch(/ชื่อผู้ใช้/)
    expect(validateCredentialInput('u', '')).toMatch(/รหัสผ่าน/)
    expect(validateCredentialInput('u'.repeat(129), 'x')).toMatch(/ยาว/)
    expect(validateCredentialInput('u', 'p'.repeat(257))).toMatch(/ยาว/)
  })
  it('accepts normal input and keeps spaces in password', () => {
    expect(validateCredentialInput('user', ' p w ')).toBeNull()
  })
})

describe('status text', () => {
  it('configured shows who and when', () => {
    expect(credentialStatusText(base, fmt)).toBe('ตั้งไว้แล้ว โดย สมหญิง เมื่อ <T1>')
  })
  it('not configured', () => {
    expect(credentialStatusText({ ...base, configured: false }, fmt)).toBe('ยังไม่ได้ตั้งรหัส')
    expect(credentialStatusText({ ...base, configured: false, clearedAt: 'T2' }, fmt)).toContain('ล้างเมื่อ <T2>')
  })
  it('run result: none / ok / known error / unknown error', () => {
    expect(runResultText(base, fmt)).toBe('ยังไม่มีรอบดึงอัตโนมัติ')
    expect(runResultText({ ...base, lastRunStartedAt: 'T3', lastRunOk: true }, fmt)).toBe('รอบล่าสุด <T3> — สำเร็จ')
    expect(runResultText({ ...base, lastRunStartedAt: 'T3', lastRunOk: false, lastRunError: 'tms_login_failed' }, fmt)).toContain('ล็อกอิน TMS ไม่สำเร็จ')
    expect(runResultText({ ...base, lastRunStartedAt: 'T3', lastRunOk: false, lastRunError: 'weird' }, fmt)).toContain('weird')
  })
})

import { runIsStale } from './tmsCredential'
describe('runIsStale', () => {
  const now = Date.parse('2026-12-02T10:00:00Z')
  const s = { ...base, setAt: '2026-12-02T08:00:00Z' }
  it('warns only when configured and last run (or set time) older than 15 min', () => {
    expect(runIsStale({ ...s, lastRunStartedAt: '2026-12-02T09:50:00Z' }, now)).toBe(false)
    expect(runIsStale({ ...s, lastRunStartedAt: '2026-12-02T09:40:00Z' }, now)).toBe(true)
    expect(runIsStale({ ...s, lastRunStartedAt: null }, now)).toBe(true)
    expect(runIsStale({ ...s, configured: false }, now)).toBe(false)
    expect(runIsStale({ ...s, lastRunStartedAt: '2026-12-02T09:00:00Z', lastRunError: 'tms_login_failed' }, now)).toBe(false)
  })
  it('running label', () => {
    expect(runResultText({ ...s, lastRunStartedAt: 'T', lastRunOk: null, lastRunError: null }, fmt)).toContain('กำลังทำงาน')
  })
})
