import { useEffect, useId, useRef, useState, type ComponentProps } from 'react'
import { t, useLocale } from '../i18n/locale'
import { ModuleIcon } from './ModuleIcon'

export const passwordGuidance = 'Use at least 12 characters and at most 72 UTF-8 bytes. Accented characters and emoji can use several bytes. Passwords are not shortened or trimmed.'

export function PasswordField({ label, guidance, ...props }: Omit<ComponentProps<'input'>, 'type' | 'id'> & { label: string; guidance?: string }) {
  useLocale()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const form = input.current?.form
    const hide = () => setVisible(false)
    form?.addEventListener('reset', hide)
    return () => form?.removeEventListener('reset', hide)
  }, [])
  const describedBy = [guidance ? `${id}-help` : '', props['aria-describedby']].filter(Boolean).join(' ') || undefined
  return <div className="login-password-field">
    <label htmlFor={id}>{label}</label>
    <div className="login-password-control">
      <input {...props} ref={input} id={id} type={visible ? 'text' : 'password'} aria-describedby={describedBy} />
      <button type="button" className="login-password-toggle" disabled={props.disabled}
        aria-label={t(visible ? 'Hide {0}' : 'Show {0}', { 0: label })} aria-controls={id}
        onMouseDown={event => event.preventDefault()}
        onClick={() => { setVisible(value => !value); input.current?.focus({ preventScroll: true }) }}>
        <ModuleIcon name={visible ? 'eye-off' : 'eye'} />
      </button>
    </div>
    {guidance && <p id={`${id}-help`}>{t(guidance)}</p>}
  </div>
}
