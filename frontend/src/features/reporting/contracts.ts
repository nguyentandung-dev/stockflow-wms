import { t } from '../../shared/i18n/locale'
import {ApiError} from '../../shared/api/client'
import {int64} from '../../shared/api/numbers'
import {decodeFacts,facts,type Fact,type Facts} from '../purchasing/contracts'
export const reports={
 'inventory-quantities':{label:"Inventory quantity",path:'inventory/quantities',grants:['INVENTORY_READ'],groups:['PRODUCT','WAREHOUSE'],fields:['productId','sku','categoryId','locationId','batchId','availabilityStatus']},
 'inventory-valuations':{label:"Inventory valuation",path:'inventory/valuations',grants:['INVENTORY_READ','INVENTORY_COST_READ'],groups:['PRODUCT','WAREHOUSE'],fields:['productId','sku']},
 'inventory-movements':{label:"Stock movements",path:'inventory/movements',grants:['INVENTORY_READ'],groups:['DETAIL','PRODUCT','WAREHOUSE'],fields:['productId','locationId','batchId','movementType','direction','postedFrom','postedBefore','includeFinancial']},
 purchasing:{label:"Purchasing",path:'purchasing',grants:['PURCHASE_ORDER_READ'],groups:['ORDER','LINE','WAREHOUSE','SUPPLIER'],fields:['supplierId','productId','status','dateBasis','from',"to",'includeFinancial']},
 sales:{label:"Sales",path:'sales',grants:['SALES_ORDER_READ'],groups:['ORDER','LINE','WAREHOUSE','CUSTOMER'],fields:['customerId','productId','status','dateBasis','from',"to",'includeFinancial']},
 warehouses:{label:"Warehouse distribution",path:'warehouses',grants:['WAREHOUSE_READ','INVENTORY_READ'],groups:['WAREHOUSE','PRODUCT'],fields:['productId']},
 batches:{label:"Batch expiry",path:'batches',grants:['BATCH_READ','INVENTORY_READ'],groups:[],fields:['productId','batchId','horizonDays','expiryStatus','includeZeroStock']},
 stocktaking:{label:"Stocktaking",path:'stocktaking',grants:['STOCKTAKING_READ'],groups:['SESSION','COORDINATE','WAREHOUSE'],fields:['sessionId','mode','status','includeVariance','includeCorrections']},
} as const
export type ReportKind=keyof typeof reports
export function allowed(kind:ReportKind,grants:readonly string[]){return ['REPORT_READ',...reports[kind].grants].every(p=>grants.includes(p))}
export function fieldAllowed(field:string,grants:readonly string[]){
 const required:Record<string,string>={warehouseId:'WAREHOUSE_READ',productId:'PRODUCT_READ',sku:'PRODUCT_READ',categoryId:'CATEGORY_READ',locationId:'LOCATION_READ',batchId:'BATCH_READ',supplierId:'SUPPLIER_READ',customerId:'CUSTOMER_READ',includeVariance:'STOCKTAKING_REVIEW'}
 return !required[field]||grants.includes(required[field])
}
export function finance(kind:ReportKind|'dashboard',grants:readonly string[]){
 if(kind==='purchasing')return grants.includes('PURCHASE_COST_READ')
 if(kind==='sales')return grants.includes('SALES_PRICE_READ')||['INVENTORY_READ','INVENTORY_COST_READ','GOODS_ISSUE_READ'].every(p=>grants.includes(p))
 return ['INVENTORY_READ','INVENTORY_COST_READ'].every(p=>grants.includes(p))
}
export function groupAllowed(kind:ReportKind,group:string,grants:readonly string[]){return group==='LINE'||kind==='warehouses'&&group==='PRODUCT'?grants.includes('PRODUCT_READ'):group==='SUPPLIER'?grants.includes('SUPPLIER_READ'):group==='CUSTOMER'?grants.includes('CUSTOMER_READ'):true}
export function correctionAllowed(grants:readonly string[]){return ['STOCKTAKING_READ','STOCKTAKING_REVIEW','STOCK_ADJUSTMENT_READ'].every(p=>grants.includes(p))}
export function validateFilters(kind:ReportKind|'dashboard',values:Record<string,string>){
 const output=Object.fromEntries(Object.entries(values).filter(([,v])=>v!==''))
 for(const [key,value] of Object.entries(output))if(key.endsWith("Id")){int64(value);if(!/^[1-9][0-9]*$/.test(value))throw new Error(t("Enter canonical positive identifiers."))}
 if(output.sku&&output.productId)throw new Error(t("Choose a product ID or SKU, not both."))
 if(output.horizonDays&&(!/^(0|[1-9][0-9]{0,2})$/.test(output.horizonDays)||Number(output.horizonDays)>366))throw new Error(t("Expiry horizon must be 0 through 366 days."))
 if(kind==='batches'&&!output.horizonDays)throw new Error(t("Choose an explicit expiry horizon."))
 if(kind==='inventory-movements'){
  if(![output.postedFrom,output.postedBefore].every(v=>v&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)))throw new Error(t("Movement timestamps require an explicit UTC offset, with at most six fractional digits."))
  const a=Date.parse(output.postedFrom??'');const b=Date.parse(output.postedBefore??'')
  if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a||b-a>90*86400000)throw new Error(t("Use offset timestamps and a positive movement window of at most 90 days."))
 }
 if(Boolean(output.from)!==Boolean(output.to))throw new Error(t("Provide both business-local dates."))
 if(output.from){
  if(![output.from,output.to].every(v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v))throw new Error(t("Enter valid business dates."))
  const a=Date.parse(output.from);const b=Date.parse(output.to);const days=(b-a)/86400000
  if(!Number.isFinite(days)||days<=0||days>366||kind==='dashboard'&&(output.bucket??'DAY')==='DAY'&&days>90)throw new Error(t("Use a valid bounded business-date range (dashboard daily: 90 days; otherwise: 366 days)."))
  if(kind==='dashboard'&&output.bucket==='MONTH'){
   const first=new Date(output.from);const last=new Date(b-86400000)
   if((last.getUTCFullYear()-first.getUTCFullYear())*12+last.getUTCMonth()-first.getUTCMonth()>=12)throw new Error(t("Monthly dashboard trends support at most 12 calendar buckets."))
  }
 }
 if(kind==='dashboard'&&!output.from)delete output.bucket
 if((kind==='purchasing'||kind==='sales')&&output.dateBasis==='POSTED_AT'&&!output.from)throw new Error(t("Posting-date selection requires both business dates."))
 return output
}
export function exportFilters(filters:Record<string,string>){return Object.fromEntries(Object.entries(filters).filter(([key])=>!['limit','cursor'].includes(key)))}
export function reportFacts(value:unknown,kind:ReportKind|'dashboard',grants:readonly string[],filters:Record<string,string>):Facts{
 const root=facts(decodeFacts(value,true));const financial=filters.includeFinancial==='true'&&finance(kind,grants)
 const variance=filters.includeVariance==='true'&&grants.includes('STOCKTAKING_REVIEW');const corrections=filters.includeCorrections==='true'&&correctionAllowed(grants)
 const clean=(item:Fact):Fact=>Array.isArray(item)?item.map(clean):item&&typeof item==='object'?Object.fromEntries(Object.entries(item).filter(([key])=>{
  if(!variance&&['expectedQuantity','reviewedVariance','variance','varianceStatus','previousCoordinateId','priorAttempts','staleObservations','unreviewedObservations'].includes(key))return false
  if(!corrections&&key==='corrections')return false
  if(key==='commercial')return financial&&grants.includes(kind==='purchasing'?'PURCHASE_COST_READ':'SALES_PRICE_READ')
  if(key==='postingValue')return financial&&(kind==='purchasing'?grants.includes('PURCHASE_COST_READ')&&grants.includes('GOODS_RECEIPT_READ'):grants.includes('GOODS_ISSUE_READ')&&grants.includes('INVENTORY_READ')&&grants.includes('INVENTORY_COST_READ'))
  if(['inventoryValue','averageCost','currency','valueDelta','financialEvidence','inventoryValueChange'].includes(key))return kind==='inventory-valuations'&&finance(kind,grants)||financial
  return true
 }).map(([key,v])=>[key,clean(v)])):item
 const result=facts(clean(root))
 if(kind==='dashboard'){
  for(const [key,grant] of [['inventory','INVENTORY_READ'],['expiry','BATCH_READ'],['purchasing','PURCHASE_ORDER_READ'],['sales','SALES_ORDER_READ']])if(!grants.includes(grant))delete result[key]
  if(result.inventory){const inventory=facts(result.inventory);if(!financial)delete inventory.value;if(!grants.includes('WAREHOUSE_READ'))delete inventory.activeWarehouses}
  if(result.operations){const ops=facts(result.operations);for(const [key,grant] of [['transfers','STOCK_TRANSFER_READ'],['adjustments','STOCK_ADJUSTMENT_READ'],['stocktaking','STOCKTAKING_READ']])if(!grants.includes(grant))delete ops[key]}
 }
 return result
}
export function reportError(error:unknown){
 if(error instanceof ApiError){if(error.status===413)return t("Export exceeds 10,000 rows or 5 MiB. Narrow the filters; no partial file was downloaded.");if(error.status===503||error.code==='timeout')return t("The reporting query timed out. Narrow the warehouse or date range and retry.");if(error.status===403)return t("Current permissions or warehouse scope do not allow this projection.");if(error.status===400)return t("The filters or cursor are invalid. Restart at the first page or review the selected range.")}
 return t("The report could not be loaded. Review the filters and retry.")
}
export function metricText(value:Fact|undefined):string{
 if(value===undefined||value===null)return t("Unavailable in this projection")
 if(typeof value==='string')return value
 const metric=facts(value);if(metric.value===undefined||metric.value===null)return t("Unavailable · ")+String(metric.evidence??'UNAVAILABLE')
 const amount=typeof metric.value==='object'?facts(metric.value):null
 return (amount?String(amount.amount)+' '+String(amount.currency):String(metric.value))+' · '+String(metric.evidence??'VERIFIED')
}
export function countCoordinate(value:string,max:bigint){if(!/^[0-9]+$/.test(value)||BigInt(value)>9007199254740991n)return null;return max===0n?0:Number(BigInt(value)*1000000n/max)/1000000}

