import { t, useLocale } from '../../shared/i18n/locale'
import { EntityReference } from '../catalog/EntityReference'
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { useWarehouseScope } from '../../app/warehouse-scope'
import { CatalogForm } from '../catalog/CatalogForm'
import { decodeRow, display, pageData, query, type Path, type Row } from '../catalog/contracts'
import { catalogMessage, useCatalogRead } from '../catalog/read'
import { ReadFeedback } from '../catalog/ReadFeedback'
import { int64 } from '../../shared/api/numbers'
import { Button, Card, ConfirmationDialog, EmptyState, Input, Notification, PageHeader, Pagination, Select, Status, Table } from '../../shared/ui/controls'

export function WarehousePage({ locations=false }: { locations?: boolean }) {
  useLocale()

  const { state } = useAuth()
  const scope=useWarehouseScope()
  const [params]=useSearchParams()
  const grants=state.status==='authenticated'?state.user.permissions:[]
  const warehouse=params.get('warehouse')??scope.selection
  if(locations && (!warehouse || warehouse==='all')) return <><PageHeader title={t("Locations")}/><EmptyState>{t("Select an authorized warehouse or open Locations from warehouse detail.")}</EmptyState></>
  return <WarehouseRecords key={String(locations)+warehouse+JSON.stringify(state)} resource={locations?'locations':'warehouses'}
    base={locations?`/warehouses/${warehouse}/locations`:'/warehouses'} warehouse={warehouse} grants={grants}/>
}
function WarehouseRecords({resource,base,warehouse,grants}:{resource:'warehouses'|'locations';base:Path;warehouse:string;grants:string[]}) {
  useLocale()

  const {session}=useAuth()
  const scope=useWarehouseScope()
  const [params,setParams]=useSearchParams()
  const id=params.get('id')
  const [filters,setFilters]=useState<Record<string,string>>({})
  const [page,setPage]=useState(0)
  const [revision,revise]=useState(0)
  const [form,setForm]=useState<Row|'new'|null>(null)
  const [confirm,setConfirm]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const global=grants.includes('WAREHOUSE_ACCESS_GLOBAL')
  const manage=grants.includes(resource==='warehouses'?'WAREHOUSE_MANAGE':'LOCATION_MANAGE')
  const result=useCatalogRead(id?`${base}/${id}`:query(base,{...filters,page,size:20}),revision,
    data=>id?{rows:[decodeRow(data,resource,grants,['warehouseId'])],total:1n}:pageData(data,resource,grants))
  const parent=useCatalogRead(resource==='locations'?`/warehouses/${warehouse}`:null,revision,
    data=>decodeRow(data,'warehouses',[]))
  const writable=manage&&(resource==='warehouses'||parent.data?.status==='ACTIVE')
  const row=result.data?.rows[0]
  function changed(){
    setForm(null);revise(n=>n+1)
    if(resource==='warehouses')scope.retry()
  }
  function apply(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    setFilters(Object.fromEntries([...new FormData(event.currentTarget)].map(([k,v])=>[k,String(v)])));setPage(0)
  }
  async function transition(){
    if(!row||busy)return
    setConfirm(false);setBusy(true);setError('')
    try{
      await session.api({path:`${base}/${row.id}/status`,method:'PATCH',
        body:{version:int64(String(row.version)),status:row.status==='ACTIVE'?'INACTIVE':'ACTIVE'},decode:()=>null})
      changed()
    }catch(failure){setError(catalogMessage(failure,true))}
    finally{setBusy(false)}
  }
  return <>
    <PageHeader title={resource==='warehouses'?t("Warehouses"):t("Warehouse locations")}/>
    {resource==='locations'&&<p><EntityReference resource="warehouses" id={warehouse}/> {t(" · flat location directory")}</p>}
    {error&&<Notification error>{t(error)}</Notification>}
    {id?<Button className="secondary" onClick={()=>{const next=new URLSearchParams(params);next.delete('id');setParams(next)}}>{t("Back to list")}</Button>:
      <form className="catalog-filters" onSubmit={apply}>
        <label>{t("Search")}<Input type="search" name="search" maxLength={80}/></label>
        <label>{t("Status")}<Select name="status"><option value="ACTIVE">{t("Active")}</option><option value="INACTIVE">{t("Inactive")}</option><option value="ALL">{t("All")}</option></Select></label>
        <label>{t("Sort")}<Select name="sort">{['id,asc','id,desc','code,asc','name,asc','name,desc'].map(v=><option key={v} value={v}>{({'id,asc':t("Oldest first"),'id,desc':t("Newest first"),'code,asc':t("Code A to Z"),'name,asc':t("Name A to Z"),'name,desc':t("Name Z to A")} as Record<string,string>)[v]}</option>)}</Select></label>
        <Button type="submit">{t("Apply filters")}</Button>
        {writable&&(resource==='locations'||global)&&<Button onClick={()=>setForm('new')}>{t("Create record")}</Button>}
      </form>}
    {!result.data?<ReadFeedback error={result.error} retry={result.refresh}/>:
      id&&row?<Card><h2><code>{row.code}</code> · {row.name}</h2>
        <dl className="catalog-detail">{Object.entries(row).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{display(value)}</dd></div>)}</dl>
        <div className="catalog-actions">
          {writable&&<Button onClick={()=>setForm(row)}>{t("Edit record")}</Button>}
          {writable&&(resource==='locations'||global)&&<Button disabled={busy||Boolean(error)} onClick={()=>setConfirm(true)}>{t("Change status")}</Button>}
          {error&&<Button onClick={()=>{setError('');changed()}}>{t("Reload record")}</Button>}
          {resource==='warehouses'&&grants.includes('LOCATION_READ')&&<Link to={'/workspace/locations?warehouse='+row.id}>{t("Locations")}</Link>}
          {resource==='warehouses'&&row.status==='ACTIVE'&&grants.includes('INVENTORY_READ')&&<Button onClick={()=>scope.choose(String(row.id),false)}>{t("Use as inventory scope")}</Button>}
        </div>
      </Card>:result.data.rows.length?<><Table aria-label={resource}><thead><tr><th>{t("Code")}</th><th>{t("Name")}</th><th>{t("Status")}</th></tr></thead>
        <tbody>{result.data.rows.map(item=><tr key={String(item.id)}><td><Button className="secondary" onClick={()=>{const next=new URLSearchParams(params);next.set('id',String(item.id));setParams(next)}}>{item.code}</Button></td><td>{item.name}</td><td><Status>{item.status}</Status></td></tr>)}</tbody></Table>
        <Pagination page={page} hasNext={BigInt((page+1)*20)<result.data.total} change={setPage}/></>:<EmptyState>{t("No authorized records match this view.")}</EmptyState>}
    {form&&<CatalogForm resource={resource} row={form==='new'?null:form} path={form==='new'?base:`${base}/${form.id}`}
      close={()=>setForm(null)} saved={changed} reload={changed}/>}
    {confirm&&row&&<ConfirmationDialog title={t("Change operational status")} close={()=>setConfirm(false)} confirm={()=>void transition()}>
      <p>{t("Set ")}{row.code} {t(" to ")}{row.status==='ACTIVE'?'INACTIVE':'ACTIVE'}{t("? Stock, reservations and open documents can block deactivation.")}</p>
    </ConfirmationDialog>}
  </>
}
