import { t, useLocale } from '../../shared/i18n/locale'
import { Navigate, Outlet } from 'react-router'
import { useAuth } from './auth-context'
import { hasPermission, hasWarehouse } from './contracts'

export function RequireAccess({ permission, warehouseId }: { permission?: string; warehouseId?: string }) {
  useLocale()

  const { state } = useAuth()
  if (state.status === 'checking') return <p role="status">{t("Checking your session…")}</p>
  if (state.status !== 'authenticated') return <Navigate to="/login" replace />
  if ((permission && !hasPermission(state.user, permission)) ||
      (warehouseId && !hasWarehouse(state.user, warehouseId))) {
    return <Navigate to="/unauthorized" replace />
  }
  return <Outlet />
}
