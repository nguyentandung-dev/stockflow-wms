import { useSyncExternalStore } from 'react'
import { vi } from './vi'

export type Locale = 'en' | 'vi'
const storageKey = 'stockflow.language'
const workspaceKey = 'stockflow.workspace-language'
const listeners = new Set<() => void>()
const englishByVietnamese = new Map(Object.entries(vi).map(([english, vietnamese]) => [vietnamese, english]))
const canonicalEnglish = new Map(Object.keys(vi).map(english => [english.trim().toLowerCase(), english]))
export function readLocale(value: unknown): Locale { return value === 'vi' ? 'vi' : 'en' }
function initialLocale(): Locale {
  try { return readLocale(localStorage.getItem(storageKey)) } catch { return 'en' }
}
let locale: Locale = initialLocale()
let accountId: string | null = null
let workspaceLocale: Locale | null = null
let displayTimeZone: 'Asia/Ho_Chi_Minh' | 'UTC' = 'Asia/Ho_Chi_Minh'
export const browserLocale = initialLocale
export const getDisplayTimeZone = () => displayTimeZone
export function useDisplayTimeZone() {
  return useSyncExternalStore(callback => { listeners.add(callback); return () => { listeners.delete(callback) } }, getDisplayTimeZone, () => 'Asia/Ho_Chi_Minh' as const)
}
export function activateAccountPreferences(userId: string) {
  if (accountId === userId) return
  accountId = userId
  workspaceLocale = null
  try {
    const saved = sessionStorage.getItem(workspaceKey)
    if (saved === `${userId}:en`) workspaceLocale = 'en'
    else if (saved === `${userId}:vi`) workspaceLocale = 'vi'
    else sessionStorage.removeItem(workspaceKey)
  } catch { /* The current tab can still keep an in-memory choice. */ }
}
export function applyAccountPreferences(language: Locale | null, zone: 'Asia/Ho_Chi_Minh' | 'UTC' | null) {
  displayTimeZone = zone ?? 'Asia/Ho_Chi_Minh'
  publishLocale(workspaceLocale ?? language ?? browserLocale())
}
export function clearAccountPreferences() {
  accountId = null
  workspaceLocale = null
  try { sessionStorage.removeItem(workspaceKey) } catch { /* Optional tab preference. */ }
  displayTimeZone = 'Asia/Ho_Chi_Minh'
  publishLocale(browserLocale())
}
export function resetBrowserLocale() {
  try { localStorage.removeItem(storageKey) } catch { /* Optional browser preference. */ }
  if (!accountId) publishLocale('en')
}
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
  if (accountId) {
    workspaceLocale = value
    try { sessionStorage.setItem(workspaceKey, `${accountId}:${value}`) } catch { /* Keep the in-memory choice. */ }
  } else {
    try { localStorage.setItem(storageKey, value) } catch { /* Language still works without storage. */ }
  }
  publishLocale(value)
}
function publishLocale(value: Locale) {
  locale = readLocale(value)
  if (typeof document !== 'undefined') document.documentElement.lang = locale
  listeners.forEach(listener => listener())
}
if (typeof document !== 'undefined') document.documentElement.lang = locale
