import { t, useLocale } from '../../shared/i18n/locale'
import { DocumentDetail, DocumentList, WorkflowEvidence } from './DocumentView'
import {ReferencePicker,Lookup,OrderPicker} from '../catalog/Lookup'
import { useState,type FormEvent } from 'react'
import { Link,useSearchParams } from 'react-router'
import { int64 } from '../../shared/api/numbers'
import { useAuth } from '../auth/auth-context'
import { useWarehouseScope } from '../../app/warehouse-scope'
import { Button,Card,ConfirmationDialog,EmptyState,Input,Notification,PageHeader,Pagination,Select,Unauthorized } from '../../shared/ui/controls'
import { query } from '../catalog/contracts'
import { useCatalogRead,catalogMessage } from '../catalog/read'
import { ReadFeedback } from '../catalog/ReadFeedback'
import { decodeFacts,documentPath,facts,prefixes,rows,text,type Facts,type Kind } from './contracts'
import { FactView } from './FactView'
import { DocumentEditor } from './DocumentEditor'
import { Posting } from './Posting'

export function PurchasingPage({kind}:{kind:Kind}){
  useLocale()

 const {state}=useAuth()
 const scope=useWarehouseScope()
 if(state.status!=='authenticated'||!state.user.permissions.includes(prefixes[kind]+'_READ'))return <Unauthorized/>
 if(!scope.selection||scope.selection==='all')return <><PageHeader title={kind==='purchase-orders'?t("Purchase orders"):t("Goods receipts")}/><EmptyState>{t("Select an active authorized warehouse to work with purchasing documents.")}</EmptyState></>
 return <PurchasingWorkspace key={kind+scope.selection+JSON.stringify(state.user)} kind={kind} warehouse={scope.selection}/>
}
function Fulfillment({id,revision,warehouse}:{id:string;revision:number;warehouse:string}){
  useLocale()

 const {state}=useAuth()
 const grants=state.status==='authenticated'?state.user.permissions:[]
 const [page,setPage]=useState(0)
 const [receipt,setReceipt]=useState('')
 const result=useCatalogRead(query(`/purchase-orders/${id}/fulfillment`,{page,size:20,receiptId:receipt}),revision,
  value=>facts(decodeFacts(value,grants.includes('PURCHASE_COST_READ'))))
 return <Card><h2>{t("Purchase fulfillment")}</h2>
  {grants.includes('GOODS_RECEIPT_READ')&&<form className="catalog-filters" onSubmit={event=>{event.preventDefault();setReceipt(String(new FormData(event.currentTarget).get('receipt')??''));setPage(0)}}>
   <Lookup name="receipt" label={t("Receipt filter")} path="/goods-receipts" grant="GOODS_RECEIPT_READ" searchKey="code" filters={{purchaseOrderId:id}} optional/><Button type="submit">{t("Filter receipt history")}</Button>
  </form>}
  {!result.data?<ReadFeedback error={result.error} retry={result.refresh}/>:<>
   <WorkflowEvidence value={result.data} warehouse={warehouse}/>
   {result.data.trace&&<Pagination page={page} hasNext={BigInt((page+1)*20)<BigInt(text(facts(result.data.trace).totalElements))} change={setPage}/>}
  </>}
 </Card>
}
function PurchasingWorkspace({kind,warehouse}:{kind:Kind;warehouse:string}){
  useLocale()

 const {session,state}=useAuth()
 const grants=state.status==='authenticated'?state.user.permissions:[]
 const financial=grants.includes('PURCHASE_COST_READ')
 const receipt=kind==='goods-receipts'
 const prefix=prefixes[kind]
 const [params,setParams]=useSearchParams()
 const id=params.get('id')??''
 const [revision,revise]=useState(0)
 const [page,setPage]=useState(0)
 const [filters,setFilters]=useState<Record<string,string>>({})
 const [edit,setEdit]=useState(false)
 const [action,setAction]=useState('')
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [reason,setReason]=useState('')
 const [reviewed,setReviewed]=useState(false)
 const path=id?documentPath(kind,id):query(documentPath(kind),{...filters,warehouseId:warehouse,page,size:20})
 const result=useCatalogRead(path,revision,value=>facts(decodeFacts(value,financial)),true)
 const header=id&&result.data?facts(result.data[receipt?'receipt':'order']):null
 const blockedScope=header&&text(header.warehouseId)!==warehouse
 const status=text(header?.status)
 const resolve=grants.includes('UNIT_READ')&&grants.includes('PRODUCT_READ')
 const canEdit=grants.includes(prefix+'_UPDATE')&&status==='DRAFT'
 function changed(){revise(n=>n+1)}
 function open(documentId:string){setParams({id:documentId});setEdit(false);setError('');setReviewed(false)}
 async function transition(){
  if(!header||busy)return
  if(action==='cancel'&&!reason.trim()){setError(t("Enter a cancellation reason."));setAction('');return}
  const verb=action;setAction('');setBusy(true);setError('')
  try{
   const body:Record<string,unknown>={version:int64(text(header.version))}
   if(verb==='cancel')body.reason=reason
   if(receipt&&verb==='submit'&&result.data)body.reviewedPackagingLineIds=rows(result.data.packagingReviewRequired).map(row=>int64(text(row.receiptLineId)))
   await session.api({path:`${documentPath(kind,id)}/${verb}`,method:'POST',body,decode:()=>null})
   changed();setReviewed(false)
  }catch(failure){setError(catalogMessage(failure,true))}
  finally{setBusy(false)}
 }
 function apply(event:FormEvent<HTMLFormElement>){
  event.preventDefault();setFilters(Object.fromEntries([...new FormData(event.currentTarget)].map(([key,v])=>[key,String(v)])));setPage(0)
 }
 return <>
  <PageHeader title={receipt?t("Goods receipts"):t("Purchase orders")}/>
  {error&&<Notification error>{t(error)} {t(" Reload and review the current document before another attempt.")}</Notification>}
  {id?<Button className="secondary" onClick={()=>{setParams({});setError('')}}>{t("Back to documents")}</Button>:
   <Card><form className="catalog-filters" onSubmit={apply}>
    <label>{t("Exact document code")}<Input name="code" maxLength={60}/></label><ReferencePicker name="supplierId" label={t("Supplier")} resource="suppliers" optional/>
    {receipt&&<OrderPicker name="purchaseOrderId" label={t("Purchase order")} warehouse={warehouse} confirmedOnly={false} optional/>}
    <label>{t("Status")}<Select name="status"><option value="">{t("All statuses")}</option>{['DRAFT','PENDING_APPROVAL','CONFIRMED','COMPLETED','CANCELLED'].map(v=><option key={v} value={v}>{t(v)}</option>)}</Select></label>
    <details className="advanced-filters"><summary>{t("Dates and sorting")}</summary><div className="catalog-filters"><label>{t("Created from (ISO)")}<Input name="createdFrom"/></label><label>{t("Created before (ISO)")}<Input name="createdBefore"/></label>
    <label>{t("Sort")}<Select name="sort">{['createdAt,desc','createdAt,asc','code,asc','code,desc','status,asc','status,desc'].map(v=><option key={v} value={v}>{t(v)}</option>)}</Select></label>
    </div></details><Button type="submit">{t("Apply filters")}</Button>
   </form></Card>}
  {!id&&grants.includes(prefix+'_CREATE')&&(!receipt||grants.includes('PURCHASE_ORDER_READ'))&&<Button onClick={()=>setEdit(true)}>{t("Create draft")}</Button>}
  {!result.data?<ReadFeedback error={result.error} retry={result.refresh}/>:
   blockedScope?<EmptyState>{t("Select this document’s authorized warehouse to continue.")}</EmptyState>:
   !id?<>
    {rows(result.data.content).length===0?<EmptyState>{t("No documents match the selected warehouse and filters.")}</EmptyState>:
      <DocumentList data={rows(result.data.content)} open={open} warehouse={warehouse} label={receipt?t("Goods receipts"):t("Purchase orders")}/>}
    <Pagination page={page} hasNext={BigInt((page+1)*20)<BigInt(text(result.data.totalElements))} change={setPage}/>
   </>:header&&<>
    <Card><DocumentDetail detail={result.data} header={header} warehouse={warehouse}/></Card>
    <div className="catalog-actions">
     {canEdit&&<Button disabled={busy} onClick={()=>setEdit(true)}>{t("Edit draft")}</Button>}
     {status==='DRAFT'&&grants.includes(prefix+'_UPDATE')&&resolve&&<Button disabled={busy||Boolean(error)||receipt&&rows(result.data.packagingReviewRequired).length>0&&!reviewed} onClick={()=>setAction('submit')}>{t("Submit")}</Button>}
     {status==='PENDING_APPROVAL'&&grants.includes(prefix+'_APPROVE')&&<Button disabled={busy||Boolean(error)} onClick={()=>setAction('approve')}>{t("Approve")}</Button>}
     {['DRAFT','PENDING_APPROVAL','CONFIRMED'].includes(status)&&grants.includes(receipt?(status==='DRAFT'?'GOODS_RECEIPT_UPDATE':'GOODS_RECEIPT_APPROVE'):'PURCHASE_ORDER_CANCEL')&&
       <Button disabled={busy||Boolean(error)} className="secondary" onClick={()=>setAction('cancel')}>{t("Cancel document")}</Button>}
     <Button className="secondary" onClick={()=>{setError('');changed()}}>{t("Reload current document")}</Button>
     {!receipt&&status==='CONFIRMED'&&grants.includes('GOODS_RECEIPT_CREATE')&&grants.includes('GOODS_RECEIPT_READ')&&
       <Link to={'/workspace/goods-receipts?source='+id}>{t("Receive this purchase order")}</Link>}
    </div>
    {receipt&&rows(result.data.packagingReviewRequired).length>0&&status==='DRAFT'&&<label className="catalog-check">
      <Input type="checkbox" checked={reviewed} onChange={event=>setReviewed(event.target.checked)}/>{t("I reviewed each disclosed packaging difference against the saved receipt conversion.")}</label>}
    {receipt&&['CONFIRMED','COMPLETED'].includes(status)&&grants.includes('GOODS_RECEIPT_COMPLETE')&&resolve&&<Posting key={id} header={header} detail={result.data} changed={changed}/>}
    {!receipt&&<Fulfillment id={id} revision={revision} warehouse={warehouse}/>}
    {receipt&&grants.includes('PURCHASE_ORDER_READ')&&<Link to={'/workspace/purchase-orders?id='+header.purchaseOrderId}>{t("Source purchase order and fulfillment")}</Link>}
    {receipt&&grants.includes('BATCH_MANAGE')&&<BatchRegistration warehouse={warehouse}/>}
   </>}
  {(edit||!id&&params.get('source'))&&<DocumentEditor kind={kind} detail={id?result.data:undefined} sourceId={params.get('source')??undefined}
    close={()=>{setEdit(false);if(params.has('source'))setParams({})}} saved={documentId=>{open(documentId);changed()}}/>}
  {action&&header&&<ConfirmationDialog title={t(action)+t(' document')} close={()=>setAction('')} confirm={()=>void transition()}>
    <p>{t("Confirm ")}{action} {t(" for ")}{text(header.code)} {t(" at version ")}{text(header.version)}.</p>
    {action==='cancel'&&<label>{t("Cancellation reason")}<Input required maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label>}
  </ConfirmationDialog>}
 </>
}
function BatchRegistration({warehouse}:{warehouse:string}){
  useLocale()

 const {session}=useAuth()
 const [result,setResult]=useState<Facts|null>(null)
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 async function register(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(busy)return
  try{
   const data=new FormData(event.currentTarget)
   const body:Record<string,unknown>={warehouseId:int64(warehouse),productId:int64(String(data.get('productId'))),batchNumber:String(data.get('batchNumber'))}
   for(const key of ['manufacturedOn','expiresOn'])if(data.get(key))body[key]=String(data.get(key))
   setBusy(true);setError('')
   setResult(await session.api({path:'/inventory/batches',method:'POST',body,decode:value=>facts(decodeFacts(value,false))}))
  }catch(failure){setError(catalogMessage(failure,true))}finally{setBusy(false)}
 }
 return <details><summary>{t("Register immutable batch identity")}</summary><form className="catalog-filters" onSubmit={register}>
  <ReferencePicker name="productId" label={t("Product ID")} resource="products"/>
  <label>{t("Exact batch number")}<Input name="batchNumber" required maxLength={100}/></label>
  <label>{t("Manufactured on")}<Input name="manufacturedOn" type="date"/></label><label>{t("Expires on")}<Input name="expiresOn" type="date"/></label>
  <Button type="submit" disabled={busy}>{t("Register batch")}</Button></form>
  {error&&<Notification error>{t(error)}</Notification>}{result&&<><p>{t("Use this batch ID in the receipt draft.")}</p><FactView value={result}/></>}
 </details>
}
