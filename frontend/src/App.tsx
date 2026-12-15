import type { ReactNode } from 'react'
import { t, useLocale } from './shared/i18n/locale'
import { createBrowserRouter, createRoutesFromElements, Navigate, Route, RouterProvider } from 'react-router'
import { Workspace, WorkspaceHome, ModulePage } from './app/Workspace'
import { AuthProvider } from './features/auth/AuthProvider'
import { Account, ChangePassword, SignIn } from './features/auth/AuthScreens'
import { PasswordRecovery } from './features/auth/PasswordRecovery'
import { RequireAccess } from './features/auth/RequireAccess'
import { browserCoordinator, Session } from './features/auth/session'
import { Unauthorized } from './shared/ui/controls'
import { LanguageSelect } from './shared/i18n/LanguageSelect'
import './login-layout.css'

function AuthLayout({ children }: { children: ReactNode }) {
  useLocale()
  return <div className="login-page">
    <header className="login-header">
      <div className="login-brand"><img src="/stockflow-mark.svg" alt="" width="32" height="32" />{t('StockFlow')}{' '}<span>{t('WMS')}</span></div>
      <LanguageSelect />
    </header>
    <main className="login-main">
      <div className="login-shell">
        <aside className="login-identity">
          <p className="login-eyebrow">{t('Warehouse management system')}</p>
          <h2>{t('Track your warehouse. Know your stock.')}</h2>
          <p>{t('Receipts, shipments, and stock counts in one workspace.')}</p>
          <figure className="login-diagram">
            <img src="/login-shelving.svg" alt="" width="400" height="176" />
            <figcaption><span>{t('Warehouse map')}</span><span aria-hidden="true">{t('A / B / C')}</span></figcaption>
          </figure>
        </aside>
        <section className="login-form-panel" aria-label={t('Account and session')}>
          <div className="login-form-box">{children}</div>
        </section>
      </div>
    </main>
  </div>
}

function UnavailablePage() { useLocale(); return <p>{t('Page unavailable')}</p> }

const session = new Session(browserCoordinator())
const router = createBrowserRouter(createRoutesFromElements(
  <>
    <Route path="/login" element={<AuthLayout><SignIn /></AuthLayout>} />
    <Route path="/recover-password" element={<AuthLayout><PasswordRecovery /></AuthLayout>} />
    <Route element={<RequireAccess />}>
      <Route element={<Workspace />}>
        <Route path="/workspace" element={<WorkspaceHome />} />
        <Route path="/workspace/:module" element={<ModulePage />} />
        <Route path="/account" element={<Account />} />
        <Route path="/account/change-password" element={<ChangePassword />} />
        <Route path="/unauthorized" element={<Unauthorized />} />
        <Route path="*" element={<UnavailablePage />} />
      </Route>
      <Route path="/" element={<Navigate to="/workspace" replace />} />
    </Route>
  </>,
))

export default function App() {
  useLocale()

  return <AuthProvider session={session}><RouterProvider router={router} /></AuthProvider>
}
