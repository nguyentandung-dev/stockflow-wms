import { t, useLocale } from '../../shared/i18n/locale'
import { useAuth } from '../auth/auth-context'
import { useCatalogRead } from './read'
import { decodeRow, definitions, type Path, type Resource } from './contracts'

// Detail reads are bounded by the current page. No cross-scope label cache.
function ReferenceLabel({resource,id,warehouse}:{resource:Resource;id:string;warehouse?:string}) {
  useLocale()

 const {state}=useAuth()
 const admitted=state.status==='authenticated'&&state.user.permissions.includes(definitions[resource].read)
 const path:Path|null=admitted&&/^[1-9][0-9]*$/.test(id)?resource==='locations'?(warehouse?`/warehouses/${warehouse}/locations/${id}`:null):`/${resource}/${id}`:null
 const result=useCatalogRead(path,0,v=>decodeRow(v,resource,[]),false,true)
 const row=result.data
 return <span className="entity-reference" title={t("Reference #")+id}>{row?<><strong>{String(row.sku??row.code??row.barcode??id)}</strong>{row.name&&<span>{String(row.name)}</span>}<small className="sr-only">{t("Reference #")}{id}</small></>:<span>#{id}{path&&<small>{result.error?t("Name unavailable"):t("Loading name...")}</small>}</span>}</span>
}

export function EntityReference(props:{resource:Resource;id:string;warehouse?:string}) {
  useLocale()

 const {state}=useAuth()
 return <ReferenceLabel key={JSON.stringify(state)+props.warehouse+props.id} {...props}/>
}
