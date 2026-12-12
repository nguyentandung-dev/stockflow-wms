import { t } from '../../shared/i18n/locale'
import { LosslessNumber } from 'lossless-json'
import { decimal, int64 } from '../../shared/api/numbers'

export type Scalar = string | boolean | null
export type Row = Record<string, Scalar | undefined>
export type Path = `/${string}`
export type Resource = 'categories' | 'units' | 'products' | 'suppliers' | 'customers' | 'unit-conversions' | 'barcodes' | 'warehouses' | 'locations'
export type Field = {
  key: string; label: string; type?: 'code' | 'decimal' | 'check' | 'email' | 'tel' | 'area' | 'reference' | 'barcode'
  max?: number; optional?: boolean; createOnly?: boolean; reference?: Resource; scale?: number
  read?: string; write?: string
}

const name = (max: number): Field => ({ key: 'name', label: t("Name"), max })
const code = (max: number): Field => ({ key: 'code', label: t("Code"), type: 'code', max, createOnly: true })
const ref = (key: string, label: string, reference: Resource, optional = false): Field =>
  ({ key, label, reference, optional, type: 'reference' })
const amount = (key: string, label: string, optional = false): Field =>
  ({ key, label, type: 'decimal', max: 14, scale: 6, optional })
const partner = [code(60), name(200), { key: 'email', label: "Email", type: 'email', max: 254, optional: true },
  { key: 'phone', label: "Phone", type: 'tel', max: 40, optional: true },
  { key: 'address', label: "Address", type: 'area', max: 2000, optional: true }] satisfies Field[]

export const definitions: Record<Resource, { title: string; read: string; create: string; write: string; fields: Field[] }> = {
  warehouses: { title: "Warehouses", read: 'WAREHOUSE_READ', create: 'WAREHOUSE_MANAGE', write: 'WAREHOUSE_MANAGE',
    fields: [code(60), name(160), { key: 'address', label: "Address", type: 'area', max: 2000, optional: true }] },
  locations: { title: "Locations", read: 'LOCATION_READ', create: 'LOCATION_MANAGE', write: 'LOCATION_MANAGE',
    fields: [code(60), name(160)] },
  categories: { title: "Categories", read: 'CATEGORY_READ', create: 'CATEGORY_MANAGE', write: 'CATEGORY_MANAGE',
    fields: [code(60), name(160), ref('parentId', "Parent category", 'categories', true)] },
  units: { title: "Units", read: 'UNIT_READ', create: 'UNIT_MANAGE', write: 'UNIT_MANAGE', fields: [code(40), name(120)] },
  products: { title: "Products", read: 'PRODUCT_READ', create: 'PRODUCT_CREATE', write: 'PRODUCT_UPDATE',
    fields: [{ ...code(80), key: 'sku', label: 'SKU' }, name(200), ref('categoryId', "Category", 'categories', true),
      ref('baseUnitId', "Base unit", 'units'), { key: 'trackBatch', label: "Track batches", type: 'check' },
      { key: 'trackExpiry', label: "Track expiry", type: 'check', createOnly: true },
      amount('minStock', "Minimum stock"), amount('maxStock', "Maximum stock", true),
      { ...amount('costPrice', "Reference cost (VND)", true), read: 'INVENTORY_COST_READ', write: 'PRODUCT_COST_UPDATE' },
      { ...amount('salePrice', "Catalog sales price (VND)", true), read: 'PRODUCT_PRICE_READ', write: 'PRODUCT_PRICE_UPDATE' }] },
  suppliers: { title: "Suppliers", read: 'SUPPLIER_READ', create: 'SUPPLIER_MANAGE', write: 'SUPPLIER_MANAGE', fields: partner },
  customers: { title: "Customers", read: 'CUSTOMER_READ', create: 'CUSTOMER_MANAGE', write: 'CUSTOMER_MANAGE', fields: partner },
  'unit-conversions': { title: "Unit conversions", read: 'UNIT_READ', create: 'UNIT_MANAGE', write: 'UNIT_MANAGE',
    fields: [{ ...ref('productId', "Product", 'products', true), createOnly: true },
      { ...ref('fromUnitId', "From unit", 'units'), createOnly: true },
      { ...ref('toUnitId', "To unit", 'units'), createOnly: true },
      { key: 'factor', label: "Factor", type: 'decimal', max: 12, scale: 12 }] },
  barcodes: { title: "Barcodes", read: 'PRODUCT_READ', create: 'PRODUCT_UPDATE', write: 'PRODUCT_UPDATE',
    fields: [{ key: 'barcode', label: "Barcode", type: 'barcode' }] },
}

export function editFields(resource: Resource, row: Row | null, grants: string[]) {
  return definitions[resource].fields.filter(field => (!row || !field.createOnly) &&
    (!field.write || grants.includes(field.write)))
}

function plainNumber(value: string) {
  const match = /^(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(value)
  if (!match) return value
  const [, whole, fraction = '', power] = match
  const exponent = Number(power)
  if (Math.abs(exponent) > 60) throw new RangeError(t("Unsupported numeric projection."))
  const digits = whole + fraction
  const point = whole.length + exponent
  if (point <= 0) return '0.' + '0'.repeat(-point) + digits
  if (point >= digits.length) return digits + '0'.repeat(point - digits.length)
  return digits.slice(0, point) + '.' + digits.slice(point)
}

export function decodeRow(value: unknown, resource: Resource, grants: string[], extra: string[] = []): Row {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError()
  const raw = value as Record<string, unknown>
  const keys = ['id', 'version', 'status', 'createdAt', 'updatedAt', ...extra,
    ...definitions[resource].fields.filter(field => !field.read || grants.includes(field.read)).map(field => field.key)]
  const row: Row = {}
  for (const key of keys) {
    const v = raw[key]
    if (v instanceof LosslessNumber) row[key] = plainNumber(v.value)
    else if (typeof v === 'string' || typeof v === 'boolean' || v === null) row[key] = v
  }
  return row
}

export function pageData(value: unknown, resource: Resource, grants: string[]) {
  const page = value as { content?: unknown; totalElements?: unknown } | null
  if (!Array.isArray(page?.content) || !(page.totalElements instanceof LosslessNumber)) throw new TypeError()
  return { rows: page.content.map(row => decodeRow(row, resource, grants)), total: BigInt(page.totalElements.value) }
}

export function query(path: Path, filters: Record<string, string | number>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) if (value !== '') params.set(key, String(value))
  return `${path}?${params}` as const
}

export function exactDecimal(input: string, digits: number, scale: number, positive = false) {
  const value = input.trim()
  if (!new RegExp(`^(0|[1-9][0-9]{0,${digits - 1}})(\\.[0-9]{1,${scale}})?$`).test(value) ||
    (positive && !/[1-9]/.test(value))) throw new Error(t("Use up to {0} whole and {1} fractional digits{2}.", {0: digits, 1: scale, 2: positive ? t(", greater than zero") : ''}))
  return decimal(value)
}

function scaled(value: string) {
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(6, '0'))
}

function hasControls(text: string, multiline = false) {
  return [...text].some(char => {
    const code = char.codePointAt(0)!
    return (code < 32 && !(multiline && (code === 9 || code === 10 || code === 13))) ||
      (code >= 127 && code <= 159) || (code >= 0xd800 && code <= 0xdfff)
  })
}

export function payload(resource: Resource, fields: Field[], input: FormData, row: Row | null, fixedProduct = '') {
  const body: Record<string, unknown> = {}
  const errors: Record<string, string> = {}
  for (const field of fields) {
    const raw = String(input.get(field.key) ?? '')
    const value = raw.trim()
    try {
      if (field.type === 'check') body[field.key] = input.has(field.key)
      else if (field.type === 'barcode') {
        if (!value || [...value].length > 128 || hasControls(value)) throw new Error(t("Enter 1–128 characters without control characters."))
        body[field.key] = raw
      } else if (!value && field.optional) {
        if (!field.write) body[field.key] = null
      } else if (!value) throw new Error(t("Enter a value."))
      else if (field.type === 'reference') {
        if (!/^[1-9]\d*$/.test(value)) throw new Error(t("Choose a valid record."))
        body[field.key] = int64(value)
      } else if (field.type === 'decimal') body[field.key] = exactDecimal(value, field.max!, field.scale!, field.key === 'factor')
      else {
        if ((field.max && value.length > field.max) ||
          (field.type === 'code' && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value))) throw new Error(t("Check the value length and format."))
        if ((field.type === 'tel' && hasControls(value)) ||
          (field.type === 'area' && hasControls(value, true))) throw new Error(t("Remove control characters."))
        body[field.key] = value
      }
    } catch (error) {
      errors[field.key] = error instanceof Error ? error.message : t("Check this value.")
    }
  }
  if (resource === 'products') {
    if ((body.trackExpiry || row?.trackExpiry) && !body.trackBatch) errors.trackBatch = t("Expiry tracking requires batch tracking.")
    if (body.minStock instanceof LosslessNumber && body.maxStock instanceof LosslessNumber &&
        scaled(body.maxStock.value) < scaled(body.minStock.value)) errors.maxStock = t("Maximum must be at least the minimum.")
  }
  if (resource === 'unit-conversions' && !row) {
    if (fixedProduct) body.productId = int64(fixedProduct)
    if (body.fromUnitId instanceof LosslessNumber && body.toUnitId instanceof LosslessNumber &&
        body.fromUnitId.value === body.toUnitId.value) errors.toUnitId = t("Choose a different unit.")
  }
  if (resource === 'categories' && row && body.parentId instanceof LosslessNumber && body.parentId.value === row.id) {
    errors.parentId = t("A category cannot be its own parent.")
  }
  if (row) body.version = int64(String(row.version))
  return { body, errors }
}

export function display(value: Scalar | undefined) {
  return value == null ? '—' : typeof value === 'boolean' ? (value ? t("Yes") : t("No")) : value
}

export function isCatalogModule(value: string): value is Exclude<Resource, 'unit-conversions' | 'warehouses' | 'locations'> {
  return ['categories', 'units', 'products', 'suppliers', 'customers', 'barcodes'].includes(value)
}
