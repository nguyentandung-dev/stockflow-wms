import { useLocation, useSearchParams } from 'react-router'
import { useLocale } from '../shared/i18n/locale'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { CurrentUser } from '../features/auth/contracts'
import { useAuth } from '../features/auth/auth-context'
import { decodeWarehousePage, eligibleScope, WarehouseContext, warehouseQueryKey, type Warehouse } from './warehouse-scope'

type Result = { status: 'loading' | 'ready' | 'error' | 'unavailable'; options: Warehouse[] }

export function WarehouseProvider({ user, allowAll, children }: { user: CurrentUser; allowAll: boolean; children: ReactNode }) {
  useLocale()

  const { session } = useAuth()
  const generation = useId()
  const discover = user.permissions.includes('WAREHOUSE_READ') &&
    (user.warehouseScope.globalAccess || user.warehouseScope.warehouseIds.length > 0)
  const [result, setResult] = useState<Result>({ status: 'loading', options: [] })
  const storageKey = 'stockflow.warehouse.' + user.id
  const { pathname } = useLocation()
  const [params, setParams] = useSearchParams()
  const explicit = pathname === '/workspace/locations' ? params.get('warehouse') : null
  const [selection, select] = useState(() => {
    try { return sessionStorage.getItem(storageKey) ?? '' } catch { return '' }
  })
  const [attempt, refresh] = useState(0)
  const [revision, revise] = useState(0)
  const scopedRequests = useRef(new AbortController())

  function invalidate() {
    scopedRequests.current.abort()
    scopedRequests.current = new AbortController()
    revise(value => value + 1)
  }

  useEffect(() => {
    const pending = new AbortController()
    const scope = scopedRequests
    const unsubscribe = session.onSensitiveChange(() => {
      pending.abort()
      scope.current.abort()
    })
    if (discover) {
      async function load() {
        const available = new Map<string, Warehouse>()
        try {
          for (let page = 0; ; page++) {
            const reply = await session.api({
              path: `/warehouses?status=ACTIVE&size=100&sort=id,asc&page=${page}`,
              signal: pending.signal, decode: value => decodeWarehousePage(value, user),
            })
            for (const item of reply.warehouses) available.set(item.id, item)
            if (BigInt(page + 1) * 100n >= reply.total) break
          }
          if (!pending.signal.aborted) setResult({ status: 'ready', options: [...available.values()] })
        } catch {
          if (!pending.signal.aborted) setResult({ status: 'error', options: [] })
        }
      }
      void load()
    }
    return () => { pending.abort(); scope.current.abort(); scope.current = new AbortController(); unsubscribe() }
  }, [attempt, discover, session, user])

  const status = discover ? result.status : user.permissions.includes('WAREHOUSE_READ') ? 'ready' : 'unavailable'
  const candidate = explicit ?? selection
  const current = status === 'ready' && eligibleScope(candidate, result.options, allowAll) ? candidate : ''
  useEffect(() => {
    if (status !== 'ready') return
    try {
      if (eligibleScope(selection, result.options, true)) sessionStorage.setItem(storageKey, selection)
      else sessionStorage.removeItem(storageKey)
    } catch { /* Storage may be disabled. Keep the in-memory choice. */ }
  }, [selection, result.options, status, storageKey])
  return <WarehouseContext.Provider value={{
    options: result.options, status, selection: current,
    choose(value, allowAll) {
      if (value === current || (value && !eligibleScope(value, result.options, allowAll))) return
      invalidate()
      if (explicit !== null) {
        const next = new URLSearchParams(params)
        next.delete('warehouse')
        next.delete('id')
        setParams(next, { replace: true })
      }
      select(value)
    },
    retry() {
      invalidate()
      setResult({ status: 'loading', options: [] })
      refresh(value => value + 1)
    },
    query(resource) {
      return current ? { key: warehouseQueryKey(user.id + generation, current, revision, resource), signal: scopedRequests.current.signal } : null
    },
  }}>{children}</WarehouseContext.Provider>
}
