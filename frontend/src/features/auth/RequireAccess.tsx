import { t, useLocale } from '../../shared/i18n/locale'
import { Navigate, Outlet } from 'react-router'
import { useAuth } from './auth-context'
import { hasPermission, hasWarehouse } from './contracts'
import { useProfile } from '../profile/profile-context'

export function RequireAccess({ permission, warehouseId }: { permission?: string; warehouseId?: string }) {
  useLocale()

  const { state } = useAuth()
  const { ready } = useProfile()
  if (state.status === 'checking' || (state.status === 'authenticated' && !ready)) return <p role="status">{t("Checking your session…")}</p>
  if (state.status !== 'authenticated') return <Navigate to="/login" replace />
  if ((permission && !hasPermission(state.user, permission)) ||
      (warehouseId && !hasWarehouse(state.user, warehouseId))) {
    return <Navigate to="/unauthorized" replace />
  }
  return <Outlet />
}
