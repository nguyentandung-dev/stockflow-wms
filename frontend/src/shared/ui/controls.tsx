import { t, useLocale } from '../i18n/locale'
import { Children, cloneElement, isValidElement, Component, useEffect, useRef, type ComponentProps, type ReactNode, type ReactElement } from 'react'
import { isExactNumeric } from './value-presentation'

function tableCells(nodes: ReactNode): ReactNode {
  return Children.map(nodes, node => {
    if (!isValidElement(node) || typeof node.type !== 'string') return node
    const element = node as ReactElement<ComponentProps<'td'>>
    const props = element.props
    if (node.type === 'td' && isExactNumeric(props.children)) return cloneElement(element, {className: [props.className, 'numeric-cell'].filter(Boolean).join(' ')})
    if (['thead','tbody','tfoot','tr'].includes(node.type)) return cloneElement(element, {}, tableCells(props.children))
    return node
  })
}

export class FeatureBoundary extends Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  render(){return this.state.failed?<ErrorState retry={()=>window.location.reload()}>{t("This module could not be loaded. Reload to retry; saved posting identities remain available.")}</ErrorState>:this.props.children}
}

export function Button(props: ComponentProps<'button'>) {
  useLocale()
 return <button type="button" {...props} /> }
export function Input(props: ComponentProps<'input'>) {
  useLocale()
 return <input {...props} /> }
export function Select(props: ComponentProps<'select'>) {
  useLocale()
 return <select {...props} /> }
export function SearchField({ label, ...props }: ComponentProps<'input'> & { label: string }) {
  useLocale()

  return <label>{t(label)}<Input {...props} type="search" /></label>
}
export function Card({ children }: { children: ReactNode }) {
  useLocale()
 return <section className="surface">{children}</section> }
export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  const locale = useLocale()

  useEffect(() => { document.title = title + ' | StockFlow WMS' }, [title, locale])
  return <header className="page-heading"><h1>{title}</h1>{children}</header>
}
export function Status({ children }: { children: ReactNode }) {
  useLocale()
 return <span className="status-label" data-status={typeof children === 'string' ? children.toUpperCase() : undefined}>{typeof children === 'string' ? t(children) : children}</span> }
export function Table(props: ComponentProps<'table'>) {
  useLocale()

  return <div className="table-scroll" tabIndex={0} role="region" aria-label={props['aria-label'] ? t("{0} - scroll horizontally for more columns", {0: props['aria-label']}) : t("Data table - scroll horizontally for more columns")}><table {...props}>{tableCells(props.children)}</table></div>
}
export function Pagination({ page, hasNext, change }: { page: number; hasNext: boolean; change: (page: number) => void }) {
  useLocale()

  return <nav aria-label={t("Pagination")} className="pagination">
    <Button disabled={page === 0} onClick={() => change(page - 1)}>{t("Previous")}</Button>
    <span aria-live="polite">{t("Page ")}{page + 1}</span>
    <Button disabled={!hasNext} onClick={() => change(page + 1)}>{t("Next")}</Button>
  </nav>
}
export function Notification({ children, error = false }: { children: ReactNode; error?: boolean }) {
  useLocale()

  return <p className="notice" role={error ? 'alert' : 'status'}>{children}</p>
}
export function Loading({ children = t("Loading…") }: { children?: ReactNode }) {
  useLocale()
 return <p role="status">{children}</p> }
export function EmptyState({ children }: { children: ReactNode }) {
  useLocale()
 return <Card><p>{children}</p></Card> }
export function ErrorState({ children, retry }: { children: ReactNode; retry?: () => void }) {
  useLocale()

  return <Card><Notification error>{children}</Notification>{retry && <Button onClick={retry}>{t("Retry")}</Button>}</Card>
}
export function Unauthorized() {
  useLocale()

  return <><PageHeader title={t("Access denied")} /><ErrorState>{t("Your current permissions do not allow this page.")}</ErrorState></>
}
export function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  useLocale()

  const details = useRef<HTMLDetailsElement>(null)
  return <details ref={details} className="disclosure" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
  }} onKeyDown={event => {
    if (event.key === 'Escape' && details.current?.open) {
      details.current.open = false
      details.current.querySelector('summary')?.focus()
    }
  }}>
    <summary>{label}</summary><div className="disclosure-panel" onClick={event => {
      if (event.target instanceof Element && event.target.closest('a,button') && details.current) details.current.open = false
    }}>{children}</div>
  </details>
}
export function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  useLocale()

  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    const trigger = document.activeElement
    element?.showModal()
    return () => { element?.close(); if (trigger instanceof HTMLElement) trigger.focus() }
  }, [])
  return <dialog ref={dialog} aria-label={t(title)} onCancel={event => { event.preventDefault(); close() }}>
    <h2>{t(title)}</h2>{children}
  </dialog>
}
export function ConfirmationDialog({ title, children, confirm, close }: {
  title: string; children: ReactNode; confirm: () => void; close: () => void
}) {
  useLocale()

  return <Dialog title={t(title)} close={close}>{children}<div className="pagination">
    <Button autoFocus className="secondary" onClick={close}>{t("Cancel")}</Button>
    <Button onClick={confirm}>{t("Confirm")}</Button>
  </div></Dialog>
}
