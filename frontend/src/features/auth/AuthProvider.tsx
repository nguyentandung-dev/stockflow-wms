import { useEffect, type ReactNode } from 'react'
import { AuthContext } from './auth-context'
import type { Session } from './session'
import { ProfileProvider } from '../profile/ProfileProvider'

export function AuthProvider({ session, children }: { session: Session; children: ReactNode }) {
  useEffect(() => {
    session.start()
    const recheck = () => { void session.refreshIdentity() }
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [session])
  return <AuthContext.Provider value={session}><ProfileProvider session={session}>{children}</ProfileProvider></AuthContext.Provider>
}
