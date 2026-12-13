import { t, useLocale } from '../../shared/i18n/locale'
import { EntityReference } from '../catalog/EntityReference'
import { BusinessValue } from '../../shared/ui/BusinessValue'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { useWarehouseScope } from '../../app/warehouse-scope'
import { useCatalogRead } from '../catalog/read'
import { ReadFeedback } from '../catalog/ReadFeedback'
import { int64 } from '../../shared/api/numbers'
import { query } from '../catalog/contracts'
import { Button, Card, EmptyState, Input, Notification, PageHeader, Pagination, Select, Table, Unauthorized } from '../../shared/ui/controls'
import {ReferencePicker,LocationPicker,BatchPicker} from '../catalog/Lookup'
import { heading, inventoryPage, inventoryPath, inventoryRow, inventoryViews, type InventoryRow, type InventoryView } from './contracts'
import { FactView } from '../purchasing/FactView'
import { isExactNumeric } from '../../shared/ui/value-presentation'

function valueCell(value: InventoryRow[string], key: string): ReactNode {
  if (key === 'reservationBacked' && (value === 'Yes' || value === 'No')) return t(value)
  if (value === null) return key === 'expiresOn' ? t("No expiry date recorded") : key === 'batchId' ? t("No batch") : key === 'conversion' ? t("Historical conversion evidence unavailable") : '—'
  if (typeof value === 'object') return <FactView value={value} compact />
  if (typeof value === 'string' && ['movementType','sourceType','direction'].includes(key)) return <span className="business-enum" title={value}>{t(value)}</span>
  return typeof value === 'string' && (isExactNumeric(value) && ['physicalQuantity','reservedQuantity','availableQuantity','quantity','inventoryValue','averageCost'].includes(key) || key==='postedAt') ? <BusinessValue value={value} date={key==='postedAt'}/> : value ?? t("Not provided")
}

export function InventoryPage({ module }: { module: 'inventory-balances' | 'inventory-movements' | 'batches' }) {
  useLocale()

  const { state } = useAuth()
  const grants = state.status === 'authenticated' ? state.user.permissions : []
  const scope = useWarehouseScope()
  const [params] = useSearchParams()
  const requested = params.get('view')
  const view: InventoryView = module === 'inventory-balances' && (requested === 'availability' || requested === 'valuations') ? requested : module
  if (view === 'valuations' && !(grants.includes('INVENTORY_READ') && grants.includes('INVENTORY_COST_READ'))) return <Unauthorized />
  return <><PageHeader title={t(inventoryViews[view].title)} />
    {module === 'inventory-balances' && <nav className="catalog-actions" aria-label={t("Inventory views")}>
      <Link to="/workspace/inventory-balances">{t("Balances")}</Link><Link to="/workspace/inventory-balances?view=availability">{t("Availability")}</Link>
      {grants.includes('INVENTORY_COST_READ') && <Link to="/workspace/inventory-balances?view=valuations">{t("Valuation")}</Link>}
    </nav>}
    {scope.status === 'loading' ? <p role="status">{t("Checking warehouse scope…")}</p> :
      scope.status !== 'ready' || !scope.selection || scope.selection === 'all' ?
        <EmptyState>{t("Select an active authorized warehouse to view inventory.")}</EmptyState> :
        <InventoryResults key={view + scope.selection + JSON.stringify(state)} view={view} warehouse={scope.selection} />}
  </>
}

function InventoryResults({ view, warehouse }: { view: InventoryView; warehouse: string }) {
  useLocale()

  const { state } = useAuth()
  const scope = useWarehouseScope()
  const [params, setParams] = useSearchParams()
  const [filters, setFilters] = useState<Record<string,string>>(() => Object.fromEntries(inventoryViews[view].filters.flatMap(field => params.get(field) ? [[field,params.get(field)!]] : [])))
  const [page, setPage] = useState(0)
  const [filterReset, resetFilters] = useState(0)
  const [error, setError] = useState('')
  const definition = inventoryViews[view]
  const id = params.get('id')
  const token = scope.query(view)
  const canRequest = view !== 'availability' || Boolean(filters.productId)
  const path = id && view !== 'availability' && view !== 'valuations' ? `${inventoryPath(view)}/${id}` as const :
    canRequest ? query(inventoryPath(view), { ...filters, warehouseId: warehouse, page, size:20 }) : null
  const result = useCatalogRead(path, token?.key[3] ?? 0, data => id ?
    { rows: [inventoryRow(data, definition.fields)], total: 1n } : inventoryPage(data, definition.fields))
  if (id && result.data?.rows.some(row => row.warehouseId && row.warehouseId !== warehouse)) {
    return <EmptyState>{t("This record belongs to a different warehouse. Select its authorized warehouse to continue.")}</EmptyState>
  }
  const sourcePermissions: Record<string,string> = { PURCHASE_ORDER:'PURCHASE_ORDER_READ', GOODS_RECEIPT:'GOODS_RECEIPT_READ',
    SALES_ORDER:'SALES_ORDER_READ', GOODS_ISSUE:'GOODS_ISSUE_READ', STOCK_TRANSFER:'STOCK_TRANSFER_READ', STOCK_ADJUSTMENT:'STOCK_ADJUSTMENT_READ' }
  const grants = state.status === 'authenticated' ? state.user.permissions : []
  const fields = definition.filters.filter(field => !['sourceType','sourceId','sourceLineId','postingKey'].includes(field) ||
    Object.values(sourcePermissions).some(permission => grants.includes(permission)))
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values: Record<string,string> = Object.fromEntries([...new FormData(event.currentTarget)].map(([key,v]) => [key,String(v)]).filter(([,v])=>v !== ''))
    try {
      for (const [key,v] of Object.entries(values)) if (key.endsWith("Id")) {
        if (!/^[1-9]\d*$/.test(v)) throw new Error(t("Enter positive identifiers."))
        int64(v)
      }
      if (values.productId && values.sku) throw new Error(t("Choose a product ID or SKU."))
      if (Boolean(values.postedFrom) !== Boolean(values.postedBefore)) throw new Error(t("Provide both movement timestamps."))
      if (values.postedFrom) {
        const duration=Date.parse(values.postedBefore)-Date.parse(values.postedFrom)
        if (!(duration>0 && duration<=366*86400000)) throw new Error(t("Use a positive movement window of at most 366 days."))
      }
      if (values.sourceId && !values.sourceType || values.sourceLineId && !values.sourceId) throw new Error(t("Complete the source selectors."))
      setFilters(values); setPage(0); setError('')
    } catch(failure) {setError(failure instanceof Error ? failure.message : t("Check filters."))}
  }
  function renderFields(advanced:boolean) { return <>{fields.filter(field=>advanced !== ['productId','locationId','movementType','batchNumber'].includes(field)).map(field=>field==='productId'?<ReferencePicker key={field} name={field} label={t("Product")} resource="products" optional={view!=='availability'} value={filters[field]}/>:field==='locationId'?<LocationPicker key={field} name={field} label={t("Location")} warehouse={warehouse} optional value={filters[field]}/>:field==='batchId'?<BatchPicker key={field} name={field} label={t("Batch")} warehouse={warehouse} optional value={filters[field]}/>:<label key={field}>{heading(field)}
          {field==='movementType' || field==='direction' || field==='sourceType' ? <Select name={field}>
            <option value="">{t("Any")}</option>
            {(field==='movementType' ? ['RECEIPT','ISSUE','TRANSFER_OUT','TRANSFER_IN','ADJUSTMENT'] :
              field==='direction' ? ['IN','OUT'] : Object.keys(sourcePermissions).filter(type=>grants.includes(sourcePermissions[type]))).map(v=><option key={v} value={v}>{t(v)}</option>)}
          </Select> : <Input name={field} defaultValue={filters[field]}
            placeholder={field.startsWith('posted') ? '2026-12-01T00:00:00+07:00' : undefined} />}
        </label>)}</> }
  function open(rowId: string) { const next=new URLSearchParams(params); next.set('id',rowId); setParams(next) }
  return <>
    {id ? <Button className="secondary" onClick={()=>{const next=new URLSearchParams(params);next.delete('id');setParams(next)}}>{t("Back to list")}</Button> :
      <Card><form key={filterReset} className="catalog-filters" onSubmit={apply} onReset={()=>{setFilters({});setPage(0);setError('');resetFilters(n=>n+1)}}>
        {[false,true].map(advanced=><div key={String(advanced)} className={advanced?'advanced-filter-group':'primary-filter-group'}>{advanced?<details className="advanced-filters"><summary>{t("More filters")}</summary><div className="catalog-filters">{renderFields(true)}</div></details>:renderFields(false)}</div>)}
        {definition.sorts.length>0 && <label>{t("Sort")}<Select name="sort"><option value="">{t("Default")}</option>
          {definition.sorts.map(sort=><option key={sort} value={sort}>{heading(sort.split(',')[0])} / {sort.endsWith('desc')?t('descending'):t('ascending')}</option>)}</Select></label>}
        <Button type="submit">{t("Apply filters")}</Button><Button type="reset" className="secondary">{t("Clear filters")}</Button>
      </form></Card>}
    {error && <Notification error>{t(error)}</Notification>}
    {view==='availability' && <p>{t("Available quantity is physical minus reserved. Allocation eligibility is checked separately.")}</p>}
    {view==='valuations' && <p>{t("Persisted VND valuation pools. An empty result does not establish a zero value.")}</p>}
    {!canRequest ? <EmptyState>{t("Choose a product to look up availability.")}</EmptyState> :
      !result.data ? <ReadFeedback error={result.error} retry={result.refresh}/> :
      result.data.rows.length===0 ? <EmptyState>{t("No authorized records match these filters.")}</EmptyState> :
      <><Table aria-label={t(definition.title)}><thead><tr>{definition.fields.map(field=><th key={field} scope="col">{heading(field)}</th>)}</tr></thead>
        <tbody>{result.data.rows.map((row,index)=><tr key={String(row.id ?? index)}>{definition.fields.map(field=><td key={field} className={isExactNumeric(row[field]) && !field.endsWith('Id') && field!=='id'?'numeric-cell':undefined}>
          {field==='id' && typeof row.id==='string' ? <Button className="secondary" onClick={()=>open(row.id as string)}>{row.id}</Button> :
            field==='productId' && grants.includes('PRODUCT_READ') ? <Link to={'/workspace/products?id='+row.productId}><EntityReference resource="products" id={String(row.productId)}/></Link> : ['baseUnitId','warehouseId','locationId'].includes(field) && typeof row[field]==='string' ? <EntityReference resource={field==='baseUnitId'?'units':field==='warehouseId'?'warehouses':'locations'} id={String(row[field])} warehouse={warehouse}/> :
              valueCell(row[field],field)}
        </td>)}</tr>)}</tbody></Table>
        {id && view==='batches' && grants.includes('INVENTORY_READ') && <Link to={'/workspace/inventory-balances?batchId='+id}>{t("Related balances in selected warehouse")}</Link>}
      </>}
    {!id && result.data && <Pagination page={page} hasNext={BigInt((page+1)*20)<result.data.total} change={setPage}/>}
  </>
}
