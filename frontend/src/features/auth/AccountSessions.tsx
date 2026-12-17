import { useState } from 'react'
import { useAuth } from './auth-context'
import { t, useLocale } from '../../shared/i18n/locale'
import { Button } from '../../shared/ui/controls'
import { decodeSessions, type OwnSession } from './contracts'

export function AccountSessions({ onCountChange }: { onCountChange: (count: number) => void }) {
  const locale = useLocale()
  const { session } = useAuth()
  const [rows, setRows] = useState<OwnSession[]>()
  const [selected, setSelected] = useState<OwnSession>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const read = () => session.api({ path: '/me/sessions', decode: decodeSessions })

  async function refreshRows() {
    const next = await read()
    setRows(next)
    onCountChange(next.length)
  }

  async function load() {
    setBusy(true)
    setError('')
    try { await refreshRows() } catch { setError('Sessions could not be loaded.') }
    finally { setBusy(false) }
  }

  async function revoke(row: OwnSession) {
    setBusy(true)
    setError('')
    try {
      if (row.current) await session.logout()
      else {
        await session.api({ path: `/me/sessions/${row.id}`, method: 'DELETE', decode: () => undefined })
        await refreshRows()
      }
      setSelected(undefined)
    } catch { setError('Session sign-out could not be confirmed.') }
    finally { setBusy(false) }
  }

  return <section aria-label={t('Active sessions')} aria-busy={busy}>
    <h3>{t('Active sessions')}</h3>
    <Button className="secondary" disabled={busy} onClick={() => void load()}>{t('Load active sessions')}</Button>
    {error && <p role="alert">{t(error)}</p>}
    {rows && <ul>{rows.map(row => <li key={row.id}>
      <p>{row.current ? t('Current session') : t('Other session')}</p>
      <p>{t('Started {0}', {0: format.format(new Date(row.startedAt))})}</p>
      <p>{t('Last refreshed {0}', {0: format.format(new Date(row.lastActiveAt))})}</p>
      {selected?.id === row.id ? <>
        <Button className="secondary" disabled={busy} onClick={() => void revoke(row)}>{t('Confirm session sign-out')}</Button>
        <Button className="secondary" disabled={busy} onClick={() => setSelected(undefined)}>{t('Cancel')}</Button>
      </> : <Button className="secondary" disabled={busy} onClick={() => setSelected(row)}>{t('Sign out this session')}</Button>}
    </li>)}</ul>}
  </section>
}
