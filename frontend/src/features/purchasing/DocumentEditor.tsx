import { t, useLocale } from '../../shared/i18n/locale'
import { ScopedWarehousePicker } from '../catalog/ScopedWarehousePicker'
import { DocumentCell, SourceLineOption } from './DocumentView'
import { ConversionPreview } from './ConversionPreview'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link,useBlocker } from 'react-router'
import { Button, Dialog, Input, Notification, Select } from '../../shared/ui/controls'
import { useAuth } from '../auth/auth-context'
import { ReferencePicker,LocationPicker,BatchPicker,OrderPicker } from '../catalog/Lookup'
import { exactDecimal } from '../catalog/contracts'
import { useCatalogRead, catalogMessage } from '../catalog/read'
import { useWarehouseScope } from '../../app/warehouse-scope'
import { int64 } from '../../shared/api/numbers'
import { decodeFacts, documentPath, facts, lineInputs, rows, text, type Facts, type Kind } from './contracts'
import { FactView } from './FactView'

type DraftLine={key:string; original?:Facts; values:Facts}
function draftLines(kind:Kind,detail?:Facts):DraftLine[]{
 if(!detail)return []
 return rows(detail.lines).map(line=>({key:crypto.randomUUID(),original:line,values:kind!=='goods-receipts'?{...line}:{
   ...line,...facts(line.conversion)}}))
}
export function DocumentEditor({kind,detail,sourceId,close,saved}:{kind:Kind;detail?:Facts;sourceId?:string;close:()=>void;saved:(id:string)=>void}){
  useLocale()

 const {session,state}=useAuth()
 const grants=state.status==='authenticated'?state.user.permissions:[]
 const scope=useWarehouseScope()
 const receipt=kind==='goods-receipts'
 const sales=kind==='sales-orders'
 const header=detail?facts(detail[receipt?'receipt':'order']):undefined
 const [draftWarehouse,setDraftWarehouse]=useState(text(header?.warehouseId)||scope.selection)
 const [lines,setLines]=useState(()=>draftLines(kind,detail))
 const [removed,setRemoved]=useState<string[]>([])
 const [source,setSource]=useState(sourceId??(header?text(header.purchaseOrderId):''))
 const [dirty,setDirty]=useState(false)
 const [busy,setBusy]=useState(false)
 const [discard,setDiscard]=useState(false)
 const [error,setError]=useState('')
 const [blocked,setBlocked]=useState(false)
 const summary=useRef<HTMLDivElement>(null)
 const unsaved=useRef(false)
 const blocker=useBlocker(()=>unsaved.current)
 const commercial=grants.includes(sales?'SALES_PRICE_WRITE':'PURCHASE_PRICE_WRITE')
 const resolve=grants.includes('UNIT_READ')&&grants.includes('PRODUCT_READ')
 const sourceResult=useCatalogRead(receipt&&source?`/purchase-orders/${source}`:null,0,
   value=>facts(decodeFacts(value,grants.includes(sales?'SALES_PRICE_READ':'PURCHASE_COST_READ'))))
 const fulfillment=useCatalogRead(receipt&&source?`/purchase-orders/${source}/fulfillment`:null,0,
   value=>facts(decodeFacts(value,grants.includes(sales?'SALES_PRICE_READ':'PURCHASE_COST_READ'))))
 const order=sourceResult.data?facts(sourceResult.data.order):null
 const sourceLines=sourceResult.data?rows(sourceResult.data.lines):[]
 useEffect(()=>{
  if(!dirty&&!busy)return
  const handler=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
  window.addEventListener('beforeunload',handler)
  return ()=>window.removeEventListener('beforeunload',handler)
 },[dirty,busy])
 function update(key:string,field:string,value:string){
   unsaved.current=true;setDirty(true);setLines(current=>current.map(line=>line.key===key?{...line,values:{...line.values,[field]:value}}:line))
 }
 function requestClose(){if(busy)return;if(dirty)setDiscard(true);else close()}
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  if(busy||blocked)return
  try{
    const data=new FormData(event.currentTarget)
    const body:Record<string,unknown>={}
    if(header)body.version=int64(text(header.version))
    if(receipt){
      if(!header)body.purchaseOrderId=int64(source)
      const date=String(data.get('receivedAt')??'')
      if(date) {if(!Number.isFinite(Date.parse(date))||!/(Z|[+-]\d\d:\d\d)$/.test(date))throw new Error(t("Use an ISO receipt timestamp with an offset."));body.receivedAt=date}
      else if(header)body.clearReceivedAt=true
    }else{
      const warehouse=String(data.get('warehouseId'))
      const supplier=String(data.get(sales?'customerId':'supplierId'))
      if(!header||warehouse!==text(header.warehouseId))body.warehouseId=int64(warehouse)
      if(!header||supplier!==text(header[sales?'customerId':'supplierId']))body[sales?'customerId':'supplierId']=int64(supplier)
      const expected=String(data.get(sales?'requestedDeliveryOn':'expectedDeliveryOn')??'')
      if(expected)body[sales?'requestedDeliveryOn':'expectedDeliveryOn']=expected
      else if(header)body[sales?'clearRequestedDeliveryOn':'clearExpectedDeliveryOn']=true
    }
    const note=String(data.get('note')??'')
    if(note)body.note=note
    else if(header)body.clearNote=true
    const changes=lines.filter(line=>!line.original||JSON.stringify(line.values)!==JSON.stringify(receipt?{...line.original,...facts(line.original.conversion)}:line.original))
    body.lines=changes.map(line=>{
      const values={...line.values}
      const quantityKey=receipt?'enteredQuantity':'quantity'
      function validate(field:string,label:string){
        const value=text(values[field]).trim()
        try { exactDecimal(value,14,6,true) }
        catch(error){
          if(!(error instanceof Error))throw error
          throw new Error(t("Line ")+(lines.indexOf(line)+1)+' - '+label+' - '+error.message,{cause:error})
        }
        values[field]=value
      }
      validate(quantityKey,t("Quantity"))
      if(!receipt&&values.unitPrice)validate('unitPrice',(sales?t("Sales"):t("Purchase"))+t(" unit price (VND)"))
      return lineInputs(kind,values,line.original)
    })
    if(removed.length)body.removeLineIds=removed.map(int64)
    setBusy(true);setError('')
    const response=await session.api({path:documentPath(kind,header?text(header.id):undefined),
      method:header?'PATCH':'POST',body,decode:value=>facts(decodeFacts(value,grants.includes(sales?'SALES_PRICE_READ':'PURCHASE_COST_READ')))})
    unsaved.current=false
    saved(text(facts(response[receipt?'receipt':'order']).id))
  }catch(failure){
    setError(failure instanceof Error&&!( 'status' in failure)?failure.message:catalogMessage(failure,true))
    if(failure && typeof failure==='object' && 'status' in failure && [0,403,409].includes(Number(failure.status)))setBlocked(true)
    requestAnimationFrame(()=>summary.current?.focus())
  }finally{setBusy(false)}
 }
 return <Dialog title={(header?t("Edit "):t("Create "))+(receipt?t("goods receipt"):sales?t("sales order"):t("purchase order"))} close={requestClose}>
   {(discard||blocker.state==='blocked')&&<div className="notice"><p>{t("Discard unsaved changes?")}</p>
     <Button onClick={()=>{unsaved.current=false;if(blocker.state==='blocked')blocker.proceed();close()}}>{t("Discard changes")}</Button>{' '}
     <Button onClick={()=>{setDiscard(false);if(blocker.state==='blocked')blocker.reset()}}>{t("Keep editing")}</Button></div>}
   <form className="document-editor" onSubmit={save} onChange={event=>{if(event.target instanceof HTMLInputElement&&event.target.type==='search')return;unsaved.current=true;setDirty(true)}}>
    <fieldset disabled={busy||discard||blocker.state==='blocked'} className="catalog-fields">
      {receipt?<OrderPicker name="sourceOrder" label={t("Confirmed purchase order ID")} warehouse={scope.selection} value={source} disabled={Boolean(header||sourceId)} onPick={value=>{setSource(value);setLines([])}}/>:<>
       <ScopedWarehousePicker name="warehouseId" label={t("Warehouse")} value={draftWarehouse} onPick={setDraftWarehouse}/>
       <ReferencePicker name={sales?'customerId':'supplierId'} label={sales?t("Customer"):t("Supplier")} resource={sales?'customers':'suppliers'} value={text(header?.[sales?'customerId':'supplierId'])} disabled={Boolean(header&&!commercial)}/>
      </>}
      <label>{receipt?t("Received at (ISO offset)"):sales?t("Requested delivery"):t("Expected delivery")}<Input name={receipt?'receivedAt':sales?'requestedDeliveryOn':'expectedDeliveryOn'} type={receipt?'text':'date'}
        defaultValue={text(header?.[receipt?'receivedAt':sales?'requestedDeliveryOn':'expectedDeliveryOn'])}/></label>
      <label>{t("Note")}<textarea name="note" maxLength={2000} defaultValue={text(header?.note)}/></label>
    </fieldset>
    {receipt&&order&&<div className="document-context"><DocumentCell field="warehouseId" value={order.warehouseId}/><DocumentCell field="supplierId" value={order.supplierId}/><DocumentCell field="status" value={order.status}/></div>}
    {receipt&&Boolean(sourceResult.error)&&<Notification error>{catalogMessage(sourceResult.error)}</Notification>}
    {receipt&&fulfillment.data&&<details><summary>{t("Authoritative ordered, posted and outstanding quantities")}</summary><FactView value={fulfillment.data}/></details>}
    {receipt&&grants.includes('BATCH_READ')&&<p><Link to="/workspace/batches" target="_blank" rel="noopener">{t("Look up existing authorized batches")}</Link></p>}
    <h2>{t("Document lines")}</h2>
    {lines.map((line,index)=><fieldset key={line.key} disabled={busy||blocked} className="surface document-line-editor" aria-describedby={error?'purchasing-editor-error':undefined}>
      <legend>{t("Line ")}{index+1}{line.original?t(" · ID ")+text(line.original.id):t(" · New")}</legend>
      {receipt?<>
        <label>{t("Source purchase order line")}<Select aria-label={t("Source purchase order line")} required value={text(line.values.purchaseOrderLineId)}
          disabled={Boolean(line.original)} onChange={event=>update(line.key,'purchaseOrderLineId',event.target.value)}>
          <option value="">{t("Select source line")}</option>{sourceLines.map(item=><SourceLineOption key={text(item.id)} line={item}/>)}</Select></label>
        <LocationPicker name={'location-'+line.key} label={t("Receipt location")} warehouse={text(order?.warehouseId)} value={text(line.values.locationId)} onPick={value=>update(line.key,'locationId',value)}/>
        <BatchPicker name={'batch-'+line.key} label={t("Batch (tracked products)")} warehouse={text(order?.warehouseId)} product={text(sourceLines.find(item=>item.id===line.values.purchaseOrderLineId)?.productId)} optional value={text(line.values.batchId)} onPick={value=>update(line.key,'batchId',value)}/>
      </>:<ReferencePicker name={'product-'+line.key} label={t("Product")} resource="products" value={text(line.values.productId)} disabled={!commercial} onPick={value=>update(line.key,'productId',value)}/>}
      <ReferencePicker name={'unit-'+line.key} label={receipt?t("Entered unit ID"):t("Order unit ID")} resource="units" disabled={!receipt&&!commercial} value={text(line.values[receipt?'enteredUnitId':'orderUnitId'])} onPick={value=>update(line.key,receipt?'enteredUnitId':'orderUnitId',value)}/>
      <label>{t("Quantity")}<Input required inputMode="decimal" value={text(line.values[receipt?'enteredQuantity':'quantity'])}
        onChange={event=>update(line.key,receipt?'enteredQuantity':'quantity',event.target.value)}/></label>
      {!receipt&&commercial&&<label>{sales?t("Sales"):t("Purchase")} {t(" unit price (VND)")}<Input required={!line.original} inputMode="decimal" value={text(line.values.unitPrice)}
        onChange={event=>update(line.key,'unitPrice',event.target.value)}/></label>}
      {resolve&&<ConversionPreview key={JSON.stringify(line.values)} productId={receipt?text(sourceLines.find(item=>item.id===line.values.purchaseOrderLineId)?.productId):text(line.values.productId)}
        unitId={text(line.values[receipt?'enteredUnitId':'orderUnitId'])} quantity={text(line.values[receipt?'enteredQuantity':'quantity']).trim()}/>}
      {line.original&&<details><summary>{t("Saved conversion snapshot")}</summary><FactView value={receipt?facts(line.original.conversion):line.original}/></details>}
      <Button className="secondary" onClick={()=>{unsaved.current=true;setDirty(true);if(line.original)setRemoved(ids=>[...ids,text(line.original!.id)]);setLines(current=>current.filter(item=>item.key!==line.key))}}>{t("Remove line")}</Button>
    </fieldset>)}
    {resolve&&(receipt||commercial)&&<Button disabled={busy||lines.length>=200||receipt&&order?.status!=='CONFIRMED'} onClick={()=>{unsaved.current=true;setDirty(true);setLines(current=>[...current,{key:crypto.randomUUID(),values:{}}])}}>{t("Add line")}</Button>}
    {error&&<div id="purchasing-editor-error" ref={summary} tabIndex={-1}><Notification error>{t(error)}</Notification></div>}
    <div className="catalog-actions document-editor-actions"><Button type="submit" disabled={busy||blocked}>{busy?t("Saving…"):t("Save draft")}</Button>
      <Button disabled={busy} className="secondary" onClick={requestClose}>{t("Cancel")}</Button>
      {blocked&&<p>{t("Close this editor and reload the current document before reviewing another attempt.")}</p>}
    </div>
   </form>
 </Dialog>
}
