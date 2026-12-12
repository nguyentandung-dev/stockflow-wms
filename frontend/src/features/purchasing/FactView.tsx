import { t, useLocale } from '../../shared/i18n/locale'
import type { ReactNode } from 'react'
import { Table } from '../../shared/ui/controls'
import { heading } from '../inventory/contracts'
import { type Fact, facts } from './contracts'
import { isExactNumeric } from '../../shared/ui/value-presentation'

export function FactView({ value, compact = false }: { value: Fact; compact?: boolean }): ReactNode {
  useLocale()

 if(value===null)return <span>{t("Not recorded")}</span>
 if(typeof value==='boolean')return <span>{value?t("Yes"):t("No")}</span>
 if(typeof value==='string')return <span className={isExactNumeric(value)?'exact-value':undefined}>{value}</span>
 if(compact && typeof value==='object')return <details className="fact-disclosure"><summary>{t("View evidence")}</summary><FactView value={value}/></details>
 if(Array.isArray(value)){
   if(!value.length)return <p>{t("No entries.")}</p>
   if(value.every(v=>v && typeof v==='object'&&!Array.isArray(v))){
     const entries=value.map(facts)
     const columns=[...new Set(entries.flatMap(row=>Object.keys(row)))]
     return <Table aria-label={t("Record entries")}><thead><tr>{columns.map(key=><th key={key} scope="col">{heading(key)}</th>)}</tr></thead>
       <tbody>{entries.map((row,index)=><tr key={index}>{columns.map(key=><td key={key} className={isExactNumeric(row[key])?'numeric-cell':undefined}>{row[key]===undefined?'—':<FactView value={row[key]} compact/>}</td>)}</tr>)}</tbody></Table>
   }
   return <ul>{value.map((v,i)=><li key={i}><FactView value={v}/></li>)}</ul>
 }
 return <dl className="catalog-detail fact-grid">{Object.entries(value).map(([key,v])=><div className={v!==null&&typeof v==='object'?'fact-section':undefined} key={key}><dt>{heading(key)}</dt><dd><FactView value={v}/></dd></div>)}</dl>
}
