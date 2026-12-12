import { t } from '../../shared/i18n/locale'
import {decodeFacts,facts,type Fact,type Facts} from '../purchasing/contracts'
import {int64} from '../../shared/api/numbers'
import {exactDecimal} from '../catalog/contracts'
export function countFacts(value:unknown,expected=false):Facts{
 const clean=(item:Fact):Fact=>Array.isArray(item)?item.map(clean):item&&typeof item==='object'?Object.fromEntries(Object.entries(item).filter(([key])=>expected||!['expectedQuantity','reviewedVariance','variance'].includes(key)).map(([key,v])=>[key,clean(v)])):item
 return facts(clean(decodeFacts(value,false)))
}
export function coordinate(values:Record<string,string>){return {locationId:int64(values.locationId),productId:int64(values.productId),batchId:values.batchId?int64(values.batchId):null}}
export function observation(quantity:string,evidence:string){
 if(!quantity.trim()||!evidence.trim()||evidence.length>200)throw new Error(t("Enter an explicit quantity (including zero) and evidence reference."))
 return {quantity:exactDecimal(quantity,14,6),evidence:evidence.trim()}
}
export function independent(session:Facts,line:Facts,userId:string,attempts:Facts[]){
 return session.createdBy!==userId&&line.observedBy!==userId&&!attempts.some(row=>row.locationId===line.locationId&&row.productId===line.productId&&row.batchId===line.batchId&&(row.openedBy===userId||row.observedBy===userId))
}
const auditKeys=['id','createdAt','actorId','action','entityType','entityId','warehouseId','destinationWarehouseId']
export function auditFacts(value:unknown){
 const root=facts(decodeFacts(value,false))
 return {events:Array.isArray(root.events)?root.events.map(row=>Object.fromEntries(Object.entries(facts(row)).filter(([key])=>auditKeys.includes(key)))):[],nextBeforeId:root.nextBeforeId??null} as Facts
}
export const entityRoutes:Record<string,string>={STOCKTAKING_SESSION:'stocktaking',STOCK_ADJUSTMENT:'stock-adjustments',STOCK_TRANSFER:'stock-transfers',PURCHASE_ORDER:'purchase-orders',GOODS_RECEIPT:'goods-receipts',SALES_ORDER:'sales-orders',GOODS_ISSUE:'goods-issues',WAREHOUSE:'warehouses',LOCATION:'locations'}
