import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Session } from '../auth/session'
import { applyAccountPreferences, browserLocale, clearAccountPreferences } from '../../shared/i18n/locale'
import { decodeProfile, type Profile } from './contracts'
import { ProfileContext } from './profile-context'

export function ProfileProvider({ session, children }: { session: Session; children: ReactNode }) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const userId = state.status === 'authenticated' ? state.user.id : null
  const [loaded, setLoaded] = useState<{ userId: string; profile: Profile } | null>(null)
  const [failed, setFailed] = useState(false)
  const [boundary, setBoundary] = useState(0)
  function accept(profile: Profile) {
    if (!userId) return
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
    return () => { unsubscribe() }
  }, [session])
  useEffect(() => {
    let current = true
    if (userId) {
      applyAccountPreferences(null, null)
      void session.api({ path: `/me/profile?browserLanguage=${browserLocale()}`, decode: decodeProfile })
        .then(profile => {
          if (!current) return
          setLoaded({ userId, profile }); setFailed(false)
          applyAccountPreferences(profile.overrides.language, profile.overrides.timeZone)
        }).catch(() => { if (current) setFailed(true) })
    } else clearAccountPreferences()
    return () => { current = false }
  }, [session, userId, boundary])
  return <ProfileContext.Provider value={{ profile: userId && loaded?.userId === userId ? loaded.profile : null, failed, accept, reload }}>{children}</ProfileContext.Provider>
}
