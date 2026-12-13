import { t, useLocale } from '../../shared/i18n/locale'
import {useId} from 'react'
import {text,type Facts} from '../purchasing/contracts'
import {countCoordinate} from './contracts'
const colors=['#4B5055','#B88A56','#476C92','#357A50']
export function CountChart({title,labels,series,mode='bar'}:{title:string;labels:string[];series:{name:string;values:(string|null)[]}[];mode?:'bar'|'line'}){
  useLocale()

 const id=useId();const values=series.flatMap(s=>s.values.filter((v):v is string=>v!==null))
 const safe=values.every(v=>/^[0-9]+$/.test(v)&&BigInt(v)<=9007199254740991n)
 const max=safe?values.reduce((a,v)=>BigInt(v)>a?BigInt(v):a,0n):0n
 const x=(i:number)=>65+(labels.length<2?300:i*610/(labels.length-1));const y=(value:string)=>230-(countCoordinate(value,max)??0)*190
 const slot=620/Math.max(1,labels.length);const barWidth=Math.min(30,slot*.8/Math.max(1,series.length))
 return <figure className="report-chart"><figcaption id={id}>{t(title)} {t(" · counts, zero baseline")}</figcaption>
 {!safe?<p>{t("Chart unavailable at this numeric range. Exact values remain in the table.")}</p>:!values.length?<p>{t("No admitted chart values.")}</p>:<div className="chart-viewport" role="region" tabIndex={0} aria-label={t(title)+t(" chart; scroll horizontally for labels")}><svg role="img" aria-labelledby={id} viewBox="0 0 760 285">
 <defs>{series.map((s,k)=><pattern key={t(s.name)} id={id+'-series-'+k} width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill={colors[k%colors.length]}/><path d={k%2?"M0 0L8 8":"M0 8L8 0"} stroke="#fff" strokeWidth={k>=4?3:1}/></pattern>)}</defs>
 <desc>{t("Count scale from zero to ")}{max.toString()}{t(". Exact values are available in the table below. Missing values are gaps.")}</desc>
 <path d="M60 35 V230 H715" fill="none" stroke="#777D83"/><text x="10" y="40">{max.toString()}</text><text x="35" y="235">0</text><text x="12" y="18">{t("Count")}</text>
 {series.map((s,k)=><g key={t(s.name)} fill={colors[k%colors.length]} stroke={colors[k%colors.length]}>
 {s.values.map((value,i)=>value===null?null:mode==='line'?<g key={i}>
 {i>0&&s.values[i-1]!==null&&<line x1={x(i-1)} y1={y(s.values[i-1]!)} x2={x(i)} y2={y(value)} strokeWidth="2" strokeDasharray={['','6 3','2 3','10 3 2 3'][k%4]}/>}
 <circle aria-label={`${labels[i]} · ${t(s.name)}: ${value}`} cx={x(i)} cy={y(value)} r="4"><title>{labels[i]} · {t(s.name)}: {value}</title></circle></g>:<rect key={i} fill={'url(#'+id+'-series-'+k+')'} aria-label={`${labels[i]} · ${t(s.name)}: ${value}`} x={65+i*slot+slot*.1+k*barWidth} width={barWidth} y={y(value)} height={230-y(value)}><title>{labels[i]} · {t(s.name)}: {value}</title></rect>)}
 </g>)}
 <text x="65" y="263">{labels[0]}</text><text x="710" y="263" textAnchor="end">{labels.at(-1)}</text>
 </svg></div>}
 <div className="chart-legend">{series.map((s,k)=><span key={t(s.name)}><i className={'chart-series-'+k%colors.length+(k>=4?' chart-hatched':'')}/>{t(s.name)}</span>)}</div>
 <details><summary>{t("Exact chart data")}</summary><div className="table-scroll" role="region" tabIndex={0} aria-label={t(title)+t(" exact data")}><table><thead><tr><th>{t("Period / warehouse")}</th>{series.map(s=><th key={t(s.name)}>{t(s.name)} {t(" (count)")}</th>)}</tr></thead><tbody>{labels.map((label,i)=><tr key={i}><th>{t(label)}</th>{series.map(s=><td key={t(s.name)}>{s.values[i]??t("Unavailable")}</td>)}</tr>)}</tbody></table></div></details>
 </figure>
}
export function DistributionChart({rows}:{rows:Facts[]}){
  useLocale()
return <CountChart title={t("Warehouse distribution · current page")} labels={rows.map(row=>'WH '+text(row.warehouseId))} series={[{name:'Stocked SKUs',values:rows.map(row=>text(row.stockedSkuCount)||null)}]}/>}
