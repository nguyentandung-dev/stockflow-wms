import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { Link } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { AccountMfa } from '../auth/AccountMfa'
import { AccountSessions } from '../auth/AccountSessions'
import { decodeSessions, decodeStatus } from '../auth/contracts'
import { t, useDisplayTimeZone, useLocale } from '../../shared/i18n/locale'
import { Button, Card } from '../../shared/ui/controls'
import { AccountEmailForm } from './AccountEmailForm'
import { ProfileForm } from './ProfileForm'
import './account.css'

const tabs = [
  { id: 'profile', label: 'Profile' },
  { id: 'security', label: 'Security' },
  { id: 'activity', label: 'Activity' },
] as const
type Tab = typeof tabs[number]['id']

const eventLabels = {
  AUTH_LOGIN_SUCCESS: 'Signed in',
  AUTH_MFA_ENABLED: 'Multi-factor authentication enabled',
  PROFILE_UPDATED: 'Preferences updated',
  USER_PASSWORD_RESET: 'Password reset by an administrator',
} as const
type ActivityEvent = { type: keyof typeof eventLabels; timestamp: string }

function decodeActivity(value: unknown): ActivityEvent[] {
  if (!Array.isArray(value)) throw new Error('Invalid account activity')
  return value.map(row => {
    if (!row || typeof row.type !== 'string' || !Object.hasOwn(eventLabels, row.type) ||
        typeof row.timestamp !== 'string' || !Number.isFinite(Date.parse(row.timestamp))) {
      throw new Error('Invalid account activity')
    }
    return { type: row.type, timestamp: row.timestamp }
  })
}

function statusLabel<T>(value: T | null | undefined, label: (value: T) => string) {
  if (value === undefined) return t('Loading…')
  if (value === null) return t('Unavailable')
  return label(value)
}

export function AccountCenter() {
  const locale = useLocale()
  const timeZone = useDisplayTimeZone()
  const { session, state } = useAuth()
  const [active, setActive] = useState<Tab>('profile')
  const [emailVerified, setEmailVerified] = useState<boolean | null>()
  const [mfaEnrolled, setMfaEnrolled] = useState<boolean | null>()
  const [sessionCount, setSessionCount] = useState<number | null>()
  const [activity, setActivity] = useState<ActivityEvent[]>()
  const [activityFailed, setActivityFailed] = useState(false)
  const tabBar = useRef<HTMLDivElement>(null)
  const showProfile = useCallback(() => setActive('profile'), [])

  useEffect(() => { document.title = t('Account Center | StockFlow WMS') }, [locale])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void session.mfaStatus(decodeStatus).then(status => {
      if (!signal.aborted) setMfaEnrolled(status.enrolled)
    }).catch(() => { if (!signal.aborted) setMfaEnrolled(null) })
    void session.api({ path: '/me/sessions', decode: decodeSessions, signal }).then(rows => {
      if (!signal.aborted) setSessionCount(rows.length)
    }).catch(() => { if (!signal.aborted) setSessionCount(null) })
    return () => controller.abort()
  }, [session])

  useEffect(() => {
    if (active !== 'activity') return
    const controller = new AbortController()
    const { signal } = controller
    void session.api({ path: '/me/activity', decode: decodeActivity, signal }).then(rows => {
      if (signal.aborted) return
      setActivity(rows)
      setActivityFailed(false)
    }).catch(() => { if (!signal.aborted) setActivityFailed(true) })
    return () => controller.abort()
  }, [active, session])

  function selectTab(next: Tab, focus = false) {
    const bar = tabBar.current
    if (next === active || !bar) return
    const previousBarTop = bar.getBoundingClientRect().top
    flushSync(() => setActive(next))
    if (focus) bar.querySelector<HTMLButtonElement>('#account-tab-' + next)?.focus({ preventScroll: true })
    const heading = document.querySelector('#account-panel-' + next + ' h2')
    if (!heading) return
    const headingBottom = previousBarTop + heading.getBoundingClientRect().bottom - bar.getBoundingClientRect().top
    if (Math.round(previousBarTop) >= 0 && Math.round(headingBottom) <= document.documentElement.clientHeight) return
    bar.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' })
  }

  function navigateTabs(event: KeyboardEvent) {
    const index = tabs.findIndex(tab => tab.id === active)
    const next = { ArrowLeft: (index + 2) % 3, ArrowRight: (index + 1) % 3, Home: 0, End: 2 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    selectTab(tabs[next].id, true)
  }

  if (state.status !== 'authenticated') return null
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone })
  const metrics = [
    ['Email verification', statusLabel(emailVerified, verified => t(verified ? 'Verified' : 'Unverified'))],
    ['Multi-factor authentication', statusLabel(mfaEnrolled, enrolled => t(enrolled ? 'Enabled' : 'Disabled'))],
    ['Active sessions', statusLabel(sessionCount, count => String(count))],
  ]

  return <div className="account-page">
    <h1>{t('Account Center')}</h1>
    <p className="account-intro">{t('Manage your profile, display preferences and sign-in sessions.')}</p>
    <Card>
      <h2>{t('Security summary')}</h2>
      <dl className="account-metrics">{metrics.map(([label, value]) =>
        <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>
      )}</dl>
    </Card>
    <div className="account-tabs" ref={tabBar} role="tablist" aria-label={t('Account sections')} onKeyDown={navigateTabs}>
      {tabs.map(({ id, label }) =>
        <button type="button" key={id} id={'account-tab-' + id} role="tab" aria-selected={active === id}
          aria-controls={'account-panel-' + id} tabIndex={active === id ? 0 : -1}
          onClick={() => selectTab(id)}>{t(label)}</button>
      )}
    </div>
    <div id="account-panel-profile" role="tabpanel" aria-labelledby="account-tab-profile"
      tabIndex={0} hidden={active !== 'profile'}>
      <Card><ProfileForm onBlocked={showProfile} /></Card>
    </div>
    <div id="account-panel-security" className="account-cards" role="tabpanel" aria-labelledby="account-tab-security"
      tabIndex={0} hidden={active !== 'security'}>
      <AccountSecurity onSessionCount={setSessionCount} />
      <Card><AccountEmailForm onVerificationStatus={setEmailVerified} /></Card>
    </div>
    <div id="account-panel-activity" role="tabpanel" aria-labelledby="account-tab-activity"
      tabIndex={0} hidden={active !== 'activity'}>
      <Card>
        <h2>{t('Account activity')}</h2>
        <p className="account-description">{t('Recent recorded events for this account.')}</p>
        {activityFailed ? <p role="alert">{t('Account activity could not be loaded.')}</p> :
          !activity ? <p role="status">{t('Loading…')}</p> :
          activity.length === 0 ? <p className="account-empty">{t('No recorded account activity yet.')}</p> :
          <ol className="account-timeline">{activity.map(({ type, timestamp }, index) =>
            <li key={type + timestamp + index}>
              <strong>{t(eventLabels[type])}</strong>
              <time dateTime={timestamp}>{format.format(new Date(timestamp))}</time>
            </li>
          )}</ol>}
      </Card>
    </div>
  </div>
}

function AccountSecurity({ onSessionCount }: { onSessionCount: (count: number) => void }) {
  const { session, state } = useAuth()
  const [confirmAll, setConfirmAll] = useState(false)
  if (state.status !== 'authenticated') return null
  return <Card>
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
    <AccountSessions onCountChange={onSessionCount} />
    <AccountMfa />
  </Card>
}
