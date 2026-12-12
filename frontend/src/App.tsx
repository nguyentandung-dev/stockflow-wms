import { t, useLocale } from './shared/i18n/locale'
import { createBrowserRouter, createRoutesFromElements, Navigate, Route, RouterProvider } from 'react-router'
import { Workspace, WorkspaceHome, ModulePage } from './app/Workspace'
import { AuthProvider } from './features/auth/AuthProvider'
import { Account, ChangePassword, SignIn } from './features/auth/AuthScreens'
import { RequireAccess } from './features/auth/RequireAccess'
import { browserCoordinator, Session } from './features/auth/session'
import { Unauthorized } from './shared/ui/controls'
import { LanguageSelect } from './shared/i18n/LanguageSelect'

function LoginPage() {
  useLocale()
  return <main className="security-layout">
    <div className="warehouse-panel" aria-hidden="true" />
    <section className="security-panel" aria-label={t('Account and session')}>
      <div className="brand"><img src="/stockflow-mark.svg" alt="" width="36" height="36" />StockFlow WMS</div>
      <LanguageSelect />
      <SignIn />
    </section>
  </main>
}
function UnavailablePage() { useLocale(); return <p>{t('Page unavailable')}</p> }

const session = new Session(browserCoordinator())
const router = createBrowserRouter(createRoutesFromElements(
  <>
    <Route path="/login" element={<LoginPage />} />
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
