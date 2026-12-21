import { createContext, useContext, useLayoutEffect } from 'react'

export const PageLoadContext = createContext<(() => (() => void) | undefined) | null>(null)

// Release the page's pending read on success, failure, cancellation or unmount.
export function useInitialPageRead(pending: boolean) {
  const register = useContext(PageLoadContext)
  useLayoutEffect(() => pending ? register?.() : undefined, [pending, register])
}
