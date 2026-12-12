import { t } from '../../shared/i18n/locale'
import { LosslessNumber } from 'lossless-json'
import type { Path } from '../catalog/contracts'

export interface InventoryRow { [key: string]: string | null | InventoryRow }
export const inventoryViews = {
  'inventory-balances': { title: "Inventory balances", path: '/inventory/balances', fields: ['id','productId','physicalQuantity','reservedQuantity','availableQuantity','baseUnitId','locationId','warehouseId','batchId'],
    filters: ['productId','sku','locationId','batchId','minPhysicalQuantity','minAvailableQuantity'], sorts: ['physicalQuantity,asc','physicalQuantity,desc','reservedQuantity,asc','reservedQuantity,desc','availableQuantity,asc','availableQuantity,desc'] },
  availability: { title: "Stock availability", path: '/inventory/availability', fields: ['productId','baseUnitId','warehouseId','physicalQuantity','reservedQuantity','availableQuantity'],
    filters: ['productId','locationId','batchId'], sorts: ['warehouseId,asc','warehouseId,desc','physicalQuantity,asc','physicalQuantity,desc','availableQuantity,asc','availableQuantity,desc'] },
  batches: { title: "Batch information", path: '/inventory/batches', fields: ['id','productId','batchNumber','manufacturedOn','expiresOn'],
    filters: ['productId','batchNumber'], sorts: ['batchNumber,asc','batchNumber,desc','expiresOn,asc','expiresOn,desc'] },
  'inventory-movements': { title: "Stock movements", path: '/inventory/movements', fields: ['id','productId','quantity','direction','movementType','postedAt','locationId','batchId','sourceType','sourceId','conversion','warehouseId','sourceLineId','postingKey','reservationBacked'],
    filters: ['productId','locationId','batchId','movementType','direction','postedFrom','postedBefore','sourceType','sourceId','sourceLineId','postingKey'], sorts: ['postedAt,desc','postedAt,asc'] },
  valuations: { title: "Inventory valuation", path: '/inventory/valuations', fields: ['warehouseId','productId','physicalQuantity','inventoryValue','averageCost','currency'],
    filters: ['productId'], sorts: [] },
} as const
export type InventoryView = keyof typeof inventoryViews
const conversionFields = ['originalQuantity','originalUnitId','baseUnitId','definitionId','definitionVersion','factor','direction']
export function inventoryRow(value: unknown, fields: readonly string[]): InventoryRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(t("Invalid inventory row"))
  const source = value as Record<string, unknown>
  const result: InventoryRow = {}
  for (const key of fields) {
    const v = source[key]
    if (v instanceof LosslessNumber) result[key] = v.value
    else if (v === null || typeof v === 'string') result[key] = v
    else if (typeof v === 'boolean') result[key] = v ? 'Yes' : 'No'
    else if (key === 'conversion' && v) result[key] = inventoryRow(v, conversionFields)
  }
  return result
}
export function inventoryPage(value: unknown, fields: readonly string[]) {
  const data = value as { content: unknown[]; totalElements: LosslessNumber }
  if (!Array.isArray(data.content) || !(data.totalElements instanceof LosslessNumber)) throw new TypeError()
  return { rows: data.content.map(row => inventoryRow(row, fields)), total: BigInt(data.totalElements.value) }
}
export function inventoryPath(view: InventoryView): Path { return inventoryViews[view].path }
export function heading(key: string) {
  const names: Record<string, string> = { id: t("Record"), productId: t("Product"), baseUnitId: t("Base unit"), warehouseId: t("Warehouse"), locationId: t("Location"), batchId: t("Batch"), physicalQuantity: t("Physical quantity"), reservedQuantity: t("Reserved quantity"),
    availableQuantity: t("Available quantity"), inventoryValue: t("Inventory value (VND)"), averageCost: t("Moving average cost (VND)"),
    manufacturedOn: t("Manufactured on"), expiresOn: t("Expires on") }
  return t(names[key] ?? key.replace(/([A-Z])/g, ' $1').replace(/^./, letter => letter.toUpperCase()))
}
