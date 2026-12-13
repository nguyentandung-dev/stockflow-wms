import { t } from '../shared/i18n/locale'
import { createContext, useContext } from 'react'
import { LosslessNumber } from 'lossless-json'
import { positiveId } from '../shared/api/numbers'
import { hasWarehouse, type CurrentUser } from '../features/auth/contracts'

export type Warehouse = { id: string; name: string; code: string }
export const allWarehouses = 'all'

export function decodeWarehousePage(value: unknown, user: CurrentUser) {
  const data = value as { content?: unknown; totalElements?: unknown } | null
  if (!Array.isArray(data?.content) || !(data.totalElements instanceof LosslessNumber) ||
    !/^\d+$/.test(data.totalElements.value)) throw new TypeError(t("Invalid warehouse page"))
  const warehouses: Warehouse[] = data.content.flatMap((row: Record<string, unknown>) => {
    const id = positiveId(row.id)
    if (row.status !== 'ACTIVE' || !hasWarehouse(user, id)) return []
    if (typeof row.name !== 'string' || typeof row.code !== 'string') throw new TypeError(t("Invalid warehouse"))
    return [{ id, name: row.name, code: row.code }]
  })
  return { warehouses, total: BigInt(data.totalElements.value) }
}

export function eligibleScope(value: string, options: Warehouse[], allowAll: boolean) {
  return options.some(option => option.id === value) || (allowAll && value === allWarehouses && options.length > 0)
}

export function warehouseQueryKey(principal: string, selection: string, revision: number, resource: string) {
  return ['warehouse', principal, selection, revision, resource] as const
}

export const WarehouseContext = createContext<{
  options: Warehouse[]
  status: 'loading' | 'ready' | 'error' | 'unavailable'
  selection: string
  choose: (value: string, allowAll: boolean) => void
  retry: () => void
  query: (resource: string) => { key: ReturnType<typeof warehouseQueryKey>; signal: AbortSignal } | null
} | null>(null)

export function useWarehouseScope() {
  const scope = useContext(WarehouseContext)
  if (!scope) throw new Error(t("Warehouse scope provider is missing."))
  return scope
}
