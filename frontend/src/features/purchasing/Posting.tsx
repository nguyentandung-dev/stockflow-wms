import { t, useLocale } from '../../shared/i18n/locale'
import { DocumentSummary, WorkflowEvidence } from './DocumentView'
import {operationFacts,type OperationKind} from '../operations/contracts'
import {useBlocker} from 'react-router'
import {useEffect,useRef,useState} from 'react'
import {useAuth} from '../auth/auth-context'
import {decodeUser} from '../auth/contracts'
import {Button,ConfirmationDialog,Notification} from '../../shared/ui/controls'
import {catalogMessage} from '../catalog/read'
import {salesFacts} from '../sales/contracts'
import {decodeFacts,facts,postingRequest,text,type Facts} from './contracts'
import {finishRecovery,readRecovery,recoveryKey,saveRecovery,type Recovery} from '../../shared/recovery/posting'

export function Posting({header,detail,changed,issue=false,family}:{header:Facts;detail:Facts;changed:()=>void;issue?:boolean;family?:OperationKind}){
  useLocale()

 const {session,state}=useAuth();const user=state.status==='authenticated'?state.user:null
 const kind=family??(issue?'goods-issues':'goods-receipts'),id=text(header.id),account=user?.id??''
 const [initial]=useState(()=>{try{return {record:readRecovery(localStorage,account,kind,id),error:''}}catch{return {record:null,error:t("Durable recovery is unavailable or invalid. Reconcile this document with authoritative backend evidence before another posting.")}}})
 const [intent,setIntent]=useState<Recovery|null>(initial.record);const [confirm,setConfirm]=useState(false);const [busy,setBusy]=useState(false);const lock=useRef(false)
 const [error,setError]=useState(initial.error);const [storageBlocked,setStorageBlocked]=useState(Boolean(initial.error));const [result,setResult]=useState<Facts|null>(null)
 const unresolved=Boolean(intent&&!result),blocker=useBlocker(unresolved||busy)
 useEffect(()=>{const receive=(event:StorageEvent)=>{if(event.key!==null&&event.key!==recoveryKey(account,kind,id))return;try{setIntent(readRecovery(localStorage,account,kind,id))}catch{setStorageBlocked(true);setError(t("The recovery record changed unexpectedly. Reconcile before posting."))}};window.addEventListener('storage',receive);return()=>window.removeEventListener('storage',receive)},[account,kind,id])
 useEffect(()=>{if(!unresolved&&!busy)return;const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[unresolved,busy])
 async function execute(){
  if(lock.current||storageBlocked||!user)return;lock.current=true;setConfirm(false);setBusy(true);setError('')
  try{
   if(!navigator.locks)throw new Error(t("Cross-tab operation locking is unavailable"))
   await navigator.locks.request(recoveryKey(account,kind,id),{ifAvailable:true},async lease=>{
    if(!lease)throw new Error(t("Another tab is handling this posting; wait and review the current result"))
    const current=await session.api({path:'/auth/me',decode:decodeUser,recover:false})
    if(JSON.stringify(current)!==JSON.stringify(user)){await session.refreshIdentity();throw new Error(t("Authorization context changed. Review the refreshed identity, permissions and warehouse scope."))}
    const prefix=kind==='goods-receipts'?'GOODS_RECEIPT':kind==='goods-issues'?'GOODS_ISSUE':kind==='stock-transfers'?'STOCK_TRANSFER':'STOCK_ADJUSTMENT'
    if(current.id!==account||![prefix+'_READ',prefix+'_COMPLETE','UNIT_READ','PRODUCT_READ',...(issue?['SALES_ORDER_READ','INVENTORY_RESERVE']:[])].every(p=>current.permissions.includes(p)))throw new Error(t("Current posting authority is unavailable"))
    const decode=(value:unknown)=>facts(family?operationFacts(value,current.permissions):issue?salesFacts(value,[]):decodeFacts(value,current.permissions.includes('PURCHASE_COST_READ')))
    const fresh=await session.api({path:`/${kind}/${id}`,decode})
    const document=facts(fresh[family?'document':issue?'issue':'receipt'])
    const warehouses=[...new Set((family==='stock-transfers'?['sourceWarehouseId','destinationWarehouseId']:['warehouseId']).map(key=>text(document[key])))].sort()
    if(document.id!==id||warehouses.some(w=>!current.warehouseScope.warehouseIds.includes(w)))throw new Error(t("Current warehouse scope does not admit this posting"))
    let operation=readRecovery(localStorage,account,kind,id)
    if(operation&&JSON.stringify(operation.warehouseIds)!==JSON.stringify(warehouses))throw new Error(t("Recovery warehouse context differs from the document"))
    if(!operation){
     if(document.version!==header.version)throw new Error(t("Document version changed. Reload and review before starting a new posting."))
     if(document.status!=='CONFIRMED'){changed();throw new Error(t("The current document is no longer confirmed. Review its authoritative posting evidence."))}
     operation={schema:1,accountId:account,kind,documentId:id,version:text(document.version),operationId:crypto.randomUUID(),warehouseIds:warehouses}
     // Persist and verify the minimal identity before the first POST. No quantities, money or credentials.
     saveRecovery(localStorage,operation)
    }
    setIntent(operation)
    const request=postingRequest({receiptId:id,version:operation.version,operationId:operation.operationId})
    const reply=await session.api({...request,path:`/${kind}/${id}/post`,decode})
    if((family?reply.status:issue?reply.goodsIssueStatus:reply.receiptStatus)!=='COMPLETED'||reply.operationId!==operation.operationId)throw new Error(t("Unverified posting result"))
    finishRecovery(localStorage,operation);setResult(reply);setIntent(null);changed()
   })
  }catch(failure){setError(failure instanceof Error&&!('status'in failure)?failure.message:catalogMessage(failure,true))}
  finally{lock.current=false;setBusy(false)}
 }
 return <section className="recovery-panel" aria-label={t("Posting and recovery")}>
 {blocker.state==='blocked'&&<Notification>{t("Review this unresolved posting before leaving.")}<Button onClick={()=>blocker.reset()}>{t("Stay and recover")}</Button>{!busy&&intent&&<Button onClick={()=>blocker.proceed()}>{t("Leave with durable recovery saved")}</Button>}</Notification>}
 {!result&&(header.status==='CONFIRMED'||intent)&&<Button disabled={busy||storageBlocked} onClick={()=>setConfirm(true)}>{busy?t("Posting…"):intent?t("Recover exact posting result"):family?t("Post document"):issue?t("Post goods issue"):t("Post receipt")}</Button>}
 {intent&&!result&&<p role="status">{t("Unconfirmed posting identity saved for this account and document across reload, tab closure and browser restart. Original version ")}<code>{intent.version}</code> {t(" · operation ")}<code>{intent.operationId}</code>{t(". Review current document evidence before explicitly recovering; no replay happens automatically.")}</p>}
 {error&&<Notification error>{t(error)} {t(" Posting is unconfirmed.")}</Notification>}
 {confirm&&<ConfirmationDialog title={intent?t("Recover original posting"):family?t("Post operational document"):issue?t("Post goods issue"):t("Post goods receipt")} close={()=>setConfirm(false)} confirm={()=>void execute()}>
 <p>{t("Review the saved document and scope below. Current identity, warehouse access and backend document evidence will be checked again. Recovery reuses the original UUID and version, including when the current document version has advanced. No replacement UUID is generated for an unresolved operation.")}</p><DocumentSummary header={header}/><details className="document-evidence"><summary>{t("Exact saved posting evidence")}</summary><WorkflowEvidence value={detail}/></details>
 </ConfirmationDialog>}
 {result&&<><h2>{t("Authoritative posting result")}</h2><WorkflowEvidence value={result}/></>}
 </section>
}
