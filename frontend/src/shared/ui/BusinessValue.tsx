import { t, useLocale } from '../i18n/locale'
import { exactGrouped, businessTimestamp } from './value-presentation'
export function BusinessValue({value,date=false}:{value:string;date?:boolean}) {
  const locale = useLocale()

 const text=date?businessTimestamp(value, locale):exactGrouped(value, locale)
 return <span className={date ? 'exact-value business-timestamp' : 'exact-value'} title={value}>{text}{text!==value&&<span className="sr-only"> {t(" (exact source: ")}{value})</span>}</span>
}
