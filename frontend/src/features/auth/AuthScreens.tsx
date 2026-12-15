import { AccountEmailForm } from '../profile/AccountEmailForm'
import { AccountSessions } from './AccountSessions'
import { AccountMfa, RecoveryCodeList } from './AccountMfa'
import { t, useLocale } from '../../shared/i18n/locale'
import { useState, useId, useRef, useEffect, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { flushSync } from 'react-dom'
import { ApiError } from '../../shared/api/client'
import { useAuth } from './auth-context'
import { ModuleIcon } from '../../shared/ui/ModuleIcon'
import { ProfileForm } from '../profile/ProfileForm'
import { Button, Card } from '../../shared/ui/controls'
import '../profile/account.css'
import { PasswordField, passwordGuidance } from '../../shared/ui/PasswordField'

function message(error: unknown, action: 'login' | 'password' | 'logout') {
  if (error instanceof ApiError) {
    if (error.status === 429) return t("Too many attempts. Wait and try again.")
    if (error.status === 403) return t("The browser security check failed. Reload and try again.")
    if (error.status === 401 && action === 'login') return t("Sign-in failed. Check your username and password.")
    if (error.status === 401 && action === 'password') return t("The current password or session could not be verified.")
  }
  return action === 'logout' ? t("Server sign-out could not be confirmed.") : t("The request could not be completed.")
}

export function SignIn() {
  const locale = useLocale()
  const location = useLocation()

  useEffect(()=>{document.title=t("Sign in | StockFlow WMS")},[locale])
  const { session, state } = useAuth()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [challenge, setChallenge] = useState<string>()
  const passwordRef = useRef<HTMLInputElement>(null)
  const usernameRef = useRef<HTMLInputElement>(null)
  const challengeRef = useRef<HTMLInputElement>(null)
  const challengeHadFocus = useRef(false)
  useEffect(() => {
    if (challenge) {
      challengeRef.current?.focus()
      challengeHadFocus.current = true
    } else if (challengeHadFocus.current) {
      usernameRef.current?.focus()
      challengeHadFocus.current = false
    }
  }, [challenge])
  const passwordId = useId()
  if (state.status === 'authenticated') return <Navigate to="/workspace" replace />
  if (state.status === 'checking') return <p role="status">{t("Checking your session…")}</p>

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    setBusy(true)
    setError('')
    try {
      setChallenge(await session.login(String(data.get('username')), String(data.get('password'))))
    } catch (failure) {
      setError(message(failure, 'login'))
    } finally {
      const password = form.elements.namedItem('password')
      if (password instanceof HTMLInputElement) password.value = ''
      setBusy(false)
    }
  }

  async function verifyMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!challenge || busy) return
    const form = event.currentTarget
    const proof = String(new FormData(form).get('proof')).trim()
    setBusy(true)
    setError('')
    try {
      await session.completeMfa(challenge, proof)
      setChallenge(undefined)
    } catch {
      setError('Two-factor proof was rejected. Check the code or start sign-in again.')
    } finally {
      form.reset()
      setBusy(false)
    }
  }

  async function retryLogout() {
    setBusy(true)
    setError('')
    try {
      await session.logout()
    } catch (failure) {
      setError(message(failure, 'logout'))
    } finally {
      setBusy(false)
    }
  }

  return <>
    <h1>{t("Sign in to StockFlow")}</h1>
    {!challenge && <p className="login-intro">{t("Access your StockFlow workspace.")}</p>}
    {state.status === 'signed-out' && state.mfaChanged && <p role="status">
      {t(state.mfaChanged === 'enabled' ? 'Two-factor authentication is enabled.' : 'Two-factor authentication is off.')}{' '}
      {t('Sign in again to continue.')}
    </p>}
    {state.status === 'signed-out' && state.recoveryCodes && <RecoveryCodeList codes={state.recoveryCodes}
      dismiss={() => session.dismissRecoveryCodes()} />}
    {location.state?.passwordChanged === true && <p role="status">{t('Password changed. Sign in again on every device.')}</p>}
    {state.status === 'expired' && <p role="status">{t("Your session ended. Sign in to continue.")}</p>}
    {state.status === 'unsupported' && <p role="alert">
      {t(" Sign-in requires HTTPS, Web Locks and access to this site’s local storage. ")}</p>}
    {state.status === 'logout-unconfirmed' && <div role="status" className="notice">
      {t(" Your last session change could not be confirmed. Sign out again or start a new session. ")}<button type="button" className="secondary" disabled={busy} onClick={() => void retryLogout()}>{t("Retry sign-out")}</button>
    </div>}
    {challenge ? <form onSubmit={verifyMfa}>
      <p>{t('Enter a current authenticator code or an unused recovery code within five minutes.')}</p>
      <label>{t('Authenticator or recovery code')}<input ref={challengeRef} name="proof" autoComplete="one-time-code" maxLength={64} required /></label>
      {error && <p className="notice" role="alert">{t(error)}</p>}
      <button disabled={busy}>{t('Verify and sign in')}</button>
      <button type="button" className="secondary" disabled={busy} onClick={() => { setChallenge(undefined); setError('') }}>
        {t('Start sign-in again')}
      </button>
    </form> : <form onSubmit={signIn}>
      <label>{t("Username")}<input ref={usernameRef} name="username" autoComplete="username" maxLength={80} required /></label>
      <div className="login-password-field">
        <div className="login-password-heading">
          <label htmlFor={passwordId}>{t("Password")}</label>
          <Link to="/recover-password">{t("Forgot password?")}</Link>
        </div>
        <div className="login-password-control">
          <input ref={passwordRef} id={passwordId} name="password" type={passwordVisible ? 'text' : 'password'} autoComplete="current-password" maxLength={256} required />
          <button type="button" className="login-password-toggle" aria-label={passwordVisible ? t("Hide password") : t("Show password")} aria-controls={passwordId}
            onMouseDown={event => event.preventDefault()}
            onClick={() => { setPasswordVisible(visible => !visible); passwordRef.current?.focus({ preventScroll: true }) }}>
            <ModuleIcon name={passwordVisible ? 'eye-off' : 'eye'} />
          </button>
        </div>
      </div>
      {error && <p className="notice" role="alert">{t(error)}</p>}
      <button disabled={busy || state.status === 'unsupported'}>{busy ? t("Working…") : t("Sign in")}</button>
    </form>}
    {challenge && <Link to="/recover-password">{t("Forgot password?")}</Link>}
  </>
}

export function Account() {
  const locale = useLocale()

  useEffect(()=>{document.title=t("Account security | StockFlow WMS")},[locale])
  const { session, state } = useAuth()
  const [confirmAll, setConfirmAll] = useState(false)
  const [accountPanel, setAccountPanel] = useState<"preferences" | "security">("preferences")
  if (state.status !== 'authenticated') return null
  return <div className="account-page">
    <h1>{t("Account security")}</h1>
    <p className="account-intro">{t('Manage your profile, display preferences and sign-in sessions.')}</p>
    <div className="account-cards">
    <div className="account-section-controls" role="group" aria-label={t("Account sections")}>
      <Button aria-pressed={accountPanel === "preferences"} aria-controls="account-preferences-panel"
        className={accountPanel === "preferences" ? undefined : "secondary"} onClick={() => setAccountPanel("preferences")}>{t("Profile and preferences")}</Button>
      <Button aria-pressed={accountPanel === "security"} aria-controls="account-security-panel"
        className={accountPanel === "security" ? undefined : "secondary"} onClick={() => setAccountPanel("security")}>{t("Security and sessions")}</Button>
    </div>
    <div id="account-preferences-panel" hidden={accountPanel !== "preferences"}><Card><ProfileForm onBlocked={() => setAccountPanel("preferences")} /></Card></div>
    <div id="account-security-panel" hidden={accountPanel !== "security"}>
    <Card><AccountEmailForm /></Card>
    <Card>
    <h2>{t('Security and sessions')}</h2>
    <p className="account-description">{t('Manage your password and where you are signed in.')}</p>
    <dl className="account-identity">
      <dt>{t("Signed in as")}</dt><dd>{state.user.username}</dd>
      <dt>{t("Roles")}</dt><dd>{state.user.roles.join(', ') || t("None assigned")}</dd>
      <dt>{t("Warehouse access")}</dt>
      <dd>{state.user.warehouseScope.globalAccess ? t("All authorized warehouses") :
        t('{0} assigned', {0: state.user.warehouseScope.warehouseIds.length})}</dd>
    </dl>
    <div className="account-actions account-security-actions">
      <Link to="/account/change-password">{t("Change password")}</Link>
      <Button className="secondary" onClick={() => { void session.logout().catch(() => undefined) }}>{t("Sign out")}</Button>
      {!confirmAll && <Button className="secondary account-session-danger" onClick={() => setConfirmAll(true)}>{t("Sign out all sessions")}</Button>}
    </div>
    {confirmAll && <div className="notice account-confirm" role="group" aria-label={t('Sign out all sessions')}>
      <p>{t("Sign out of StockFlow on every device?")}</p>
      <div className="account-actions">
        <Button className="secondary account-session-danger" onClick={() => { void session.logout(true).catch(() => undefined) }}>{t("Confirm sign-out")}</Button>
        <Button className="secondary" onClick={() => setConfirmAll(false)}>{t("Cancel")}</Button>
      </div>
    </div>}
    <AccountSessions />
    <AccountMfa />
    </Card>
    </div>
    </div>
  </div>
}

export function ChangePassword() {
  const locale = useLocale()
  const navigate = useNavigate()

  useEffect(()=>{document.title=t("Change password | StockFlow WMS")},[locale])
  const { session } = useAuth()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const errorId = useId()
  const errorRef = useRef<HTMLParagraphElement>(null)

  function showError(value: string, focus = true) {
    if (!focus) {
      setError(value)
      return
    }
    flushSync(() => setError(value))
    errorRef.current?.focus()
  }
  async function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return
    const form = event.currentTarget
    const data = new FormData(form)
    const next = String(data.get('newPassword'))
    if (next.length < 12 || !next.trim() || new TextEncoder().encode(next).length > 72) {
      showError(t("Use at least 12 characters and at most 72 UTF-8 bytes."))
      return
    }
    if (next !== data.get('confirmPassword')) {
      showError(t('New passwords must match.'))
      return
    }
    pending.current = true
    let focusMoved = false
    const recordFocusMove = () => { focusMoved = true }
    document.addEventListener('focusin', recordFocusMove, { once: true })
    setBusy(true)
    setError('')
    try {
      await session.changePassword(String(data.get('currentPassword')), next)
      navigate('/login', { replace: true, state: { passwordChanged: true } })
    } catch (failure) {
      showError(message(failure, 'password'), !focusMoved)
    } finally {
      document.removeEventListener('focusin', recordFocusMove)
      form.reset()
      pending.current = false
      setBusy(false)
    }
  }

  return <>
    <h1>{t("Change password")}</h1>
    <p>{t('Enter your current password to change it. Success signs you out on every device, including this one. Sign in again with the new password. A rejected change keeps your sessions active.')}</p>
    <form onSubmit={change} aria-busy={busy}>
      <fieldset disabled={busy}>
      <PasswordField label={t('Current password')} name="currentPassword" aria-describedby={error?errorId:undefined} autoComplete="current-password" required />
      <PasswordField label={t('New password')} name="newPassword" aria-describedby={error?errorId:undefined} autoComplete="new-password" minLength={12} guidance={passwordGuidance} required />
      <PasswordField label={t('Confirm new password')} name="confirmPassword" aria-describedby={error?errorId:undefined} autoComplete="new-password" required />
      {error && <p ref={errorRef} id={errorId} tabIndex={-1} className="notice" role="alert">{t(error)}</p>}
      <button disabled={busy}>{busy ? t("Changing password…") : t("Change password")}</button>
      </fieldset>
      <Link to="/account">{t("Back to account")}</Link>
    </form>
  </>
}
