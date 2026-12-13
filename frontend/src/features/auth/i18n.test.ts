import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { SignIn } from './AuthScreens'
import { setLocale, translate } from '../../shared/i18n/locale'

const auth = vi.hoisted(() => ({ status: 'checking' }))
vi.mock('./auth-context', () => ({ useAuth: () => ({ session: {}, state: { status: auth.status } }) }))

afterEach(() => setLocale('en'))
it('renders every unauthenticated session state in both languages without changing session behavior', () => {
  const states = {
    checking: 'Checking your session…',
    'signed-out': 'Sign in to StockFlow',
    expired: 'Your session ended. Sign in to continue.',
    unsupported: 'Sign-in requires HTTPS, Web Locks and access to this site’s local storage.',
    'logout-unconfirmed': 'Your last session change could not be confirmed. Sign out again or start a new session.',
  } as const
  for (const language of ['en', 'vi'] as const) {
    setLocale(language)
    for (const [status, text] of Object.entries(states)) {
      auth.status = status
      const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/login'] }, createElement(SignIn)))
      expect(html).toContain(translate(text, language))
      if (status === 'unsupported') expect(html).toContain('disabled=""')
      if (status !== 'checking') expect(html).toMatch(/autocomplete="current-password"/i)
    }
  }
})
