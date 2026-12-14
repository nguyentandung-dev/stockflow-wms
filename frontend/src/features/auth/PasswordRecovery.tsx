import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { useAuth } from './auth-context'
import { t, useLocale } from '../../shared/i18n/locale'
import { PasswordField, passwordGuidance } from '../../shared/ui/PasswordField'

function decodeGrant(value: unknown): string {
  if (typeof value === 'object' && value !== null && 'grant' in value &&
      typeof value.grant === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value.grant)) return value.grant
  throw new Error('Invalid reset authorization')
}

export function PasswordRecovery() {
  const { session } = useAuth()
  const navigate = useNavigate()
  const language = useLocale()
  const [address, setAddress] = useState('')
  const [stage, setStage] = useState<'request' | 'code' | 'reset'>('request')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const grant = useRef('')
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    document.title = t('Recover password')
  }, [language])
  useEffect(() => { heading.current?.focus() }, [stage])

  async function submit(event: FormEvent<HTMLFormElement>, action: 'request' | 'check' | 'reset') {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const fields = new FormData(form)
    setBusy(true)
    setError('')
    setMessage('')
    try {
      if (action === 'request') {
        await session.recovery('request', { address, language }, () => undefined)
        setMessage('If recovery is available, a code will be captured locally.')
        setStage('code')
      } else if (action === 'check') {
        grant.current = await session.recovery('check', { address, code: String(fields.get('code')).trim() }, decodeGrant)
        setStage('reset')
      } else {
        const password = String(fields.get('password'))
        if (password.length < 12 || !password.trim() || new TextEncoder().encode(password).length > 72) {
          setError('Use at least 12 characters and at most 72 UTF-8 bytes.')
          return
        }
        if (password !== fields.get('confirmation')) {
          setError('New passwords must match.')
          return
        }
        await session.recovery('reset', { grant: grant.current, password }, () => undefined)
        grant.current = ''
        navigate('/login', { replace: true, state: { passwordChanged: true } })
      }
    } catch {
      setError(action === 'check' ? 'Code could not be verified. Check it or request a new one.'
        : action === 'reset' ? 'Password could not be reset. Try again or restart recovery.'
          : 'Recovery is unavailable right now. Try again later.')
    } finally {
      if (action !== 'request') form.reset()
      setBusy(false)
    }
  }

  function restart() {
    grant.current = ''
    setError('')
    setMessage('')
    setStage('request')
  }

  return <>
    <h1 ref={heading} tabIndex={-1}>{t('Recover password')}</h1>
    <p>{t('Recovery uses a verified synthetic email and local mail capture.')}</p>
    {stage === 'request' && <form onSubmit={event => void submit(event, 'request')}>
      <label>{t('Verified email address')}<input autoComplete="email" inputMode="email" maxLength={254}
        required value={address} onChange={event => setAddress(event.target.value)} /></label>
      <button disabled={busy}>{t('Request recovery code')}</button>
    </form>}
    {stage === 'code' && <>
      <p>{t('Enter the eight-digit code within 10 minutes. Wait at least 60 seconds before resending.')}</p>
      <form onSubmit={event => void submit(event, 'check')}>
        <label>{t('Recovery code')}<input name="code" autoComplete="one-time-code" inputMode="numeric"
          required pattern="[0-9]{8}" maxLength={8} /></label>
        <button disabled={busy}>{t('Verify recovery code')}</button>
      </form>
      <form onSubmit={event => void submit(event, 'request')}>
        <button className="secondary" disabled={busy}>{t('Resend recovery code')}</button>
      </form>
    </>}
    {stage === 'reset' && <form onSubmit={event => void submit(event, 'reset')}>
      <p>{t('Set a new password within five minutes. You will need to sign in again.')}</p>
      <PasswordField label={t('New password')} name="password" autoComplete="new-password" guidance={passwordGuidance} required />
      <PasswordField label={t('Confirm new password')} name="confirmation" autoComplete="new-password" required />
      <button disabled={busy}>{t('Reset password')}</button>
    </form>}
    {message && <p role="status">{t(message)}</p>}
    {error && <p role="alert">{t(error)}</p>}
    {stage !== 'request' && <button type="button" className="secondary" disabled={busy} onClick={restart}>{t('Restart recovery')}</button>}
    <Link to="/login">{t('Back to sign in')}</Link>
  </>
}
