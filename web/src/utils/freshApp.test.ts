import { describe, expect, it } from 'vitest'
import { entryOf, isStaleError, mayReload } from './freshApp'

describe('freshApp', () => {
  it('อ่านชื่อไฟล์หลักจากหน้าเว็บ', () => {
    expect(entryOf('<script type="module" src="/tms/assets/index-9wc_n-T8.js"></script>')).toBe('assets/index-9wc_n-T8.js')
    expect(entryOf('<script src="/src/main.tsx"></script>')).toBeNull()
  })
  it('แยกไฟล์หายออกจาก error อื่น', () => {
    expect(isStaleError(new TypeError('Failed to fetch dynamically imported module: x'))).toBe(true)
    expect(isStaleError(new TypeError('error loading dynamically imported module: x'))).toBe(true)
    expect(isStaleError(new TypeError('Importing a module script failed.'))).toBe(true)
    expect(isStaleError(new TypeError('Failed to fetch'))).toBe(false)
  })
  it('โหลดซ้ำเองได้นาทีละครั้ง', () => {
    expect(mayReload(null, 1_000_000)).toBe(true)
    expect(mayReload('990000', 1_000_000)).toBe(false)
    expect(mayReload('900000', 1_000_000)).toBe(true)
  })
})
