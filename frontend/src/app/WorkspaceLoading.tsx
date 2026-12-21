import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { t, useLocale } from '../shared/i18n/locale'
import { PageLoadContext } from './page-load'
import { useWarehouseScope } from './warehouse-scope'

export function WorkspaceLoadingBar() {
  useLocale()
  return <div className="workspace-loading-bar" role="progressbar" aria-label={t("Loading…")} />
}

export function WorkspacePage({ children }: { children: ReactNode }) {
  const { status } = useWarehouseScope()
  const [pending, setPending] = useState(0)
  const initializing = useRef(true)
  const register = useCallback(() => {
    if (!initializing.current) return
    setPending(count => count + 1)
    return () => setPending(count => count - 1)
  }, [])

  // Child layout effects register first, including pages gated by restored scope.
  // Further reads (filtering, paging, edits) stay local to their own controls.
  useLayoutEffect(() => {
    initializing.current = status === 'loading'
    return () => { initializing.current = true }
  }, [status])

  return <PageLoadContext.Provider value={register}>
    {(status === 'loading' || pending > 0) && <WorkspaceLoadingBar />}
    {children}
  </PageLoadContext.Provider>
}
