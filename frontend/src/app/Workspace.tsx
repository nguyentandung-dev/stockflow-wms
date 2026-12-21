import { t, useLocale } from '../shared/i18n/locale'
const DashboardPage = lazy(() => import('../features/reporting/DashboardPage').then(module => ({default: module.DashboardPage})))
const AdministrationPage = lazy(() => import('../features/administration/AdministrationPage').then(module => ({default: module.AdministrationPage})))
const ReportsPage = lazy(() => import('../features/reporting/ReportsPage').then(module => ({default: module.ReportsPage})))
const StocktakingPage = lazy(() => import('../features/stocktaking/StocktakingPage').then(module => ({default: module.StocktakingPage})))
const AuditPage = lazy(() => import('../features/stocktaking/AuditPage').then(module => ({default: module.AuditPage})))
const OperationsPage = lazy(() => import('../features/operations/OperationsPage').then(module => ({default: module.OperationsPage})))
const SalesPage = lazy(() => import('../features/sales/SalesPage').then(module => ({default: module.SalesPage})))
const PurchasingPage = lazy(() => import('../features/purchasing/PurchasingPage').then(module => ({default: module.PurchasingPage})))
const InventoryPage = lazy(() => import('../features/inventory/InventoryPage').then(module => ({default: module.InventoryPage})))
const WarehousePage = lazy(() => import('../features/inventory/WarehousePage').then(module => ({default: module.WarehousePage})))
const CatalogPage = lazy(() => import('../features/catalog/CatalogPage').then(module => ({default: module.CatalogPage})))
import {isCatalogModule} from '../features/catalog/contracts'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useParams } from 'react-router'
import {useAuth} from '../features/auth/auth-context'
import type { CurrentUser } from '../features/auth/contracts'
import { Button, Card, Disclosure, EmptyState, ErrorState, FeatureBoundary,Loading, PageHeader, Select, Status, Unauthorized } from '../shared/ui/controls'
import { canOpen, modules } from './navigation'
import { WarehouseProvider } from './WarehouseProvider'
import { WorkspaceLoadingBar, WorkspacePage } from './WorkspaceLoading'
import { allWarehouses, useWarehouseScope } from './warehouse-scope'
import { ModuleIcon } from '../shared/ui/ModuleIcon'
import { LanguageSelect } from '../shared/i18n/LanguageSelect'

const ready: {DashboardPage?: typeof import('../features/reporting/DashboardPage')['DashboardPage'];AdministrationPage?: typeof import('../features/administration/AdministrationPage')['AdministrationPage'];ReportsPage?: typeof import('../features/reporting/ReportsPage')['ReportsPage'];StocktakingPage?: typeof import('../features/stocktaking/StocktakingPage')['StocktakingPage'];AuditPage?: typeof import('../features/stocktaking/AuditPage')['AuditPage'];OperationsPage?: typeof import('../features/operations/OperationsPage')['OperationsPage'];SalesPage?: typeof import('../features/sales/SalesPage')['SalesPage'];PurchasingPage?: typeof import('../features/purchasing/PurchasingPage')['PurchasingPage'];InventoryPage?: typeof import('../features/inventory/InventoryPage')['InventoryPage'];WarehousePage?: typeof import('../features/inventory/WarehousePage')['WarehousePage'];CatalogPage?: typeof import('../features/catalog/CatalogPage')['CatalogPage'];} = {}
// Code is public static content. This warms no identity, reports or other business data.
function preloadModule(id:string){
 const loaders:Record<string,()=>Promise<unknown>>={
  dashboard:()=>import('../features/reporting/DashboardPage').then(module=>{ready.DashboardPage=module.DashboardPage}),reports:()=>import('../features/reporting/ReportsPage').then(module=>{ready.ReportsPage=module.ReportsPage}),
  users:()=>import('../features/administration/AdministrationPage').then(module=>{ready.AdministrationPage=module.AdministrationPage}),roles:()=>import('../features/administration/AdministrationPage').then(module=>{ready.AdministrationPage=module.AdministrationPage}),
  stocktaking:()=>import('../features/stocktaking/StocktakingPage').then(module=>{ready.StocktakingPage=module.StocktakingPage}),audit:()=>import('../features/stocktaking/AuditPage').then(module=>{ready.AuditPage=module.AuditPage}),
  'purchase-orders':()=>import('../features/purchasing/PurchasingPage').then(module=>{ready.PurchasingPage=module.PurchasingPage}),'goods-receipts':()=>import('../features/purchasing/PurchasingPage').then(module=>{ready.PurchasingPage=module.PurchasingPage}),
  'sales-orders':()=>import('../features/sales/SalesPage').then(module=>{ready.SalesPage=module.SalesPage}),'goods-issues':()=>import('../features/sales/SalesPage').then(module=>{ready.SalesPage=module.SalesPage}),
  'stock-transfers':()=>import('../features/operations/OperationsPage').then(module=>{ready.OperationsPage=module.OperationsPage}),'stock-adjustments':()=>import('../features/operations/OperationsPage').then(module=>{ready.OperationsPage=module.OperationsPage}),
  warehouses:()=>import('../features/inventory/WarehousePage').then(module=>{ready.WarehousePage=module.WarehousePage}),locations:()=>import('../features/inventory/WarehousePage').then(module=>{ready.WarehousePage=module.WarehousePage}),
  'inventory-balances':()=>import('../features/inventory/InventoryPage').then(module=>{ready.InventoryPage=module.InventoryPage}),'inventory-movements':()=>import('../features/inventory/InventoryPage').then(module=>{ready.InventoryPage=module.InventoryPage}),batches:()=>import('../features/inventory/InventoryPage').then(module=>{ready.InventoryPage=module.InventoryPage}),
  products:()=>import('../features/catalog/CatalogPage').then(module=>{ready.CatalogPage=module.CatalogPage}),categories:()=>import('../features/catalog/CatalogPage').then(module=>{ready.CatalogPage=module.CatalogPage}),units:()=>import('../features/catalog/CatalogPage').then(module=>{ready.CatalogPage=module.CatalogPage}),barcodes:()=>import('../features/catalog/CatalogPage').then(module=>{ready.CatalogPage=module.CatalogPage}),suppliers:()=>import('../features/catalog/CatalogPage').then(module=>{ready.CatalogPage=module.CatalogPage}),customers:()=>import('../features/catalog/CatalogPage').then(module=>{ready.CatalogPage=module.CatalogPage}),
 }
 if(Object.hasOwn(loaders,id))void loaders[id]().catch(()=>undefined)
}
if(typeof window!=='undefined'&&window.location.pathname.startsWith('/workspace/'))preloadModule(window.location.pathname.split('/')[2])
function ScopeSelect({ allowAll }: { allowAll: boolean }) {
  useLocale()

  const scope = useWarehouseScope()
  return <div className="scope-field">
    <label>{t("Warehouse scope")}<Select value={scope.selection === allWarehouses && !allowAll ? '' : scope.selection}
      disabled={scope.status !== 'ready' || !scope.options.length}
      onChange={event => scope.choose(event.target.value, allowAll)}>
      <option value="">{scope.status === 'loading' ? t("Loading warehouses…") :
        scope.status === 'error' ? t("Warehouse list unavailable") :
        scope.status === 'unavailable' ? t("Warehouse list permission required") :
        scope.options.length ? t("Select a warehouse") : t("No active warehouses")}</option>
      {allowAll && scope.options.length > 0 && <option value={allWarehouses}>{t("All authorized warehouses")}</option>}
      {scope.options.map(option => <option key={option.id} value={option.id}>{option.code} · {option.name}</option>)}
    </Select></label>
    {scope.status === 'error' && <Button className="secondary" onClick={scope.retry}>{t("Retry warehouse list")}</Button>}
  </div>
}

export function Workspace() {
  useLocale()

  const { state, session } = useAuth()
  const [compact, setCompact] = useState(false)
  const [open, setOpen] = useState(false)
  const [tooltip, setTooltip] = useState<{ label: string; left: number; top: number }>()
  const drawerSelection = useRef(false)
  const location = useLocation()
  const mobileToggle = useRef<HTMLButtonElement>(null)
  const sidebar = useRef<HTMLElement>(null)
  const main=useRef<HTMLElement>(null)
  const body=useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const media = window.matchMedia('(max-width:768px)')
    const element = body.current
    const sync = () => { if (element) element.inert = open && media.matches }
    const resize = () => {
      sync()
      setTooltip(undefined)
      if (!media.matches) setOpen(false)
    }
    sync()
    if (open && media.matches) sidebar.current?.querySelector('a')?.focus()
    media.addEventListener('change', resize)
    return () => { media.removeEventListener('change', resize); if (element) element.inert = false }
  }, [open])
  const previousPath=useRef(location.pathname)
  function closeNavigation(restoreFocus = false) {
    if (body.current) body.current.inert = false
    setOpen(false)
    if (restoreFocus) mobileToggle.current?.focus()
  }
  function selectNavigation(path: string) {
    const restore = open && window.matchMedia('(max-width:768px)').matches
    drawerSelection.current = restore && path !== location.pathname
    setTooltip(undefined)
    closeNavigation(restore)
  }
  function showRailTooltip(element: HTMLElement, label: string) {
    if (!compact || window.matchMedia('(max-width:768px)').matches) return
    const bounds = element.getBoundingClientRect()
    setTooltip({ label, left: bounds.right + 8, top: bounds.top + bounds.height / 2 })
  }
  useEffect(() => {
    if (previousPath.current !== location.pathname) {
      if (!drawerSelection.current) main.current?.focus({ preventScroll: true })
      drawerSelection.current = false
    }
    previousPath.current = location.pathname
  }, [location.pathname])
  if (state.status !== 'authenticated') return null
  const user = state.user
  const available = modules.filter(entry => canOpen(entry, user.permissions))
  const active = available.find(entry => location.pathname === '/workspace/' + entry.id)
  const groups = [...new Set(available.map(entry => entry.group))]
  const account = location.pathname.startsWith('/account')
  const workspace = location.pathname.startsWith('/workspace')
  const navLabel = active?.label ?? (account ? "Account Center" : "Warehouse workspace")
  return <WarehouseProvider key={JSON.stringify(user)} user={user} allowAll={active?.scope === 'all'}>
    <div className={'workspace' + (compact ? ' compact' : '') + (open ? ' nav-open' : '')}>
      <a className="skip-link" href="#main-content">{t("Skip to content")}</a>
      <aside ref={sidebar} className="workspace-sidebar" id="workspace-navigation" role={open ? "dialog" : undefined}
        aria-modal={open || undefined} aria-label={open ? t("Modules") : undefined} onScroll={() => setTooltip(undefined)} onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          closeNavigation(true)
        }
        if (event.key === 'Tab' && open && window.matchMedia('(max-width:768px)').matches) {
          const items = Array.from(sidebar.current?.querySelectorAll<HTMLElement>('a,button') ?? []).filter(item => item.offsetParent !== null)
          const first = items[0], last = items.at(-1)
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
        }
      }}>
        <div className="workspace-sidebar-heading">
          <Link className="workspace-brand" to="/workspace" aria-label={t("StockFlow WMS")} onClick={() => selectNavigation('/workspace')}>
            <img src="/stockflow-mark.svg" alt="" width="32" height="32" /><span>{t("StockFlow WMS")}</span>
          </Link>
          <Button className="sidebar-toggle secondary" aria-label={compact ? t("Expand sidebar") : t("Collapse sidebar")}
            title={compact ? t("Expand sidebar") : t("Collapse sidebar")} aria-controls="workspace-navigation"
            aria-expanded={!compact} onClick={() => { setTooltip(undefined); setCompact(!compact) }}>
            <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" aria-hidden="true">
              <rect x="2.5" y="4" width="15" height="12" rx="2" /><path d="M8 4v12" />
            </svg>
          </Button>
        </div>
        <nav aria-label={t("Modules")}>
          {groups.map(group => <section key={group} aria-label={t(group)}>
            <h2>{t(group)}</h2>
            {available.filter(entry => entry.group === group).map(entry =>
              <NavLink key={entry.id} to={'/workspace/' + entry.id} aria-label={t(entry.label)}
                onPointerEnter={event => { preloadModule(entry.id); showRailTooltip(event.currentTarget, t(entry.label)) }}
                onPointerLeave={() => setTooltip(undefined)}
                onFocus={event => { preloadModule(entry.id); showRailTooltip(event.currentTarget, t(entry.label)) }}
                onBlur={() => setTooltip(undefined)}
                onClick={event => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) selectNavigation('/workspace/' + entry.id) }}>
                <span className="nav-mark" aria-hidden="true"><ModuleIcon name={entry.id}/></span>
                <span>{t(entry.label)}</span>
              </NavLink>)}
          </section>)}
        </nav>
      </aside>
      {tooltip && <span className="workspace-rail-tooltip" aria-hidden="true" style={{ left: tooltip.left, top: tooltip.top }}>{tooltip.label}</span>}
      {open && <button className="nav-backdrop" aria-label={t("Close navigation backdrop")} tabIndex={-1} onClick={() => closeNavigation(true)} />}
      <div ref={body} className="workspace-body">
        <header className="workspace-top">
          <Button ref={mobileToggle} className="mobile-toggle secondary" aria-label={t("Toggle navigation")} aria-controls="workspace-navigation"
            aria-expanded={open} onClick={() => setOpen(!open)}><ModuleIcon name="menu" /></Button>
          <span className="workspace-context">{t(navLabel)}</span>
          <div className="workspace-top-controls">
            <ScopeSelect allowAll={active?.scope === 'all'} />
            <LanguageSelect />
            <div className="workspace-account-control">
              <span aria-hidden="true">{t("Account")}</span>
              <Disclosure label={user.username}>
                <Link to="/account">{t("Account Center")}</Link>
                <Button onClick={() => void session.logout().catch(() => undefined)}>{t("Sign out")}</Button>
              </Disclosure>
            </div>
          </div>
        </header>
        <main ref={main} id="main-content" tabIndex={-1} className="workspace-main">
          <FeatureBoundary key={location.pathname}>
            <Suspense fallback={<>{workspace && <WorkspaceLoadingBar />}<Loading>{t("Loading module…")}</Loading></>}>
              {workspace ? <WorkspacePage><Outlet /></WorkspacePage> : <Outlet />}
            </Suspense>
          </FeatureBoundary>
        </main>
      </div>
    </div>
  </WarehouseProvider>
}

function canView(entry: typeof modules[number], user: CurrentUser) {
  return canOpen(entry, user.permissions)
}

export function WorkspaceHome() {
  useLocale()

  const { state } = useAuth()
  if (state.status !== 'authenticated') return null
  const dashboard = modules.find(entry => entry.id === 'dashboard')
  return <><PageHeader title={t("Warehouse workspace")} /><div className="workspace-start"><Card>
    {dashboard && canView(dashboard, state.user) ?
      <><p>{t("Choose an available module from the navigation.")}</p><Link className="workspace-primary-link" to="/workspace/dashboard">{t("Dashboard")}</Link></> :
      t("Choose an available module from the navigation.")}
  </Card></div></>
}

export function ModulePage() {
  useLocale()

 // Freeze constructors for this mounted route; code warming must never replace an active editor.
 const [selectedPages]=useState(()=>({DashboardPage:ready.DashboardPage??DashboardPage,AdministrationPage:ready.AdministrationPage??AdministrationPage,ReportsPage:ready.ReportsPage??ReportsPage,StocktakingPage:ready.StocktakingPage??StocktakingPage,AuditPage:ready.AuditPage??AuditPage,OperationsPage:ready.OperationsPage??OperationsPage,SalesPage:ready.SalesPage??SalesPage,PurchasingPage:ready.PurchasingPage??PurchasingPage,InventoryPage:ready.InventoryPage??InventoryPage,WarehousePage:ready.WarehousePage??WarehousePage,CatalogPage:ready.CatalogPage??CatalogPage}))
 const ReadyDashboardPage=selectedPages.DashboardPage
 const ReadyAdministrationPage=selectedPages.AdministrationPage
 const ReadyReportsPage=selectedPages.ReportsPage
 const ReadyStocktakingPage=selectedPages.StocktakingPage
 const ReadyAuditPage=selectedPages.AuditPage
 const ReadyOperationsPage=selectedPages.OperationsPage
 const ReadySalesPage=selectedPages.SalesPage
 const ReadyPurchasingPage=selectedPages.PurchasingPage
 const ReadyInventoryPage=selectedPages.InventoryPage
 const ReadyWarehousePage=selectedPages.WarehousePage
 const ReadyCatalogPage=selectedPages.CatalogPage
  const { module } = useParams()
  const { state } = useAuth()
  const scope = useWarehouseScope()
  const entry = modules.find(item => item.id === module)
  if (!entry) return <PageHeader title={t("Page unavailable")} />
  if (state.status !== 'authenticated' || !canView(entry, state.user)) return <Unauthorized />
  if (module && isCatalogModule(module)) return <ReadyCatalogPage key={module} module={module} />
  if (module === 'warehouses' || module === 'locations') return <ReadyWarehousePage key={module} locations={module === 'locations'} />
  if (module === 'inventory-balances' || module === 'inventory-movements' || module === 'batches') return <ReadyInventoryPage key={module} module={module} />
  if (module === 'purchase-orders' || module === 'goods-receipts') return <ReadyPurchasingPage key={module} kind={module} />
  if (module === 'sales-orders' || module === 'goods-issues') return <ReadySalesPage key={module} issue={module === 'goods-issues'} />
  if (module === 'stock-transfers' || module === 'stock-adjustments') return <ReadyOperationsPage key={module} kind={module} />
  if (module === 'stocktaking') return <ReadyStocktakingPage />
  if (module === 'audit') return <ReadyAuditPage />
  if (module === 'dashboard') return <ReadyDashboardPage />
  if (module === 'reports') return <ReadyReportsPage />
  if (module === 'users' || module === 'roles') return <ReadyAdministrationPage roles={module === 'roles'} />
  const usable = scope.selection && (scope.selection !== allWarehouses || entry.scope === 'all')
  return <>
    <PageHeader title={t(entry.label)}><Status>{t("Planned module")}</Status></PageHeader>
    {entry.scope && scope.status === 'loading' && <Loading>{t("Checking active warehouse access…")}</Loading>}
    {entry.scope && scope.status === 'error' && <ErrorState retry={scope.retry}>{t("The warehouse list could not be loaded.")}</ErrorState>}
    {entry.scope && scope.status === 'unavailable' && <EmptyState>{t("Your account cannot list warehouses.")}</EmptyState>}
    {entry.scope && scope.status === 'ready' && !usable && <EmptyState>
      {scope.options.length ? t("Select an active warehouse to set this module’s scope.") : t("No active warehouses are available to this account.")}
    </EmptyState>}
    <EmptyState>{t("This module’s workflows will be added in a later phase.")}</EmptyState>
  </>
}
