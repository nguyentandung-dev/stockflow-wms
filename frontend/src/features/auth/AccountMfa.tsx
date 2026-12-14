import { useState, type FormEvent } from 'react'
import qrcode from 'qrcode-generator'
import { t, useLocale } from '../../shared/i18n/locale'
import { Button } from '../../shared/ui/controls'
import { PasswordField } from '../../shared/ui/PasswordField'
import { useAuth } from './auth-context'
import { decodeVoid } from './contracts'
import { decodeRecoveryCodes } from './session'

type Status = { enrolled: boolean; available: boolean }
type Enrollment = { manualKey: string; expiresAt: string }

function decodeStatus(value: unknown): Status {
  if (!value || typeof value !== 'object' || !('enrolled' in value) || !('available' in value) ||
      typeof value.enrolled !== 'boolean' || typeof value.available !== 'boolean') throw new TypeError()
  return { enrolled: value.enrolled, available: value.available }
}

function decodeEnrollment(value: unknown): Enrollment {
  if (!value || typeof value !== 'object' || !('manualKey' in value) || !('expiresAt' in value) ||
      typeof value.manualKey !== 'string' || !/^[A-Z2-7]{32}$/.test(value.manualKey) ||
      typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))) throw new TypeError()
  return { manualKey: value.manualKey, expiresAt: value.expiresAt }
}

function EnrollmentQr({ seed, username }: { seed: string; username: string }) {
  const label = encodeURIComponent(username)
  const qr = qrcode(0, 'M')
  qr.addData(`otpauth://totp/StockFlow:${label}?secret=${seed}&issuer=StockFlow&digits=6&period=30`)
  qr.make()
  const size = qr.getModuleCount()
  const cells: string[] = []
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) if (qr.isDark(row, col)) cells.push(`M${col + 4},${row + 4}h1v1h-1z`)
  }
  return <svg width="176" height="176" viewBox={`0 0 ${size + 8} ${size + 8}`}
    role="img" aria-label={t('Authenticator setup QR code')} shapeRendering="crispEdges">
    <rect width={size + 8} height={size + 8} fill="white" />
    <path d={cells.join('')} fill="black" />
  </svg>
}

export function RecoveryCodeList({ codes, dismiss }: { codes: string[]; dismiss: () => void }) {
  return <section aria-label={t('Recovery codes')}>
    <h3>{t('Recovery codes')}</h3>
    <p>{t('Save these codes privately now. Each code works once and will not be shown again.')}</p>
    <ul>{codes.map(code => <li key={code}><code>{code}</code></li>)}</ul>
    <Button type="button" className="secondary" onClick={dismiss}>{t('I saved my recovery codes')}</Button>
  </section>
}

export function AccountMfa() {
  const locale = useLocale()
  const { session, state } = useAuth()
  const [status, setStatus] = useState<Status>()
  const [enrollment, setEnrollment] = useState<Enrollment>()
  const [codes, setCodes] = useState<string[]>()
  const [action, setAction] = useState<'disable' | 'recovery-codes'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function load() {
    setBusy(true)
    setError('')
    try { setStatus(await session.mfaStatus(decodeStatus)) }
    catch { setError('Two-factor status could not be loaded.') }
    finally { setBusy(false) }
  }
  async function submit(event: FormEvent<HTMLFormElement>, operation: 'enroll' | 'confirm' | 'disable' | 'recovery-codes') {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const values = new FormData(form)
    const password = String(values.get('password') ?? '')
    const code = String(values.get('code') ?? '').trim()
    setBusy(true)
    setError('')
    try {
      if (operation === 'enroll') setEnrollment(await session.mfaAction(operation, { password }, decodeEnrollment))
      else if (operation === 'confirm') await session.mfaAction(operation, { code }, decodeRecoveryCodes)
      else if (operation === 'disable') await session.mfaAction(operation, { password, code }, decodeVoid)
      else {
        setCodes(await session.mfaAction(operation, { password, code }, decodeRecoveryCodes))
        setAction(undefined)
      }
    } catch {
      setError('Two-factor change failed. Check your credentials or try again later.')
    } finally {
      form.reset()
      setBusy(false)
    }
  }

  return <section aria-label={t('Two-factor authentication')} aria-busy={busy}>
    <h3>{t('Two-factor authentication')}</h3>
    {!status && <Button className="secondary" disabled={busy} onClick={() => void load()}>{t('Manage two-factor authentication')}</Button>}
    {status && <p role="status">{status.enrolled ? t('Two-factor authentication is enabled.')
      : status.available ? t('Two-factor authentication is off.') : t('Two-factor setup is unavailable.')}</p>}
    {status?.available && !status.enrolled && !enrollment && <form onSubmit={e => void submit(e, 'enroll')}>
      <PasswordField label={t('Current password')} name="password" autoComplete="current-password" maxLength={256} required />
      <Button type="submit" disabled={busy}>{t('Start two-factor setup')}</Button>
    </form>}
    {enrollment && <form onSubmit={e => void submit(e, 'confirm')}>
      <p>{t('Scan the QR code or enter the key manually. Setup expires in five minutes.')}</p>
      {state.status === 'authenticated' && <EnrollmentQr seed={enrollment.manualKey} username={state.user.username} />}
      <p><code>{enrollment.manualKey}</code> <time dateTime={enrollment.expiresAt}>
        {new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(new Date(enrollment.expiresAt))}
      </time></p>
      <label>{t('Authenticator code')}<input name="code" inputMode="numeric" autoComplete="one-time-code"
        maxLength={6} pattern="[0-9]{6}" required /></label>
      <p>{t('Enabling or disabling two-factor authentication signs you out on every device.')}</p>
      <Button type="submit" disabled={busy}>{t('Enable two-factor authentication')}</Button>
      <Button type="button" className="secondary" disabled={busy} onClick={() => setEnrollment(undefined)}>{t('Cancel')}</Button>
    </form>}
    {status?.available && status.enrolled && !action && !codes && <div className="account-actions">
      <Button className="secondary" disabled={busy} onClick={() => setAction('disable')}>{t('Disable two-factor authentication')}</Button>
      <Button className="secondary" disabled={busy} onClick={() => setAction('recovery-codes')}>{t('Replace recovery codes')}</Button>
    </div>}
    {action && <form onSubmit={e => void submit(e, action)}>
      <PasswordField label={t('Current password')} name="password" autoComplete="current-password" maxLength={256} required />
      <label>{t('Authenticator code')}<input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
        pattern="[0-9]{6}" required /></label>
      <p>{action === 'disable' ? t('Enabling or disabling two-factor authentication signs you out on every device.')
        : t('Replacing recovery codes invalidates all previous codes.')}</p>
      <Button type="submit" disabled={busy}>{action === 'disable' ? t('Confirm disable') : t('Confirm replacement')}</Button>
      <Button type="button" className="secondary" disabled={busy} onClick={() => setAction(undefined)}>{t('Cancel')}</Button>
    </form>}
    {codes && <RecoveryCodeList codes={codes} dismiss={() => setCodes(undefined)} />}
    {error && <p role="alert">{t(error)}</p>}
  </section>
}
