import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useBlocker } from 'react-router'
import { ApiError } from '../../shared/api/client'
import { int64 } from '../../shared/api/numbers'
import { browserLocale, resetBrowserLocale, t, useLocale } from '../../shared/i18n/locale'
import { useAuth } from '../auth/auth-context'
import { useProfile } from './profile-context'
import { decodeProfile, type Overrides, type Profile } from './contracts'
import { Button, Input, Select } from '../../shared/ui/controls'

export function ProfileForm({ onBlocked }: { onBlocked?: () => void }) {
  useLocale()
  const { profile, failed, reload } = useProfile()
  const [feedback, setFeedback] = useState('')
  if (!profile) return <section aria-label={t('Profile and preferences')}>
    <h2>{t('Profile and preferences')}</h2>
    <p role={failed ? 'alert' : 'status'}>{failed ? t('Preferences could not be loaded.') : t('Loading preferences…')}</p>
    {failed && <Button className="secondary" onClick={() => { void reload().catch(() => undefined) }}>{t('Reload preferences')}</Button>}
  </section>
  return <Editor key={profile.version} profile={profile} feedback={feedback} setFeedback={setFeedback} onBlocked={onBlocked} />
}

function Editor({ profile, feedback, setFeedback, onBlocked }: { profile: Profile; feedback: string; setFeedback: (value: string) => void; onBlocked?: () => void }) {
  const { session } = useAuth()
  const { accept, reload } = useProfile()
  const [draft, setDraft] = useState<Overrides>(profile.overrides)
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmReload, setConfirmReload] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const summary = useRef<HTMLParagraphElement>(null)
  const nameHelpId = useId()
  const dirty = JSON.stringify(draft) !== JSON.stringify(profile.overrides)
  const blocker = useBlocker(dirty || busy)
  useEffect(() => { if (blocker.state === "blocked") onBlocked?.() }, [blocker.state, onBlocked])
  useEffect(() => {
    if (!dirty && !busy) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy])
  async function write(reset: boolean) {
    if (busy || conflict) return
    setBusy(true); setError(''); setNotice(''); setFeedback('')
    try {
      const result = await session.api({ path: reset ? `/me/profile/reset?browserLanguage=${browserLocale()}` : `/me/profile?browserLanguage=${browserLocale()}`,
        method: reset ? 'POST' : 'PUT', body: reset ? { version: int64(profile.version) } : { ...draft, version: int64(profile.version) }, decode: decodeProfile })
      accept(result)
      setFeedback(reset ? 'Account preferences reset.' : 'Preferences saved.')
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) { setConflict(true); setError('Preferences changed elsewhere. Your edits are kept. Reload and review before saving.') }
      else setError('Preferences could not be saved. Your edits are kept.')
      requestAnimationFrame(() => summary.current?.focus())
    } finally { setBusy(false); setConfirmReset(false) }
  }
  async function discardAndReload() {
    setBusy(true)
    try { const latest = await reload(); setDraft(latest.overrides); setConflict(false); setError('') } catch { setError('Preferences could not be loaded.') }
    finally { setBusy(false); setConfirmReload(false) }
  }
  function submit(event: FormEvent) { event.preventDefault(); void write(false) }
  return <section aria-label={t('Profile and preferences')}>
    <h2>{t('Profile and preferences')}</h2>
    <p className="account-description">{t('Personalize your display. Account access and business dates stay unchanged.')}</p>
    <dl className="account-effective" aria-label={t('Effective preferences')}>
      <div><dt>{t('Display name in use')}</dt><dd>{profile.effective.displayName}</dd></div>
      <div><dt>{t('Effective language')}</dt><dd lang={profile.effective.language}>{profile.effective.language === 'vi' ? 'Tiếng Việt' : 'English'}</dd></div>
      <div><dt>{t('Effective display timezone')}</dt><dd>{profile.effective.timeZone === 'UTC' ? t('Universal time (UTC)') : t('Vietnam time (UTC+7)')}</dd></div>
    </dl>
    <form onSubmit={submit} aria-busy={busy}>
      <fieldset className="account-fields" disabled={busy || blocker.state === 'blocked'}>
        <div className="account-field-grid">
        <label className="account-field-wide">{t('Display name')}<Input aria-label={t('Display name')} aria-describedby={nameHelpId} autoComplete="nickname" maxLength={80} value={draft.displayName ?? ''}
          onChange={e => setDraft({ ...draft, displayName: e.target.value || null })} /><small id={nameHelpId}>{t('Optional. Your username stays unchanged.')}</small></label>
        <label>{t('Account language')}<Select aria-label={t('Account language')} value={draft.language ?? ''} onChange={e => setDraft({ ...draft, language: (e.target.value || null) as Overrides['language'] })}>
          <option value="">{t('Follow browser choice')}</option><option value="en" lang="en">English</option><option value="vi" lang="vi">Tiếng Việt</option>
        </Select></label>
        <label>{t('Display timezone')}<Select aria-label={t('Display timezone')} value={draft.timeZone ?? ''} onChange={e => setDraft({ ...draft, timeZone: (e.target.value || null) as Overrides['timeZone'] })}>
          <option value="">{t('Default: Vietnam time (UTC+7)')}</option><option value="Asia/Ho_Chi_Minh">{t('Vietnam time (UTC+7)')}</option><option value="UTC">{t('Universal time (UTC)')}</option>
        </Select></label>
        </div>
        {error && <p ref={summary} tabIndex={-1} role="alert" className="notice">{t(error)}</p>}
        {!error && (notice || feedback) && <p role="status" className="account-feedback">{t(notice || feedback)}</p>}
        <div className="account-actions">
          <Button type="submit" disabled={conflict}>{busy ? t('Saving…') : t('Save preferences')}</Button>
          {(conflict || error === 'Preferences could not be loaded.') && <Button className="secondary" onClick={() => setConfirmReload(true)}>{t('Reload preferences')}</Button>}
        </div>
        <div className="account-reset-actions">
          <div><Button className="secondary" disabled={conflict} onClick={() => setConfirmReset(true)}>{t('Reset account preferences')}</Button><small>{t('Clears your saved name, language and timezone.')}</small></div>
          <div><Button className="secondary" onClick={() => { resetBrowserLocale(); if (profile.overrides.language === null) accept({ ...profile, effective: { ...profile.effective, language: browserLocale() } }); setNotice('Browser language choice cleared. It applies after logout or when account language follows the browser.') }}>{t('Reset browser language')}</Button><small>{t('Only this browser. Saved account preferences stay unchanged.')}</small></div>
        </div>
      </fieldset>
    </form>
    {confirmReset && <div className="account-confirm notice" role="group" aria-label={t('Reset account preferences')}><p>{t('Clear saved preferences and discard current edits?')}</p><div className="account-actions">
      <Button className="secondary" disabled={busy} onClick={() => void write(true)}>{t('Confirm reset')}</Button><Button className="secondary" disabled={busy} onClick={() => setConfirmReset(false)}>{t('Keep editing')}</Button></div></div>}
    {confirmReload && <div className="account-confirm notice" role="group" aria-label={t('Reload preferences')}><p>{t('Discard edits and reload the latest preferences?')}</p><div className="account-actions">
      <Button className="secondary" disabled={busy} onClick={() => void discardAndReload()}>{t('Discard edits and reload')}</Button><Button className="secondary" disabled={busy} onClick={() => setConfirmReload(false)}>{t('Keep editing')}</Button></div></div>}
    {blocker.state === 'blocked' && <div className="account-confirm notice" role="group" aria-label={t('Unsaved changes')}><p>{t('Discard unsaved changes?')}</p><div className="account-actions">
      <Button className="secondary" disabled={busy} onClick={() => blocker.proceed()}>{t('Discard changes')}</Button><Button className="secondary" onClick={() => blocker.reset()}>{t('Keep editing')}</Button></div></div>}
  </section>
}
