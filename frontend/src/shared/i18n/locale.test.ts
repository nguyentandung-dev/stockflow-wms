/// <reference types="node" />
import { afterEach, describe, expect, it } from 'vitest'
import { readLocale, translate, setLocale, getLocale } from './locale'
import { vi } from './vi'
import { exactGrouped, businessTimestamp } from '../ui/value-presentation'
import { validateFilters } from '../../features/reporting/contracts'
import { definitions, payload } from '../../features/catalog/contracts'
import { execFileSync } from 'node:child_process'
import process from 'node:process'

afterEach(() => setLocale('en'))
describe('EN/VI catalog and fallback', () => {
  it('checks source coverage and interpolation parity in the existing CI unit stage', () => {
    expect(execFileSync(process.execPath, ['scripts/check-i18n.cjs'], { encoding: 'utf8' })).toContain('coverage and placeholders PASS')
  })
  it('allows only EN/VI with English as the default for invalid values', () => {
    expect(readLocale('vi')).toBe('vi')
    for (const value of [null, '', 'EN', 'fr', '<script>']) expect(readLocale(value)).toBe('en')
    setLocale('vi'); expect(getLocale()).toBe('vi')
  })
  it('translates messages, preserves whitespace and falls back to source English', () => {
    expect(translate('Password', 'vi')).toBe('Mật khẩu')
    expect(translate('Show password', 'vi')).toBe('Hiện mật khẩu')
    expect(translate('Unknown future message', 'vi')).toBe('Unknown future message')
    expect(translate('Password', 'en')).toBe('Password')
    expect(translate(' · ID ', 'vi')).toBe(' · ID ')
  })
  it('interpolates as plain text without interpreting markup or recursive placeholders', () => {
    const input = '<img src=x onerror=alert(1)>{1}'
    expect(translate('{0} - scroll horizontally for more columns', 'vi', { 0: input })).toBe(input + ' - cuộn ngang để xem thêm cột')
    expect(translate('Unknown {0}', 'vi')).toBe('Unknown {0}')
  })
  it('provides nonempty translations with identical interpolation parameters', () => {
    const parameters = (value: string) => [...value.matchAll(/\{(\d+)\}/g)].map(match => match[1]).sort()
    for (const [key, value] of Object.entries(vi)) {
      expect(value.trim(), key).not.toBe('')
      expect(parameters(value), key).toEqual(parameters(key))
    }
  })
  it('can redisplay a retained validation message after switching back to English', () => {
    const message = translate('Enter a value.', 'vi')
    expect(translate(message, 'en')).toBe('Enter a value.')
  })
})
describe('locale is presentation only', () => {
  it('groups arbitrary-precision values without numeric conversion or rounding', () => {
    const value = '-9223372036854775807.000001000000'
    expect(exactGrouped(value, 'en')).toBe('-9,223,372,036,854,775,807.000001000000')
    expect(exactGrouped(value, 'vi')).toBe('-9.223.372.036.854.775.807,000001000000')
    expect(exactGrouped('0.000000', 'vi')).toBe('0,000000')
  })
  it('keeps business dates and unknown values intact, preserving timestamp microseconds', () => {
    for (const language of ['en', 'vi'] as const) {
      expect(businessTimestamp('2026-12-13', language)).toBe('2026-12-13')
      expect(businessTimestamp('unknown', language)).toBe('unknown')
      expect(businessTimestamp('2026-12-12T20:01:02.123456Z', language)).toContain('03:01:02.123456')
      expect(businessTimestamp('2026-12-12T20:01:02.123456Z', language)).toContain('UTC+07 (Asia/Ho_Chi_Minh)')
      expect(businessTimestamp('2026-12-12T20:01:02.123456Z', language)).toContain('13/12/2026')
    }
  })
  it('preserves machine field names, IDs, enum values and business dates in Vietnamese', () => {
    setLocale('vi')
    const filters = { productId: '9223372036854775807', from: '2026-12-01', to: '2026-12-13', status: 'CONFIRMED' }
    expect(validateFilters('purchasing', filters)).toEqual(filters)
    expect(() => validateFilters('purchasing', { productId: 'invalid' })).toThrow()
    const form = new FormData(); form.set('code', 'Password'); form.set('name', 'Products')
    const result = payload('categories', definitions.categories.fields.filter(field => field.key !== 'parentId'), form, null)
    expect(result.body).toMatchObject({ code: 'Password', name: 'Products' })
    expect(result.errors).toEqual({})
  })
})
