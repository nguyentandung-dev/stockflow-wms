import { useSyncExternalStore } from 'react'
import { vi } from './vi'

export type Locale = 'en' | 'vi'
const storageKey = 'stockflow.language'
const listeners = new Set<() => void>()
const englishByVietnamese = new Map(Object.entries(vi).map(([english, vietnamese]) => [vietnamese, english]))
const canonicalEnglish = new Map(Object.keys(vi).map(english => [english.trim().toLowerCase(), english]))
export function readLocale(value: unknown): Locale { return value === 'vi' ? 'vi' : 'en' }
function initialLocale(): Locale {
  try { return readLocale(localStorage.getItem(storageKey)) } catch { return 'en' }
}
let locale: Locale = initialLocale()
export const getLocale = () => locale
export function useLocale() {
  return useSyncExternalStore(callback => { listeners.add(callback); return () => { listeners.delete(callback) } }, getLocale, () => 'en' as Locale)
}
export function translate(message: string, language: Locale, values: Record<string, unknown> = {}): string {
  const source = englishByVietnamese.get(message) ?? message
  const key = Object.hasOwn(vi, source) ? source : canonicalEnglish.get(source.trim().toLowerCase())
  const translated = language === 'vi' && key ? source.match(/^\s*/)?.[0] + vi[key].trim() + (source.match(/\s*$/)?.[0] ?? '') : source
  return translated.replace(/\{(\d+)\}/g, (placeholder, key: string) => Object.hasOwn(values, key) ? String(values[key]) : placeholder)
}
export function t(message: string, values?: Record<string, unknown>): string { return translate(message, locale, values) }
export function setLocale(value: Locale) {
  locale = readLocale(value)
  if (typeof document !== 'undefined') document.documentElement.lang = locale
  try { localStorage.setItem(storageKey, locale) } catch { /* Language still works without storage. */ }
  listeners.forEach(listener => listener())
}
if (typeof document !== 'undefined') document.documentElement.lang = locale
