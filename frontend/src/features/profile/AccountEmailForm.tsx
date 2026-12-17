import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '../auth/auth-context'
import { ApiError } from '../../shared/api/client'
import { t, useLocale } from '../../shared/i18n/locale'
import { Button, Input } from '../../shared/ui/controls'

type EmailView = { captureEnabled: boolean; verifiedAddress: string | null; pendingAddress: string | null }

function decodeEmail(value: unknown): EmailView {
  if (typeof value !== 'object' || value === null) throw new Error('Invalid email status')
  const { captureEnabled, verifiedAddress, pendingAddress } = value as Record<string, unknown>
  if (typeof captureEnabled !== 'boolean' ||
      (verifiedAddress !== null && typeof verifiedAddress !== 'string') ||
      (pendingAddress !== null && typeof pendingAddress !== 'string')) throw new Error('Invalid email status')
  return { captureEnabled, verifiedAddress, pendingAddress }
}

export function AccountEmailForm({ onVerificationStatus }: { onVerificationStatus: (verified: boolean | null) => void }) {
  const { session } = useAuth()
  const language = useLocale()
  const [view, setView] = useState<EmailView>()
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void session.api({ path: '/me/email', decode: decodeEmail, signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return
        setView(result)
        onVerificationStatus(result.verifiedAddress !== null)
      })
      .catch(() => {
        if (controller.signal.aborted) return
        onVerificationStatus(null)
        setError('Email status could not be loaded.')
      })
    return () => controller.abort()
  }, [session, onVerificationStatus])

  async function submit(event: FormEvent, action: 'request' | 'verify', target = address) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setFeedback('')
    try {
      const result = await session.api({ path: `/me/email/${action}`, method: 'POST',
        body: action === 'request' ? { address: target, language } : { code: code.trim() }, decode: decodeEmail })
      setView(result)
      onVerificationStatus(result.verifiedAddress !== null)
      setCode('')
      if (action === 'request') setAddress('')
      setFeedback(action === 'request' ? 'Verification code captured locally.' : 'Email verified.')
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 429
        ? 'Too many email requests. Try again in a minute.'
        : action === 'verify' ? 'Email could not be verified. Check the code or request a new one.'
          : 'Verification could not be requested.')
    } finally {
      setBusy(false)
    }
  }

  return <section aria-label={t('Account email')}>
    <h2>{t('Account email')}</h2>
    {view && <dl className="account-identity">
      <dt>{t('Verified address')}</dt><dd>{view.verifiedAddress ?? t('None assigned')}</dd>
      {view.pendingAddress && <><dt>{t('Pending address')}</dt><dd>{view.pendingAddress}</dd></>}
    </dl>}
    {view && !view.captureEnabled && <p>{t('Email verification is disabled.')}</p>}
    {view?.captureEnabled && <>
      <p>{t('Use a synthetic .invalid address. Get the code from local mail capture and enter it within 15 minutes.')}</p>
      <form onSubmit={event => void submit(event, 'request')} aria-busy={busy}>
        <fieldset disabled={busy} className="account-fields">
          <label>{t('New email address')}<Input autoComplete="email" inputMode="email" required maxLength={512}
            value={address} onChange={event => setAddress(event.target.value)} /></label>
          <Button type="submit">{t('Request verification code')}</Button>
        </fieldset>
      </form>
      {view.pendingAddress && <form onSubmit={event => void submit(event, 'verify')} aria-busy={busy}>
        <fieldset disabled={busy} className="account-fields">
          <label>{t('Email verification code')}<Input autoComplete="one-time-code" required
            value={code} onChange={event => setCode(event.target.value)} /></label>
          <div className="account-actions">
            <Button type="submit">{t('Verify email')}</Button>
            <Button type="button" className="secondary"
              onClick={event => void submit(event, 'request', view.pendingAddress ?? '')}>{t('Resend code')}</Button>
          </div>
        </fieldset>
      </form>}
    </>}
    {error && <p role="alert">{t(error)}</p>}
    {feedback && <p role="status">{t(feedback)}</p>}
  </section>
}
