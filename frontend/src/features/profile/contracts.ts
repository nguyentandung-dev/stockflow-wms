import { LosslessNumber } from 'lossless-json'
import { int64 } from '../../shared/api/numbers'

export type Overrides = { displayName: string | null; language: 'en' | 'vi' | null; timeZone: 'Asia/Ho_Chi_Minh' | 'UTC' | null }
export type Profile = { version: string; overrides: Overrides; effective: { displayName: string; language: 'en' | 'vi'; timeZone: 'Asia/Ho_Chi_Minh' | 'UTC' } }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid profile')
  return value as Record<string, unknown>
}
function fields(value: unknown, nullable: boolean): Overrides {
  const v = object(value)
  if (!(nullable && v.displayName === null) && (typeof v.displayName !== 'string' || v.displayName.length > 80)) throw new TypeError('Invalid name')
  if (!(nullable && v.language === null) && v.language !== 'en' && v.language !== 'vi') throw new TypeError('Invalid language')
  if (!(nullable && v.timeZone === null) && v.timeZone !== 'UTC' && v.timeZone !== 'Asia/Ho_Chi_Minh') throw new TypeError('Invalid timezone')
  return { displayName: v.displayName, language: v.language, timeZone: v.timeZone } as Overrides
}
export function decodeProfile(value: unknown): Profile {
  const v = object(value)
  if (!(v.version instanceof LosslessNumber) || BigInt(int64(v.version.value).value) < 0n) throw new TypeError('Invalid version')
  return { version: v.version.value, overrides: fields(v.overrides, true), effective: fields(v.effective, false) as Profile['effective'] }
}
