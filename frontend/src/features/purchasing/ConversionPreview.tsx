import { t, useLocale } from '../../shared/i18n/locale'
import {useState} from 'react'
import {useAuth} from '../auth/auth-context'
import {Button,Notification} from '../../shared/ui/controls'
import {query} from '../catalog/contracts'
import {catalogMessage} from '../catalog/read'
import {decodeFacts,facts,text,type Facts} from './contracts'
import {FactView} from './FactView'
export function ConversionPreview({productId,unitId,quantity}:{productId:string;unitId:string;quantity:string}){
  useLocale()

 const {session}=useAuth()
 const [preview,setPreview]=useState<Facts|null>(null)
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 async function load(){
  setBusy(true);setError('');setPreview(null)
  try{
   const product=await session.api({path:`/products/${productId}`,decode:value=>facts(decodeFacts(value,false))})
   const result=await session.api({path:query('/unit-conversions/quantity',{productId,fromUnitId:unitId,toUnitId:text(product.baseUnitId),quantity}),
    decode:value=>facts(decodeFacts(value,false))})
   setPreview(result)
  }catch(failure){setError(catalogMessage(failure))}finally{setBusy(false)}
 }
 return <div><Button className="secondary" disabled={busy||!productId||!unitId||!quantity} onClick={()=>void load()}>{t("Preview approved conversion")}</Button>
  {error&&<Notification error>{t(error)}</Notification>}{preview&&<FactView value={preview}/>}
 </div>
}
