import { t, useLocale } from '../../shared/i18n/locale'
import {Link} from 'react-router'
import {type FormEvent} from 'react'
import {ReferencePicker,LocationPicker,BatchPicker} from '../catalog/Lookup'
import {useWarehouseScope} from '../../app/warehouse-scope'
import {Button,Input,Select} from '../../shared/ui/controls'
import {heading} from '../inventory/contracts'
import {correctionAllowed,fieldAllowed,finance,groupAllowed,reports,type ReportKind} from './contracts'
const primary=['productId','status','from',"to",'postedFrom','postedBefore','horizonDays']
const options:Record<string,string[]>={availabilityStatus:['AVAILABLE','UNAVAILABLE'],movementType:['RECEIPT','ISSUE','TRANSFER_OUT','TRANSFER_IN','ADJUSTMENT'],direction:['IN','OUT'],dateBasis:['CREATED_AT','POSTED_AT'],mode:['FULL','TARGETED'],expiryStatus:['EXPIRED','EXPIRING','OUTSIDE_HORIZON','UNDATED'],bucket:['DAY','MONTH']}
export function ReportFilters({kind,grants,initial,submit,snapshot}:{kind:ReportKind|'dashboard';grants:string[];initial:Record<string,string>;submit:(event:FormEvent<HTMLFormElement>)=>void;snapshot?:()=>void}){
  useLocale()

 const scope=useWarehouseScope()
 const fields:string[]=kind==='dashboard'?['from','to','bucket','horizonDays','includeFinancial','includeCorrections']:[...reports[kind].fields]
 const groups=kind==='dashboard'?[]:[...reports[kind].groups].filter(g=>groupAllowed(kind,g,grants))
 return <form className={kind==='dashboard'?'catalog-filters':'catalog-filters report-filters'} onSubmit={submit}>
 {groups.length>0&&<label>{t("Group by")}<Select aria-label={t("Group by")} name="groupBy" defaultValue={initial.groupBy??groups[0]}>{groups.map(v=><option key={v} value={v}>{t(v)}</option>)}</Select></label>}
 {[true,false].map(main=><div key={String(main)} className={main?'primary-filter-group':'advanced-filter-group'}>{main?<>{renderFields(true)}</>:<details className="advanced-filters"><summary>{t("More report filters and evidence options")}</summary><div className="catalog-filters">{renderFields(false)}</div></details>}</div>)}
 {kind==='dashboard' ? <div className="dashboard-filter-actions">
  <Button type="submit">{t("Apply filters")}</Button>
  {snapshot&&<Button type="button" className="secondary" onClick={snapshot}>{t("Use current snapshot")}</Button>}
 </div> : <div className="report-actions">
   <label>{t("Rows per page")}<Select name="limit" aria-label={t("Rows per page")} defaultValue={initial.limit??'20'}>{[20,50,100].map(v=><option key={v} value={v}>{v}</option>)}</Select></label>
   <Button type="submit">{t("Apply report filters")}</Button>
   <Link to={'/workspace/reports?report='+kind}>{t("Clear report filters")}</Link>
 </div>}
 {Object.keys(initial).length>0&&<p className="applied-filters">{t("Applied: ")}{Object.entries(initial).map(([key,value])=>heading(key)+': '+value).join(' | ')}</p>}
 </form>
 function renderFields(main:boolean){return fields.filter(field=>fieldAllowed(field,grants)&&(primary.includes(field)&&!(['purchasing','sales'].includes(kind)&&['from','to'].includes(field)))===main).map(field=>{
  if(field==='includeFinancial'&&!finance(kind,grants)||field==='includeCorrections'&&!correctionAllowed(grants))return null
  if(field.startsWith('include'))return <label key={field}><input type="checkbox" name={field} value="true" defaultChecked={initial[field]==='true'}/>{heading(field)}</label>
  if(field==='productId'||field==='supplierId'||field==='customerId')return <ReferencePicker key={field} name={field} label={heading(field)} resource={field==='productId'?'products':field==='supplierId'?'suppliers':'customers'} optional value={initial[field]}/>
  if(field==='categoryId')return <ReferencePicker key={field} name={field} label={heading(field)} resource="categories" optional value={initial[field]}/>
  if(field==='locationId')return <LocationPicker key={field} name={field} label={heading(field)} warehouse={scope.selection} optional value={initial[field]}/>
  if(field==='batchId')return <BatchPicker key={field} name={field} label={heading(field)} warehouse={scope.selection} optional value={initial[field]}/>
  let values=options[field]
  if(field==='status')values=kind==='stocktaking'?['OPEN','COMPLETED','CANCELLED']:['DRAFT','PENDING_APPROVAL','CONFIRMED','COMPLETED','CANCELLED']
  if(field==='dateBasis')values=values.filter(v=>v!=='POSTED_AT'||grants.includes(kind==='purchasing'?'GOODS_RECEIPT_READ':'GOODS_ISSUE_READ'))
  if(values)return <label key={field}>{heading(field)}<Select name={field} aria-label={heading(field)} defaultValue={initial[field]??''}><option value="">{field==='bucket'?t("DAY when dates selected"):t('Default / all')}</option>{values.map(v=><option key={v} value={v}>{t(v)}</option>)}</Select></label>
  return <label key={field}>{heading(field)}<Input name={field} defaultValue={initial[field]} type={field==='from'||field==='to'?'date':'text'} required={kind==='inventory-movements'&&field.startsWith('posted')||kind==='batches'&&field==='horizonDays'} pattern={field.endsWith('Id')?'[1-9][0-9]*':undefined} placeholder={field.startsWith('posted')?'2026-12-09T00:00:00+07:00':field==='horizonDays'?t("0–366 days; explicit horizon"):''}/></label>
 })}
}
