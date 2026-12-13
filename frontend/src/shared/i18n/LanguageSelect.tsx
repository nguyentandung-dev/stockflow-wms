import { useLocale, setLocale, t } from './locale'
export function LanguageSelect() {
  const locale = useLocale()
  return <label className="language-select">{t('Language')}
    <select aria-label={t('Language')} value={locale} onChange={event => setLocale(event.target.value === 'vi' ? 'vi' : 'en')}>
      <option value="en" lang="en">English</option>
      <option value="vi" lang="vi">Tiếng Việt</option>
    </select>
  </label>
}
