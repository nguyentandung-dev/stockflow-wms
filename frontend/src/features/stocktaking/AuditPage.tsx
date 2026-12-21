import { t, useLocale, useDisplayTimeZone } from '../../shared/i18n/locale'
import {useState,type FormEvent} from 'react'
import {Link} from 'react-router'
import {useAuth} from '../auth/auth-context'
import {useWarehouseScope} from '../../app/warehouse-scope'
import {useCatalogRead} from '../catalog/read'
import {query} from '../catalog/contracts'
import {rows,text} from '../purchasing/contracts'
import {ReadFeedback} from '../catalog/ReadFeedback'
import {Button,Card,EmptyState,Input,PageHeader,Select,Unauthorized} from '../../shared/ui/controls'
import {auditFacts,entityRoutes} from './contracts'
import {EntityReference} from '../catalog/EntityReference'
import {heading} from '../inventory/contracts'
import {Status} from '../../shared/ui/controls'
import {Lookup} from '../catalog/Lookup'
export function AuditPage(){
  useLocale()

 const {state}=useAuth();const scope=useWarehouseScope()
 if(state.status!=='authenticated'||!state.user.permissions.includes('AUDIT_READ'))return <Unauthorized/>
 return <AuditWorkspace key={JSON.stringify(state.user)+scope.selection}/>
}
function AuditWorkspace(){
 const locale=useLocale()
 const timeZone=useDisplayTimeZone()
 const timestampLabel=t("Timestamp")+' ('+(timeZone==="UTC"?"UTC":"UTC+07")+')'
 const timestamp=new Intl.DateTimeFormat(locale==='vi'?'vi-VN':'en-GB',{
   timeZone,day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
 })
 const [reset,resetFields]=useState(0)

 const scope=useWarehouseScope();const [filters,setFilters]=useState<Record<string,string>>({warehouseId:scope.selection==='all'?'':scope.selection})
 const [entityType,setEntityType]=useState('')
 const entityPath=entityType==='LOCATION'?(scope.selection&&scope.selection!=='all'?`/warehouses/${scope.selection}/locations` as const:null):Object.hasOwn(entityRoutes,entityType)&&entityType!=='STOCKTAKING_SESSION'?`/${entityRoutes[entityType]}` as `/${string}`:null
 const sourceGrant:Record<string,string>={PURCHASE_ORDER:'PURCHASE_ORDER_READ',GOODS_RECEIPT:'GOODS_RECEIPT_READ',SALES_ORDER:'SALES_ORDER_READ',GOODS_ISSUE:'GOODS_ISSUE_READ',STOCK_TRANSFER:'STOCK_TRANSFER_READ',STOCK_ADJUSTMENT:'STOCK_ADJUSTMENT_READ',WAREHOUSE:'WAREHOUSE_READ',LOCATION:'LOCATION_READ'}
 const [cursor,setCursor]=useState('');const [history,setHistory]=useState<string[]>([]);const result=useCatalogRead(query('/operational-audit',{...filters,beforeId:cursor,limit:20}),0,auditFacts)
 const warehouse=scope.options.find(option=>option.id===filters.warehouseId)
 function apply(values:Record<string,string>){
   setFilters(values)
   setCursor('')
   setHistory([])
 }
 function filter(event:FormEvent<HTMLFormElement>){
   event.preventDefault()
   apply(Object.fromEntries([...new FormData(event.currentTarget)].map(([key,value])=>[key,String(value)])))
 }
 function clear(){
   setEntityType('')
   resetFields(n=>n+1)
   apply({warehouseId:scope.selection==='all'?'':scope.selection})
 }
 return <><PageHeader title={t("Operational audit")}/><Card>
 <form className="audit-filters" onSubmit={filter} onReset={clear}>
 <div className="audit-toolbar">
  <label>{t("Entity type")}<Select name="entityType" aria-label={t("Entity type")} value={entityType} onChange={e=>setEntityType(e.target.value)}><option value="">{t("All authorized entities")}</option>{Object.keys(entityRoutes).map(v=><option key={v} value={v}>{t(v)}</option>)}</Select></label>
  <Lookup key={reset+entityType+scope.selection} name="entityId" label={t("Entity ID")} path={entityPath} grant={sourceGrant[entityType]??'AUDIT_READ'} searchKey={['WAREHOUSE','LOCATION'].includes(entityType)?'search':'code'} optional/>
  <div className="filter-buttons">
    <Button type="submit">{t("Filter audit")}</Button>
    <Button type="reset" className="secondary">{t("Clear filters")}</Button>
  </div>
 </div>
  <details className="redesign-advanced"><summary>{t("More filters")}</summary><div className="catalog-filters">
  <details className="advanced-filters"><summary>{t("Actor filter")}</summary><div className="catalog-filters"><Lookup key={reset} name="actorId" label={t("Actor ID")} path="/users" grant="USER_READ" optional/></div></details>
  <label>{t("Exact action")}<Input name="action" placeholder="STOCKTAKING_REVIEWED"/></label>
  <label>{t("Audit warehouse")}<Select aria-label={t("Audit warehouse")} name="warehouseId" defaultValue={scope.selection==='all'?'':scope.selection}><option value="">{t("All authorized warehouses")}</option>{scope.options.map(w=><option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</Select></label>
  <label>{t("From timestamp (inclusive)")}<Input name="from" placeholder="2026-12-09T00:00:00+07:00"/></label><label>{t("To timestamp (exclusive)")}<Input name="to" placeholder="2026-12-10T00:00:00+07:00"/></label></div></details>
 </form>
 {Object.entries(filters).some(([key,value])=>key!=='warehouseId'&&value) && <dl className="redesign-applied" aria-label={t("Applied filters")}>
 {Object.entries({entityType:"Entity type",entityId:"Entity ID",actorId:"Actor ID",action:"Exact action",
 from:"From timestamp (inclusive)",to:"To timestamp (exclusive)"}).map(([key,label])=>
   filters[key] ? <div key={key}><dt>{t(label)}</dt><dd>{key==="entityType"?t(filters[key]):filters[key]}</dd></div> : null)}
 </dl>}</Card>{!result.data?<ReadFeedback error={result.error} retry={result.refresh}/>:<Card>
 <div className="audit-context">
   <strong>{t("Audit warehouse")} · {warehouse?warehouse.code+' · '+warehouse.name:t("All authorized warehouses")}</strong>
   <span>{t("Trusted business metadata only. Audit events are read-only.")}</span>
 </div>
 {!rows(result.data.events).length?<EmptyState>{t("No authorized audit events match.")}</EmptyState>:<div className="table-scroll" role="region" tabIndex={0} aria-label={t("Operational audit events; scroll horizontally")}><table className="redesign-records audit-events" role="table"><caption>{t("Trusted business lifecycle events | newest first")}</caption><thead role="rowgroup"><tr role="row">{["Timestamp","Action","Entity","Warehouse","Evidence"].map(v=><th role="columnheader" key={v}>{v==="Timestamp"?timestampLabel:t(v)}</th>)}</tr></thead><tbody role="rowgroup">
 {rows(result.data.events).map(row=>{
 const exact=text(row.createdAt)
 const date=new Date(exact)
 return <tr role="row" key={text(row.id)}>
 <td role="cell" data-label={timestampLabel}><time dateTime={exact} title={exact}>{Number.isFinite(date.getTime())?timestamp.format(date):exact}</time></td>
 <td role="cell" data-label={t("Action")}><Status>{heading(text(row.action).toLowerCase())}</Status></td>
 <td role="cell" data-label={t("Entity")}>{entityRoutes[text(row.entityType)]?<Link to={'/workspace/'+entityRoutes[text(row.entityType)]+'?id='+encodeURIComponent(text(row.entityId))}>{text(row.entityType)} {text(row.entityId)}</Link>:text(row.entityType)}</td>
 <td role="cell" data-label={t("Warehouse")}>{row.warehouseId?<EntityReference resource="warehouses" id={text(row.warehouseId)}/>:t("No warehouse recorded")}{row.destinationWarehouseId?' → '+text(row.destinationWarehouseId):''}</td>
 <td role="cell"><details><summary>{t("Evidence")}</summary><dl>
 <dt>{t("Exact timestamp")}</dt><dd>{exact}</dd>
 <dt>{t("Display time zone")}</dt><dd>{timeZone}</dd>
 <dt>{t("Event")}</dt><dd>{text(row.id)}</dd><dt>{t("Actor")}</dt><dd>{text(row.actorId)||t("Historical actor unavailable")}</dd>
 <dt>{t("Exact action")}</dt><dd>{text(row.action)}</dd></dl></details></td></tr>})}

 </tbody></table></div>}
 <div className="audit-pages"><Button disabled={!cursor} onClick={()=>{setCursor('');setHistory([])}}>{t("Latest events")}</Button><Button disabled={!history.length} onClick={()=>{setCursor(history.at(-1)??'');setHistory(history.slice(0,-1))}}>{t("Newer events")}</Button>{text(result.data.nextBeforeId)&&<Button onClick={()=>{setHistory([...history,cursor]);setCursor(text(result.data!.nextBeforeId))}}>{t("Older events")}</Button>}</div><p>{t("Page ")}{history.length+1} | {rows(result.data.events).length} {t(" events. Raw audit payloads are never shown.")}</p>
 </Card>}</>
}

