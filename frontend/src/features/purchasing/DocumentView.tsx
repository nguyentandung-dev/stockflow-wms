import { t, useLocale } from '../../shared/i18n/locale'
import { Link } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { EntityReference } from '../catalog/EntityReference'
import { useCatalogRead } from '../catalog/read'
import { type Resource } from '../catalog/contracts'
import { BusinessValue } from '../../shared/ui/BusinessValue'
import { Button, EmptyState, Status, Table } from '../../shared/ui/controls'
import { heading } from '../inventory/contracts'
import { FactView } from './FactView'
import { decodeFacts, facts, text, type Fact, type Facts } from './contracts'

const referenceResources: Record<string, Resource> = { productId:'products', supplierId:'suppliers', customerId:'customers', warehouseId:'warehouses', sourceWarehouseId:'warehouses', destinationWarehouseId:'warehouses', locationId:'locations', sourceLocationId:'locations', destinationLocationId:'locations', baseUnitId:'units', orderUnitId:'units', enteredUnitId:'units', originalUnitId:'units' }
const quantities = /(?:quantity|amount|cost|price|factor|variance|reserved|ordered|received|issued|outstanding)$/i
const labels:Record<string,string> = { id:"Line", productId:"Product", supplierId:"Supplier", customerId:"Customer", sourceWarehouseId:"Source warehouse", destinationWarehouseId:"Destination warehouse", sourceLocationId:"Source location", destinationLocationId:"Destination location", orderUnitId:"Order unit", enteredUnitId:"Entered unit", originalUnitId:"Original unit", quantity:"Ordered quantity", enteredQuantity:"Entered quantity", baseQuantity:"Base quantity", purchaseOrderLineId:"Purchase order line", salesOrderLineId:"Sales order line", version:"Version" }
function documentLabel(key:string) { return t(labels[key] ?? heading(key)) }

export function DocumentReference({kind,id}:{kind:'purchase-orders'|'sales-orders';id:string}) {
  useLocale()

 const {state}=useAuth()
 const grant=kind==='purchase-orders'?'PURCHASE_ORDER_READ':'SALES_ORDER_READ'
 const allowed=state.status==='authenticated'&&state.user.permissions.includes(grant)
 const result=useCatalogRead(allowed&&id?`/${kind}/${id}`:null,0,value=>facts(facts(decodeFacts(value,false)).order),false,true)
 const header=result.data??null
 return allowed?<Link to={'/workspace/'+kind+'?id='+id}>{header?text(header.code):t("Order #")+id}<span className="sr-only"> {t(" (reference ")}{id})</span></Link>:<span>{t("Order #")}{id}</span>
}

export function DocumentCell({field,value,warehouse}:{field:string;value:Fact|undefined;warehouse?:string}) {
  useLocale()

 if(value===undefined)return <span>{t("Not provided")}</span>
 if(value===null)return <span>{field==='batchId'?t("No batch"):t("Not recorded")}</span>
 if(typeof value==='object')return <FactView value={value} compact/>
 if(typeof value==='boolean')return <span>{value?t("Yes"):t("No")}</span>
 if(referenceResources[field])return <EntityReference resource={referenceResources[field]} id={value} warehouse={warehouse}/>
 if(field==='purchaseOrderId'||field==='salesOrderId')return <DocumentReference kind={field==='purchaseOrderId'?'purchase-orders':'sales-orders'} id={value}/>
 if(field==='status'||field.endsWith(t("Status")))return <Status>{value}</Status>
 if(field.endsWith("At"))return <BusinessValue value={value} date/>
 if(quantities.test(field))return <BusinessValue value={value}/>
 return <span className={field.endsWith('Id')?'exact-value':undefined}>{value}</span>
}

const linePriority=['id','productId','quantity','enteredQuantity','baseQuantity','orderUnitId','enteredUnitId','baseUnitId','direction','sourceLocationId','destinationLocationId','locationId','batchId','purchaseOrderLineId','salesOrderLineId','status','unitPrice']
export function DocumentLines({lines,warehouse,destinationWarehouse,label=t("Document lines")}:{lines:Facts[];warehouse?:string;destinationWarehouse?:string;label?:string}) {
  useLocale()

 if(!lines.length)return <EmptyState>{t("No lines are recorded in this document.")}</EmptyState>
 const keys=[...new Set(lines.flatMap(row=>Object.keys(row)))].filter(key=>key!=='version')
 const columns=[...linePriority.filter(key=>keys.includes(key)),...keys.filter(key=>!linePriority.includes(key))]
 return <Table aria-label={t(label)}><caption>{t(label)} {t(" · exact saved quantities and units")}</caption><thead><tr>{columns.map(key=><th key={key} scope="col">{documentLabel(key)}</th>)}</tr></thead>
  <tbody>{lines.map((row,index)=><tr key={text(row.id)||index}>{columns.map(key=><td key={key} className={quantities.test(key)&&typeof row[key]==='string'?'numeric-cell':undefined}>
   <DocumentCell field={key} value={row[key]} warehouse={key==='destinationLocationId'?destinationWarehouse||text(row.destinationWarehouseId):text(row.warehouseId)||warehouse}/>
  </td>)}</tr>)}</tbody></Table>
}

export function DocumentSummary({header,warehouse}:{header:Facts;warehouse?:string}) {
  useLocale()

 const keys=['warehouseId','supplierId','customerId','purchaseOrderId','salesOrderId','documentDate','receivedAt','issuedAt','expectedDeliveryOn','requestedDeliveryOn','version','reason','note']
 return <div className="document-summary">
  <header className="document-heading"><h2><code>{text(header.code)||t("Document #")+text(header.id)}</code></h2><Status>{text(header.status)}</Status><span className="document-id">{t("Reference #")}{text(header.id)}</span>{text(header.currency)&&<span aria-label={t("Source currency")}>{text(header.currency)}</span>}</header>
  {header.sourceWarehouseId&&header.destinationWarehouseId&&<div className="transfer-route" aria-label={t("Transfer route")}>
   <section><h3>{t("Source warehouse")}</h3><DocumentCell field="sourceWarehouseId" value={header.sourceWarehouseId}/></section><span aria-hidden="true">→</span><section><h3>{t("Destination warehouse")}</h3><DocumentCell field="destinationWarehouseId" value={header.destinationWarehouseId}/></section>
  </div>}
  <dl className="catalog-detail">{keys.filter(key=>header[key]!==undefined).map(key=><div key={key}><dt>{documentLabel(key)}</dt><dd><DocumentCell field={key} value={header[key]} warehouse={warehouse}/></dd></div>)}</dl>
 </div>
}

export function DocumentDetail({detail,header,warehouse}:{detail:Facts;header:Facts;warehouse?:string}) {
  useLocale()

 const lines=Array.isArray(detail.lines)?detail.lines.map(facts):[]
 // Read only the already-decoded, permission-filtered projection. Snapshots stay unchanged.
 return <><DocumentSummary header={header} warehouse={warehouse}/><DocumentLines lines={lines.map(row=>({...row,...(row.conversion&&typeof row.conversion==='object'&&!Array.isArray(row.conversion)?Object.fromEntries(Object.entries(row.conversion).filter(([key])=>['enteredQuantity','enteredUnitId','baseUnitId','originalQuantity','originalUnitId'].includes(key))):{})}))} warehouse={text(header.warehouseId)||text(header.sourceWarehouseId)||warehouse} destinationWarehouse={text(header.destinationWarehouseId)}/>
  <details className="document-evidence"><summary>{t("Saved conversion, lifecycle and document evidence")}</summary><FactView value={detail}/></details></>
}

export function DocumentList({data,open,warehouse,label}:{data:Facts[];open:(id:string)=>void;warehouse:string;label:string}) {
  useLocale()

 const keys=['supplierId','customerId','sourceWarehouseId','destinationWarehouseId','createdAt'].filter(key=>data.some(row=>row[key]!==undefined))
 return <Table aria-label={t(label)}><thead><tr><th scope="col">{t("Document")}</th><th scope="col">{t("Lifecycle")}</th>{keys.map(key=><th scope="col" key={key}>{documentLabel(key)}</th>)}</tr></thead><tbody>{data.map(row=><tr key={text(row.id)}>
  <td><Button className="secondary" onClick={()=>open(text(row.id))}>{text(row.code)||t("Document #")+text(row.id)}</Button></td><td><Status>{text(row.status)}</Status></td>{keys.map(key=><td key={key}><DocumentCell field={key} value={row[key]} warehouse={warehouse}/></td>)}
 </tr>)}</tbody></Table>
}

export function WorkflowEvidence({value,warehouse}:{value:Facts;warehouse?:string}) {
  useLocale()

 const primary=Object.fromEntries(Object.entries(value).filter(([,v])=>v===null||typeof v!=='object'))
 const sections=Object.entries(value).filter(([,v])=>v!==null&&typeof v==='object')
 return <><dl className="catalog-detail">{Object.entries(primary).map(([key,v])=><div key={key}><dt>{documentLabel(key)}</dt><dd><DocumentCell field={key} value={v} warehouse={warehouse}/></dd></div>)}</dl>
  {sections.map(([key,v])=>Array.isArray(v)&&v.every(row=>row&&typeof row==='object'&&!Array.isArray(row))?<section key={key}><h3>{documentLabel(key)}</h3><DocumentLines label={documentLabel(key)} lines={v.map(facts)} warehouse={warehouse}/></section>:<details key={key} className="document-evidence"><summary>{documentLabel(key)}</summary><FactView value={v}/></details>)}
 </>
}

export function SourceLineOption({line,quantityField='baseQuantity'}:{line:Facts;quantityField?:string}) {
  useLocale()

 const {state}=useAuth()
 const admitted=state.status==='authenticated'&&state.user.permissions.includes('PRODUCT_READ')
 const id=text(line.productId)
 const result=useCatalogRead(admitted&&id?`/products/${id}`:null,0,value=>facts(decodeFacts(value,false)),false,true)
 return <option value={text(line.id)}>{t("Line ")}{text(line.id)} · {result.data?text(result.data.sku)+' · '+text(result.data.name):t("Product #")+id}{line[quantityField]!==undefined?t(" · Quantity ")+text(line[quantityField]):''}</option>
}
