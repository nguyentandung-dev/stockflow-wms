import { t, useLocale } from '../../shared/i18n/locale'
import {useEffect,useRef,useState,type FormEvent} from 'react'
import {useBlocker} from 'react-router'
import {useAuth} from '../auth/auth-context'
import {facts,rows,text,type Facts} from '../purchasing/contracts'
import {catalogMessage} from '../catalog/read'
import {exactDecimal} from '../catalog/contracts'
import {int64} from '../../shared/api/numbers'
import {Button,Dialog,Input,Notification} from '../../shared/ui/controls'
import {salesFacts} from './contracts'
import {OrderPicker,ReferencePicker} from '../catalog/Lookup'
import {useWarehouseScope} from '../../app/warehouse-scope'
type Line={key:string;id?:string;credential:string;unit:string;quantity:string}
export function IssueEditor({detail,sourceId,close,saved}:{detail?:Facts;sourceId?:string;close:()=>void;saved:(id:string)=>void}){
  useLocale()

 const {session}=useAuth()
 const scope=useWarehouseScope()
 const header=detail?facts(detail.issue):null
 const [source,setSource]=useState(sourceId??text(header?.salesOrderId))
 const [lines,setLines]=useState<Line[]>(()=>detail?rows(detail.lines).map(row=>({key:crypto.randomUUID(),id:text(row.id),credential:'',unit:text(facts(row.conversion).enteredUnitId),quantity:text(facts(row.conversion).enteredQuantity)})):[])
 const [removed,setRemoved]=useState<string[]>([])
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const errorSummary=useRef<HTMLDivElement>(null)
 const [discard,setDiscard]=useState(false)
 const unsaved=useRef(false)
 const blocker=useBlocker(()=>unsaved.current)
 useEffect(()=>{
  const warn=(event:BeforeUnloadEvent)=>{if(unsaved.current){event.preventDefault();event.returnValue=''}}
  window.addEventListener('beforeunload',warn)
  return ()=>window.removeEventListener('beforeunload',warn)
 },[])
 function update(key:string,field:'credential'|'unit'|'quantity',value:string){
  unsaved.current=true;setLines(current=>current.map(row=>row.key===key?{...row,[field]:value}:row))
 }
 function requestClose(){if(busy)return;if(unsaved.current)setDiscard(true);else close()}
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(busy)return
  try{
   const data=new FormData(event.currentTarget)
   const body:Record<string,unknown>={lines:lines.map(line=>({
    ...(line.id?{id:int64(line.id)}:{}),...(line.credential?{credential:line.credential}:{}),
    enteredUnitId:int64(line.unit),enteredQuantity:exactDecimal(line.quantity,14,6,true)}))}
   if(header){body.version=int64(text(header.version));if(removed.length)body.removeLineIds=removed.map(int64)}else body.salesOrderId=int64(source)
   const issued=String(data.get('issuedAt')??'')
   if(issued)body.issuedAt=issued;else if(header)body.clearIssuedAt=true
   const note=String(data.get('note')??'')
   if(note)body.note=note;else if(header)body.clearNote=true
   setBusy(true);setError('')
   const result=await session.api({path:header?`/goods-issues/${header.id}`:'/goods-issues',method:header?'PATCH':'POST',body,
    decode:value=>facts(salesFacts(value,[]))})
   unsaved.current=false;setLines([]);saved(text(facts(result.issue).id))
  }catch(failure){setError(catalogMessage(failure,true));requestAnimationFrame(()=>errorSummary.current?.focus())}finally{setBusy(false)}
 }
 return <Dialog title={header?t("Edit goods issue"):t("Create goods issue")} close={requestClose}>
  {(discard||blocker.state==='blocked')&&<Notification>{t("Discard unsaved issue changes? ")}<Button onClick={()=>{unsaved.current=false;if(blocker.state==='blocked')blocker.proceed();close()}}>{t("Discard changes")}</Button>
   <Button onClick={()=>{setDiscard(false);if(blocker.state==='blocked')blocker.reset()}}>{t("Keep editing")}</Button>
  </Notification>}
  <form className="document-editor" onSubmit={save} onChange={event=>{if(event.target instanceof HTMLInputElement&&event.target.type==='search')return;unsaved.current=true}}>
   <fieldset disabled={busy||discard} className="catalog-fields">
    <OrderPicker name="sourceOrder" label={t("Confirmed sales order ID")} sales warehouse={scope.selection} value={source} disabled={Boolean(header||sourceId)} onPick={setSource}/>
    <label>{t("Issued at (ISO offset)")}<Input name="issuedAt" defaultValue={text(header?.issuedAt)}/></label>
    <label>{t("Note")}<Input name="note" maxLength={2000} defaultValue={text(header?.note)}/></label>
   </fieldset>
   {lines.map((line,index)=><fieldset className="surface document-line-editor" aria-describedby={error?'sales-editor-error':undefined} key={line.key} disabled={busy||discard}><legend>{t("Claim ")}{index+1}{line.id?t(" · ID ")+line.id:''}</legend>
    <label>{t("Recipient-bound preselection credential")}<Input type="password" autoComplete="off" required={!line.id} value={line.credential} maxLength={4096} onChange={event=>update(line.key,'credential',event.target.value)}/></label>
    <ReferencePicker name={'unit-'+line.key} label={t("Entered unit")} resource="units" value={line.unit} onPick={value=>update(line.key,'unit',value)}/>
    <label>{t("Whole-reservation entered quantity")}<Input required value={line.quantity} inputMode="decimal" onChange={event=>update(line.key,'quantity',event.target.value)}/></label>
    <Button onClick={()=>{unsaved.current=true;if(line.id)setRemoved(current=>[...current,line.id!]);setLines(current=>current.filter(row=>row.key!==line.key))}}>{t("Remove claim")}</Button>
   </fieldset>)}
   <Button disabled={busy||discard||lines.length>=200} onClick={()=>{unsaved.current=true;setLines(current=>[...current,{key:crypto.randomUUID(),credential:'',unit:'',quantity:''}])}}>{t("Add preselected allocation")}</Button>
   {error&&<div id="sales-editor-error" ref={errorSummary} tabIndex={-1}><Notification error>{t(error)}</Notification></div>}
   <div className="catalog-actions document-editor-actions"><Button type="submit" disabled={busy||discard}>{t("Save draft")}</Button><Button disabled={busy} onClick={requestClose}>{t("Cancel")}</Button></div>
  </form>
 </Dialog>
}
