// Presentation only: never parse identifiers or exact decimal strings as Number.
export function isExactNumeric(value: unknown): value is string {
  return typeof value === 'string' && /^[+-]?\d+(?:\.\d+)?$/.test(value)
}

export function exactGrouped(value: string, locale: 'en' | 'vi' = 'en'): string {
 if (!isExactNumeric(value)) return value
 const [whole,fraction] = value.split('.')
 return whole.replace(/\B(?=(\d{3})+(?!\d))/g, locale === 'vi' ? '.' : ',') + (fraction === undefined ? '' : (locale === 'vi' ? ',' : '.') + fraction)
}
export function businessTimestamp(value: string, locale: 'en' | 'vi' = 'en', timeZone: 'Asia/Ho_Chi_Minh' | 'UTC' = 'Asia/Ho_Chi_Minh'): string {
 if (!/^\d{4}-\d{2}-\d{2}T/.test(value)) return value
 const date = new Date(value)
 if (!Number.isFinite(date.getTime())) return value
 const fraction = /\.(\d+)/.exec(value)?.[1]
 const formatter = new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-GB', {timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
 return formatter.formatToParts(date).map(part => part.value + (part.type === 'second' && fraction ? '.' + fraction : '')).join('') + (timeZone === 'UTC' ? ' UTC' : ' UTC+07 (Asia/Ho_Chi_Minh)')
}
