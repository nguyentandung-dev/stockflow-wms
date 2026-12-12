import { t } from '../../shared/i18n/locale'
import { LosslessNumber } from 'lossless-json'
import { int64 } from '../../shared/api/numbers'
import type { Path } from '../catalog/contracts'

export type Fact = string | boolean | null | Facts | Fact[]
export interface Facts { [key: string]: Fact }
const protectedFields = new Set(['currency','unitPrice','baseUnitCost','appliedValueDelta','financial','verifiedAppliedValue','verifiedAcquisitionValue'])
export function decodeFacts(value: unknown, financial: boolean): Fact {
  if (value instanceof LosslessNumber) return value.value
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (Array.isArray(value)) return value.map(item => decodeFacts(item,financial))
  if (!value || typeof value !== 'object') throw new TypeError(t("Invalid document response"))
  return Object.fromEntries(Object.entries(value).filter(([key]) => financial || !protectedFields.has(key))
    .map(([key,item]) => [key,decodeFacts(item,financial)]))
}
export function facts(value: Fact | undefined): Facts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(t("Invalid document"))
  return value
}
export function rows(value: Fact | undefined): Facts[] {
  if (!Array.isArray(value)) throw new TypeError(t("Invalid document lines"))
  return value.map(facts)
}
export function text(value: Fact | undefined) {
  return typeof value === 'string' ? value : ''
}
export type Kind = 'purchase-orders' | 'goods-receipts' | 'sales-orders'
export const prefixes = { 'purchase-orders':'PURCHASE_ORDER', 'goods-receipts':'GOODS_RECEIPT', 'sales-orders':'SALES_ORDER' } as const
export function documentPath(kind: Kind,id?:string): Path {return id ? `/${kind}/${id}` : `/${kind}`}
export type PostingIntent = { receiptId:string; version:string; operationId:string }
export function postingIntent(receiptId:string,version:string): PostingIntent {
  int64(receiptId);int64(version)
  return {receiptId,version,operationId:crypto.randomUUID()}
}
export function postingRequest(intent:PostingIntent) {
  return {path:`/goods-receipts/${intent.receiptId}/post` as const,method:'POST' as const,
    idempotencyKey:intent.operationId,body:{version:int64(intent.version)}}
}
export function lineInputs(kind:Kind,line:Facts,original?:Facts) {
 const keys=kind!=='goods-receipts'?['productId','orderUnitId','quantity']:['purchaseOrderLineId','locationId','enteredUnitId','enteredQuantity','batchId']
 const output:Record<string,unknown>={}
 if(original) output.id=int64(text(original.id))
 for(const key of keys){
   const value=text(line[key])
   if(key==='batchId'){output[key]=value?int64(value):null;continue}
   if(kind!=='goods-receipts'&&original&&value===text(original[key]))continue
   output[key]=key.endsWith("Id")?int64(value):new LosslessNumber(value)
 }
 if(line.unitPrice && (!original||line.unitPrice!==original.unitPrice))output.unitPrice=new LosslessNumber(text(line.unitPrice))
 return output
}

