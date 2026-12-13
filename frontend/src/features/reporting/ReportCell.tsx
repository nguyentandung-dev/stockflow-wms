import { t, useLocale } from '../../shared/i18n/locale'
import {BusinessValue} from '../../shared/ui/BusinessValue'
import {Status} from '../../shared/ui/controls'
import {EntityReference} from '../catalog/EntityReference'
import {heading} from '../inventory/contracts'
import {facts,text,type Fact,type Facts} from '../purchasing/contracts'
import type {Resource} from '../catalog/contracts'
const references:Record<string,Resource>={warehouseId:'warehouses',productId:'products',baseUnitId:'units',supplierId:'suppliers',customerId:'customers',locationId:'locations'}
const quantities=/^(physical|reserved|available|ordered|posted|outstanding|allocationCapacity|observedQuantity|expectedQuantity|reviewedVariance|signedQuantity|inventoryValue|averageCost|valueDelta)$/
export function ReportCell({field,value,row}:{field:string;value:Fact|undefined;row:Facts}){
  useLocale()

 if(value===undefined)return <span>{t("Not supplied in this projection")}</span>
 if(value===null)return <span>{t("Not recorded")}</span>
 if(typeof value==='boolean')return <span>{value?t("Yes"):t("No")}</span>
 if(typeof value==='string'){
  if(references[field]&&value)return <EntityReference resource={references[field]} id={value} warehouse={text(row.warehouseId)}/>
  if(quantities.test(field))return <BusinessValue value={value}/>
  if(field.endsWith("At"))return <BusinessValue value={value} date/>
  if(/status|evidence|movementType|sourceType|mode/i.test(field))return <Status>{value}</Status>
  return <span className={field.endsWith('Id')?'exact-value':undefined}>{value}</span>
 }
 const data=facts(value)
 if(field==='commercial'||field==='postingValue')return <div className="report-money">{data.amount===undefined?<span>{t("Amount unavailable")}</span>:<><BusinessValue value={text(data.amount)}/> <span>{text(data.currency)||t("Currency unavailable")}</span></>}<Status>{text(data.evidence)||t("Evidence not supplied")}</Status></div>
 return <dl className="report-summary">{Object.entries(data).map(([key,item])=><div key={key}><dt>{heading(key)}</dt><dd>{typeof item==='string'?<BusinessValue value={item}/>:item===null?t("Not recorded"):t("See row evidence")}</dd></div>)}</dl>
}
