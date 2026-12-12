import { t, useLocale } from '../../shared/i18n/locale'
import { ScopedWarehousePicker } from '../catalog/ScopedWarehousePicker'
import {useEffect,useRef,useState,type FormEvent} from 'react'
import {useBlocker} from 'react-router'
import {useAuth} from '../auth/auth-context'
import {useWarehouseScope} from '../../app/warehouse-scope'
import {ReferencePicker,LocationPicker,BatchPicker} from '../catalog/Lookup'
import {ConversionPreview} from '../purchasing/ConversionPreview'
import {facts,rows,text,type Facts} from '../purchasing/contracts'
import {catalogMessage} from '../catalog/read'
import {int64} from '../../shared/api/numbers'
import {Button,Dialog,Input,Notification,Select} from '../../shared/ui/controls'
import {detailDocument,operationLine,type OperationKind} from './contracts'
type Line={key:string;id?:string;values:Record<string,string>;original?:Facts}
export function OperationEditor({kind,detail,close,saved}:{kind:OperationKind;detail?:Facts;close:()=>void;saved:(id:string)=>void}){
  useLocale()

 const transfer=kind==='stock-transfers'
 const {session,state}=useAuth()
 const grants=state.status==='authenticated'?state.user.permissions:[]
 const scope=useWarehouseScope()
 const document=detail?facts(detail.document):null
 const [sourceWarehouse,setSourceWarehouse]=useState(text(document?.[transfer?'sourceWarehouseId':'warehouseId'])||scope.selection)
 const [destinationWarehouse,setDestinationWarehouse]=useState(text(document?.destinationWarehouseId)||scope.selection)
 const linked=Boolean(detail&&rows(detail.lines).some(row=>text(row.evidenceReference).startsWith('STOCKTAKING:')))
 const [lines,setLines]=useState<Line[]>(()=>detail?rows(detail.lines).map(row=>({key:crypto.randomUUID(),id:text(row.id),original:row,
  values:{...Object.fromEntries(Object.entries(row).filter(([,v])=>typeof v==='string')) as Record<string,string>,
   positiveUnitCost:row.financial?text(facts(row.financial).positiveUnitCost):''}})):[])
 const [removed,setRemoved]=useState<string[]>([])
 const [busy,setBusy]=useState(false)
 const [discard,setDiscard]=useState(false)
 const [error,setError]=useState('')
 const errorSummary=useRef<HTMLDivElement>(null)
 const [blocked,setBlocked]=useState(false)
 const dirty=useRef(false)
 const blocker=useBlocker(()=>dirty.current)
 const cost=grants.includes('STOCK_ADJUSTMENT_COST_WRITE')
 const resolver=grants.includes('PRODUCT_READ')&&grants.includes('UNIT_READ')
 useEffect(()=>{
  const warn=(event:BeforeUnloadEvent)=>{if(dirty.current){event.preventDefault();event.returnValue=''}}
  window.addEventListener('beforeunload',warn)
  return ()=>window.removeEventListener('beforeunload',warn)
 },[])
 function requestClose(){if(busy)return;if(dirty.current)setDiscard(true);else close()}
 function update(key:string,field:string,value:string){dirty.current=true;setLines(current=>current.map(row=>row.key===key?{...row,values:{...row.values,[field]:value}}:row))}
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(busy||blocked)return
  try{
   const data=new FormData(event.currentTarget)
   const body:Record<string,unknown>={}
   if(document)body.version=int64(text(document.version))
   else for(const key of transfer?['sourceWarehouseId','destinationWarehouseId']:['warehouseId'])body[key]=int64(String(data.get(key)))
   const date=String(data.get('documentDate')??'')
   if(date)body.documentDate=date;else if(document)body.clearDocumentDate=true
   const note=String(data.get('note')??'')
   if(note)body.note=note;else if(document)body.clearNote=true
   if(!transfer){const reason=String(data.get('reason')??'').trim();if(!reason)throw new Error(t("Provide an adjustment reason."));body.reason=reason}
   body.lines=lines.filter(line=>!line.original||JSON.stringify(line.values)!==JSON.stringify({
    ...Object.fromEntries(Object.entries(line.original).filter(([,v])=>typeof v==='string')),
    positiveUnitCost:line.original.financial?text(facts(line.original.financial).positiveUnitCost):''}))
    .map(line=>operationLine(kind,line.values,line.id))
   if(removed.length)body.removeLineIds=removed.map(int64)
   setBusy(true);setError('')
   const reply=await session.api({path:document?`/${kind}/${document.id}`:`/${kind}`,method:document?'PATCH':'POST',body,decode:value=>detailDocument(value,grants)})
   dirty.current=false;saved(text(facts(reply.document).id))
  }catch(failure){
   setError(failure instanceof Error&&!('status'in failure)?failure.message:catalogMessage(failure,true))
   if(failure&&typeof failure==='object'&&'status'in failure&&[0,403,409].includes(Number(failure.status)))setBlocked(true)
  ;requestAnimationFrame(()=>errorSummary.current?.focus())}finally{setBusy(false)}
 }
 return <Dialog title={(document?t("Edit "):t("Create "))+(transfer?t("stock transfer"):t("stock adjustment"))} close={requestClose}>
  {linked&&<Notification>{t("Count-generated lines are immutable. Use stocktake investigation and supported cancellation/replacement.")}</Notification>}
  {(discard||blocker.state==='blocked')&&<Notification>{t("Discard unsaved changes? ")}<Button onClick={()=>{dirty.current=false;if(blocker.state==='blocked')blocker.proceed();close()}}>{t("Discard changes")}</Button>
   <Button onClick={()=>{setDiscard(false);if(blocker.state==='blocked')blocker.reset()}}>{t("Keep editing")}</Button>
  </Notification>}
  <form className="document-editor" onSubmit={save} onChange={event=>{if(event.target instanceof HTMLInputElement&&event.target.type==='search')return;dirty.current=true}}>
   <fieldset className="catalog-fields" disabled={busy||discard||blocked}>
    {(transfer?['sourceWarehouseId','destinationWarehouseId']:['warehouseId']).map(key=><ScopedWarehousePicker key={key} name={key}
     label={key==='sourceWarehouseId'?t("Source warehouse"):key==='destinationWarehouseId'?t("Destination warehouse"):t("Warehouse")}
     value={key==='destinationWarehouseId'?destinationWarehouse:sourceWarehouse} disabled={Boolean(document)}
     onPick={value=>{if(key==='destinationWarehouseId')setDestinationWarehouse(value);else setSourceWarehouse(value);setLines(current=>current.map(row=>({...row,values:{...row.values,...(key==='destinationWarehouseId'?{destinationLocationId:''}:transfer?{sourceLocationId:'',batchId:''}:{locationId:'',batchId:''})}})))}}/>)}
    <label>{t("Document date")}<Input name="documentDate" type="date" defaultValue={text(document?.documentDate)}/></label>
    <label>{t("Note")}<Input name="note" maxLength={2000} defaultValue={text(document?.note)}/></label>
    {!transfer&&<label>{t("Adjustment reason")}<Input name="reason" required maxLength={500} defaultValue={text(document?.reason)}/></label>}
   </fieldset>
   {lines.map((line,index)=>{
    const protectedIncrease=!transfer&&line.original?.direction==='INCREASE'&&!cost
    return <fieldset key={line.key} className="surface document-line-editor" aria-describedby={error?'operations-editor-error':undefined} disabled={busy||discard||blocked||protectedIncrease||linked}><legend>{t("Line ")}{index+1}{line.id?t(" · ID ")+line.id:''}</legend>
     <ReferencePicker name={'product-'+line.key} label={t("Product")} resource="products" value={line.values.productId} onPick={value=>update(line.key,'productId',value)}/>
     {(transfer?['sourceLocationId','destinationLocationId']:['locationId']).map(key=><LocationPicker key={key} name={key+line.key} label={key==='sourceLocationId'?t("Source location"):key==='destinationLocationId'?t("Destination location"):t("Location")} warehouse={key==='destinationLocationId'?destinationWarehouse:sourceWarehouse} value={line.values[key]??''} onPick={value=>update(line.key,key,value)}/>)}
     <BatchPicker name={'batch-'+line.key} label={t("Batch (tracked products)")} warehouse={sourceWarehouse} product={line.values.productId} optional value={line.values.batchId??''} onPick={value=>update(line.key,'batchId',value)}/>
     <ReferencePicker name={'unit-'+line.key} label={t("Entered unit")} resource="units" value={line.values.enteredUnitId} onPick={value=>update(line.key,'enteredUnitId',value)}/>
     <label>{t("Positive quantity magnitude")}<Input required inputMode="decimal" value={line.values.enteredQuantity??''} onChange={event=>update(line.key,'enteredQuantity',event.target.value)}/></label>
     {!transfer&&<>
      <label>{t("Direction")}<Select aria-label={t("Direction")} value={line.values.direction??'DECREASE'} onChange={event=>update(line.key,'direction',event.target.value)}>
       <option value="DECREASE">{t("Decrease (−)")}</option>{cost&&<option value="INCREASE">{t("Increase (+)")}</option>}
      </Select></label>
      <label>{t("Evidence reference")}<Input required maxLength={200} value={line.values.evidenceReference??''} onChange={event=>update(line.key,'evidenceReference',event.target.value)}/></label>
      {line.values.direction==='INCREASE'&&cost&&<label>{t("Approved base-unit acquisition cost (VND)")}<Input required inputMode="decimal" value={line.values.positiveUnitCost??''} onChange={event=>update(line.key,'positiveUnitCost',event.target.value)}/></label>}
     </>}
     {resolver&&<ConversionPreview key={JSON.stringify(line.values)} productId={line.values.productId??''} unitId={line.values.enteredUnitId??''} quantity={line.values.enteredQuantity??''}/>}
     <Button className="secondary" onClick={()=>{dirty.current=true;if(line.id)setRemoved(ids=>[...ids,line.id!]);setLines(current=>current.filter(row=>row.key!==line.key))}}>{t("Remove line")}</Button>
    </fieldset>
   })}
   {resolver&&!linked&&<Button disabled={busy||discard||blocked||lines.length>=200} onClick={()=>{dirty.current=true;setLines(current=>[...current,{key:crypto.randomUUID(),values:transfer?{}:{direction:'DECREASE'}}])}}>{t("Add line")}</Button>}
   {error&&<div id="operations-editor-error" ref={errorSummary} tabIndex={-1}><Notification error>{t(error)}</Notification></div>}
   <div className="catalog-actions document-editor-actions"><Button type="submit" disabled={busy||discard||blocked}>{t("Save draft")}</Button><Button disabled={busy} onClick={requestClose}>{t("Cancel")}</Button></div>
  </form>
 </Dialog>
}

