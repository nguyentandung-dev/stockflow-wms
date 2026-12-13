import { t } from '../../shared/i18n/locale'
import {decodeFacts,facts,type Fact,type Facts} from '../purchasing/contracts'
import {int64} from '../../shared/api/numbers'
import {exactDecimal} from '../catalog/contracts'
export type OperationKind='stock-transfers'|'stock-adjustments'
export function operationFacts(value:unknown,grants:string[]):Fact{
 return decodeFacts(value,['INVENTORY_READ','INVENTORY_COST_READ'].every(p=>grants.includes(p)))
}
export function canApprove(document:Facts,userId:string){
 return document.createdBy!==userId&&document.submittedBy!==userId
}
export function operationLine(kind:OperationKind,line:Record<string,string>,id?:string){
 const body:Record<string,unknown>={}
 if(id)body.id=int64(id)
 const coordinate=kind==='stock-transfers'?['sourceLocationId','destinationLocationId']:['locationId']
 for(const key of [...coordinate,'productId','enteredUnitId'])body[key]=int64(line[key])
 body.batchId=line.batchId?int64(line.batchId):null
 body.enteredQuantity=exactDecimal(line.enteredQuantity,14,6,true)
 if(kind==='stock-adjustments'){
  if(!['INCREASE','DECREASE'].includes(line.direction))throw new Error(t("Select an adjustment direction."))
  body.direction=line.direction
  if(!line.evidenceReference.trim()||line.evidenceReference.length>200)throw new Error(t("Provide an evidence reference."))
  body.evidenceReference=line.evidenceReference.trim()
  if(line.direction==='INCREASE')body.positiveUnitCost=exactDecimal(line.positiveUnitCost,14,6,true)
 }
 return body
}
export function detailDocument(value:unknown,grants:string[]){return facts(operationFacts(value,grants))}

