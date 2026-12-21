import { t } from '../../shared/i18n/locale'
import { useEffect, useEffectEvent, useState } from 'react'
import { ApiError } from '../../shared/api/client'
import { useAuth } from '../auth/auth-context'
import type { Path } from './contracts'
import {sharedRead} from '../../shared/api/inflight'
import {useInitialPageRead} from '../../app/page-load'

type Result<T> = { path: Path; key: string; data?: T; error?: unknown }

export function useCatalogRead<T>(path: Path | null, revision: number, decode: (value: unknown) => T, keepSamePath = false, deduplicate = false) {
  const { session } = useAuth()
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<Result<T>>()
  const decodeResponse = useEffectEvent(decode)
  const key = JSON.stringify([path, revision, retry])
  useInitialPageRead(!deduplicate && path !== null && result?.key !== key)
  useEffect(() => {
    if (!path) return
    const pending = new AbortController()
    const unsubscribe = session.onSensitiveChange(() => pending.abort())
    const shared=deduplicate?sharedRead(session,path):null
    const response=shared?shared.promise.then(value=>decodeResponse(value)):session.api({ path, signal: pending.signal, decode: decodeResponse })
    void response.then(
      data => { if (!pending.signal.aborted) setResult({ path, key, data }) },
      error => { if (!pending.signal.aborted) setResult({ path, key, error }) },
    )
    return () => { pending.abort(); unsubscribe(); shared?.release() }
  }, [session, path, key, deduplicate])
  return { data: result?.key === key || keepSamePath && result?.path === path ? result?.data : undefined,
    error: result?.key === key ? result?.error : undefined,
    refresh: () => setRetry(value => value + 1) }
}

export function catalogMessage(error: unknown, write = false) {
  const status = error instanceof ApiError ? error.status : 0
  if (status === 400) return t("Check the field values and filters. The server rejected this request.")
  if (status === 403) return t("Your current permissions do not allow this action.")
  if (status === 401) return t("Your session could not authorize this request.")
  if (status === 404) return t("The requested record is unavailable.")
  if (status === 409) return t("The record may have changed, or a duplicate or dependency blocked the request. Review the current record before retrying.")
  if (status === 422) return t("A catalog rule rejected the request. Check the selected records, hierarchy or lifecycle status.")
  return write ? t("The result could not be confirmed. Reload the record before attempting another write.") : t("Catalog data could not be loaded.")
}
