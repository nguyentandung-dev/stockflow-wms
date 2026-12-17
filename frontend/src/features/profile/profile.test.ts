import { afterEach, expect, it } from 'vitest'
import { parse } from 'lossless-json'
import { decodeProfile } from './contracts'
import { activateAccountPreferences, applyAccountPreferences, clearAccountPreferences, getDisplayTimeZone, getLocale, setLocale } from '../../shared/i18n/locale'
import { businessTimestamp } from '../../shared/ui/value-presentation'

afterEach(() => { clearAccountPreferences(); setLocale('en') })
it('distinguishes unset overrides from effective defaults and keeps exact versions', () => {
  const p = decodeProfile(parse('{"version":9007199254740993,"overrides":{"displayName":null,"language":null,"timeZone":null},"effective":{"displayName":"Synthetic","language":"en","timeZone":"Asia/Ho_Chi_Minh"}}'))
  expect(p.version).toBe('9007199254740993')
  expect(p.overrides.language).toBeNull()
  expect(p.effective.language).toBe('en')
  expect(() => decodeProfile({ ...p, version: 1 })).toThrow()
  expect(() => decodeProfile(parse('{"version":0,"overrides":{},"effective":{}}'))).toThrow()
})
it('keeps workspace language separate from account defaults', () => {
  activateAccountPreferences('1')
  applyAccountPreferences('vi', 'UTC')
  expect(getLocale()).toBe('vi'); expect(getDisplayTimeZone()).toBe('UTC')
  setLocale('en'); expect(getLocale()).toBe('en')
  applyAccountPreferences('vi', 'UTC')
  expect(getLocale()).toBe('en')
  clearAccountPreferences(); expect(getDisplayTimeZone()).toBe('Asia/Ho_Chi_Minh')
})
it('changes timestamp display only and preserves business dates and fractional digits', () => {
  for (const language of ['en', 'vi'] as const) {
    for (const zone of ['UTC', 'Asia/Ho_Chi_Minh'] as const) expect(businessTimestamp('2026-12-12', language, zone)).toBe('2026-12-12')
    expect(businessTimestamp('2026-12-12T20:01:02.123456Z', language, 'UTC')).toContain('20:01:02.123456')
    expect(businessTimestamp('2026-12-12T20:01:02.123456Z', language, 'Asia/Ho_Chi_Minh')).toContain('03:01:02.123456')
  }
})
