import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Session } from '../auth/session'
import { activateAccountPreferences, applyAccountPreferences, browserLocale, clearAccountPreferences } from '../../shared/i18n/locale'
import { decodeProfile, type Profile } from './contracts'
import { ProfileContext } from './profile-context'

export function ProfileProvider({ session, children }: { session: Session; children: ReactNode }) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const userId = state.status === 'authenticated' ? state.user.id : null
  const [loaded, setLoaded] = useState<{ userId: string; profile: Profile } | null>(null)
  const [failed, setFailed] = useState(false)
  const [readyFor, setReadyFor] = useState<string | null>(null)
  const [boundary, setBoundary] = useState(0)
  function accept(profile: Profile) {
    const current = session.getSnapshot()
    if (!userId || current.status !== 'authenticated' || current.user.id !== userId) return
    setLoaded({ userId, profile })
    applyAccountPreferences(profile.overrides.language, profile.overrides.timeZone)
  }
  async function reload() {
    const profile = await session.api({ path: `/me/profile?browserLanguage=${browserLocale()}`, decode: decodeProfile })
    accept(profile)
    setFailed(false)
    return profile
  }
  useEffect(() => {
    const unsubscribe = session.onSensitiveChange(() => { setLoaded(null); setFailed(false); setBoundary(value => value + 1) })
    const syncAccount = () => {
      const current = session.getSnapshot()
      if (current.status === 'authenticated') activateAccountPreferences(current.user.id)
      else if (current.status !== 'checking') {
        clearAccountPreferences()
        setReadyFor(null)
      }
    }
    const unsubscribeSession = session.subscribe(syncAccount)
    syncAccount()
    return () => { unsubscribeSession(); unsubscribe() }
  }, [session])
  useEffect(() => {
    if (!userId) return
    let current = true
    const invalidate = () => { current = false }
    const unsubscribe = session.onSensitiveChange(invalidate)
    void session.api({ path: `/me/profile?browserLanguage=${browserLocale()}`, decode: decodeProfile })
      .then(profile => {
        if (!current) return
        applyAccountPreferences(profile.overrides.language, profile.overrides.timeZone)
        setLoaded({ userId, profile })
        setFailed(false)
      }).catch(() => {
        if (!current) return
        applyAccountPreferences(null, null)
        setFailed(true)
      }).finally(() => { if (current) setReadyFor(userId) })
    return () => { invalidate(); unsubscribe() }
  }, [session, userId, boundary])
  return <ProfileContext.Provider value={{ profile: userId && loaded?.userId === userId ? loaded.profile : null, failed, ready: userId !== null && readyFor === userId, accept, reload }}>{children}</ProfileContext.Provider>
}
