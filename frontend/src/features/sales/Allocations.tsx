import { t, useLocale } from '../../shared/i18n/locale'
import { SourceLineOption, WorkflowEvidence } from '../purchasing/DocumentView'
import {guardedReview,pendingReview} from '../../shared/recovery/review'
import {useEffect,useRef,useState,type FormEvent} from 'react'
import {Link,useBlocker} from 'react-router'
import {useAuth} from '../auth/auth-context'
import {useCatalogRead,catalogMessage} from '../catalog/read'
import {ReadFeedback} from '../catalog/ReadFeedback'
import {query,exactDecimal} from '../catalog/contracts'
import {facts,rows,text,type Facts} from '../purchasing/contracts'
import {Lookup} from '../catalog/Lookup'
import {FactView} from '../purchasing/FactView'
import {int64} from '../../shared/api/numbers'
import {Button,Card,Dialog,Input,Notification,Pagination} from '../../shared/ui/controls'
import {handoff,salesFacts} from './contracts'
type Intent={path:`/${string}`;body?:unknown;key:string}
export function Allocations({id,revision,changed,confirmed,lines,warehouse}:{id:string;revision:number;changed:()=>void;confirmed:boolean;lines:Facts[];warehouse:string}){
  useLocale()

 const {session,state}=useAuth()
 const account=state.status==='authenticated'?state.user.id:''
 const [reviewRequired]=useState(()=>{try{return pendingReview(account,'reservations',id)}catch{return 'unreadable'}})
 const [page,setPage]=useState(0)
 const [filter,setFilter]=useState('')
 const [reserveLine,setReserveLine]=useState('')
 const product=text(lines.find(line=>line.id===reserveLine)?.productId)
 const [error,setError]=useState('')
 const [intent,setIntent]=useState<Intent|null>(null)
 const [busy,setBusy]=useState(false)
 const lock=useRef(false)
 const [release,setRelease]=useState('')
 const [recipient,setRecipient]=useState(state.status==='authenticated'?state.user.id:'')
 const [selection,setSelection]=useState<ReturnType<typeof handoff>|null>(null)
 const blocker=useBlocker(Boolean(intent))
 useEffect(()=>{
  if(!intent)return
  const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
  window.addEventListener('beforeunload',warn)
  return ()=>window.removeEventListener('beforeunload',warn)
 },[intent])
 useEffect(()=>{
  if(!selection)return
  const timer=setTimeout(()=>setSelection(null),Math.max(0,Date.parse(selection.expiresAt)-Date.now()))
  return ()=>clearTimeout(timer)
 },[selection])
 const result=useCatalogRead(query(`/sales-orders/${id}/reservations`,{page,size:20,salesOrderLineId:filter}),revision,value=>facts(salesFacts(value,[])))
 async function execute(operation:Intent){
  if(lock.current||reviewRequired)return
  lock.current=true
  setIntent(operation);setBusy(true);setError('')
  try{
   await guardedReview(account,'reservations',id,operation.key,()=>session.api({path:operation.path,method:'POST',body:operation.body,idempotencyKey:operation.key,decode:()=>null}))
   setIntent(null);changed()
  }catch(failure){setError(catalogMessage(failure,true))}finally{lock.current=false;setBusy(false)}
 }
 function allocate(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  try{
   const data=new FormData(event.currentTarget)
   void execute({path:`/sales-orders/${id}/reservations`,body:{
    salesOrderLineId:int64(String(data.get('line'))),balanceId:int64(String(data.get('balance'))),
    baseQuantity:exactDecimal(String(data.get('quantity')),14,6,true)},key:crypto.randomUUID()})
  }catch(failure){setError(failure instanceof Error?failure.message:t("Check allocation."))}
 }
 async function preselect(reservation:string){
  setSelection(null);setError('')
  try{setSelection(await session.api({path:`/sales-orders/${id}/reservations/${reservation}/preselection`,method:'POST',body:{recipientUserId:int64(recipient)},decode:handoff}))}
  catch(failure){setError(catalogMessage(failure))}
 }
 return <Card><h2>{t("Stock reservations")}</h2>{reviewRequired&&<Notification error>{t("Unresolved reservation identity ")}{reviewRequired}{t(". Quantities were not persisted. Review authoritative reservations and fulfillment with operational support before another allocation or release; no replacement operation can start here.")}</Notification>}
  {blocker.state==='blocked'&&<Notification>{t("Resolve the original reservation operation before leaving. ")}<Button onClick={()=>blocker.reset()}>{t("Stay and recover")}</Button></Notification>}
  <p>{t("Choose one balance and a stable order line. Release and consumption always use the whole reservation.")}</p>
  <Link to="/workspace/inventory-balances" target="_blank" rel="noopener">{t("Inspect inventory balances")}</Link>
  <form className="catalog-filters" onSubmit={event=>{event.preventDefault();setFilter(String(new FormData(event.currentTarget).get('line')??''));setPage(0)}}>
   <label>{t("Source line filter")}<select aria-label={t("Source line filter")} name="line"><option value="">{t("All source lines")}</option>{lines.map(line=><SourceLineOption key={text(line.id)} line={line} quantityField="quantity"/>)}</select></label><Button type="submit">{t("Filter reservations")}</Button>
  </form>
  {confirmed&&<form className="catalog-filters" onSubmit={allocate}>
   <label>{t("Sales order line ID")}<select aria-label={t("Sales order line ID")} name="line" required value={reserveLine} onChange={e=>setReserveLine(e.target.value)}><option value="">{t("Select an owned source line")}</option>{lines.map(line=><SourceLineOption key={text(line.id)} line={line} quantityField="quantity"/>)}</select></label>
   <Lookup key={reserveLine} name="balance" label={t("Inventory balance ID")} path={product?'/inventory/balances':null} grant="INVENTORY_READ" searchKey="locationId" filters={{warehouseId:warehouse,productId:product}}/>
   <label>{t("Base quantity")}<Input name="quantity" required inputMode="decimal"/></label>
   <Button type="submit" disabled={busy||Boolean(intent)||Boolean(reviewRequired)}>{t("Reserve quantity")}</Button>
  </form>}
  <Lookup name="recipient" label={t("Recipient user ID")} path="/users" grant="USER_READ" value={recipient} onPick={setRecipient}/>
  {error&&<Notification error>{t(error)}</Notification>}
  {intent&&<Button disabled={busy} onClick={()=>void execute(intent)}>{t("Recover original reservation operation")}</Button>}
  {!result.data?<ReadFeedback error={result.error} retry={result.refresh}/>:<>
   {rows(result.data.content).map(row=><section className="surface" key={text(row.id)}><WorkflowEvidence value={row} warehouse={warehouse}/>
    {confirmed&&row.status==='ACTIVE'&&<>
     <Button disabled={busy||Boolean(intent)||Boolean(reviewRequired)} onClick={()=>setRelease(text(row.id))}>{t("Release whole reservation ")}{text(row.id)}</Button>
     <Button onClick={()=>void preselect(text(row.id))}>{t("Preselect reservation ")}{text(row.id)}</Button>
    </>}
   </section>)}
   <Pagination page={page} hasNext={BigInt((page+1)*20)<BigInt(text(result.data.totalElements))} change={setPage}/>
  </>}
  {release&&<Dialog title={t("Release whole reservation")} close={()=>setRelease('')}>
   <p>{t("Release every reserved unit in reservation #")}{release}{t("? Open goods issue claims can block release.")}</p>
   <Button disabled={busy} onClick={()=>{const reservation=release;setRelease('');void execute({path:`/sales-orders/${id}/reservations/${reservation}/release`,key:crypto.randomUUID()})}}>{t("Confirm release")}</Button>
  </Dialog>}
  {selection&&<section><h3>{t("Recipient-bound handoff")}</h3><FactView value={selection.context}/>
   <p>{t("Expires ")}{selection.expiresAt}{t(". Transfer securely to the designated recipient.")}</p>
   <label>{t("Preselection credential")}<Input type="password" autoComplete="off" readOnly value={selection.credential}/></label>
   <Button onClick={()=>setSelection(null)}>{t("Clear handoff")}</Button>
  </section>}
 </Card>
}
