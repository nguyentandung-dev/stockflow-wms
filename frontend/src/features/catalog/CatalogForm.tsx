import { t, useLocale } from '../../shared/i18n/locale'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useBlocker } from 'react-router'
import { Button, Dialog, Input, Notification } from '../../shared/ui/controls'
import { ApiError } from '../../shared/api/client'
import { useAuth } from '../auth/auth-context'
import { editFields, payload, type Field, type Path, type Resource, type Row } from './contracts'
import { catalogMessage } from './read'

export {ReferencePicker} from './Lookup'
import {ReferencePicker} from './Lookup'

function EditorField({ field, row, canSee, error }: { field: Field; row: Row | null; canSee: boolean; error?: string }) {
  useLocale()

  const value = canSee ? row?.[field.key] : undefined
  const initial = value == null ? (field.key === 'minStock' ? '0' : '') : String(value)
  const control = { name: field.key, 'aria-invalid': Boolean(error), 'aria-describedby': error ? field.key + '-error' : undefined }
  if (field.reference) return <ReferencePicker name={field.key} label={t(field.label)} resource={field.reference}
    value={initial} optional={field.optional} excluded={field.key === 'parentId' ? String(row?.id ?? '') : undefined}
    invalid={Boolean(error)} describedBy={error ? field.key + '-error' : undefined} />
  if (field.type === 'check') return <label className="catalog-check">
    <Input {...control} type="checkbox" defaultChecked={value === true} />{t(field.label)}
  </label>
  if (field.type === 'area') return <label>{t(field.label)}<textarea {...control} defaultValue={initial} maxLength={field.max} /></label>
  return <label>{t(field.label)}{!canSee && <small>{t("Leave blank to preserve the current value.")}</small>}
    <Input {...control} type={field.type === 'email' || field.type === 'tel' ? field.type : 'text'}
      required={!field.optional} defaultValue={initial} readOnly={field.type === 'barcode' && Boolean(row)}
      maxLength={field.type === 'decimal' || field.type === 'barcode' ? undefined : field.max}
      inputMode={field.type === 'decimal' ? 'decimal' : undefined} />
  </label>
}

export function CatalogForm({ resource, row, path, fixedProduct, close, saved, reload }: {
  resource: Resource; row: Row | null; path: Path; fixedProduct?: string; close: () => void; saved: () => void; reload: () => void
}) {
  useLocale()

  const { session, state } = useAuth()
  const grants = state.status === 'authenticated' ? state.user.permissions : []
  const [dirty, setDirty] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [needsReload, setNeedsReload] = useState(false)
  const [fieldsError, setFieldsError] = useState<Record<string, string>>({})
  const summary = useRef<HTMLDivElement>(null)
  const blocker = useBlocker(dirty || busy)
  useEffect(() => {
    if (!dirty && !busy) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy])
  const fields = editFields(resource, row, grants).filter(field =>
    !(field.key === 'productId' && (fixedProduct || !grants.includes('PRODUCT_UPDATE') || !grants.includes('PRODUCT_READ'))))
  function requestClose() {
    if (busy) return
    if (dirty) setDiscard(true)
    else close()
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || needsReload) return
    const created = payload(resource, fields, new FormData(event.currentTarget), row, fixedProduct)
    setFieldsError(created.errors)
    if (Object.keys(created.errors).length) {
      setError(t("Review the highlighted fields."))
      requestAnimationFrame(() => summary.current?.focus())
      return
    }
    setBusy(true)
    setError('')
    try {
      await session.api({ path, method: row ? 'PUT' : 'POST', body: created.body, decode: () => null })
      saved()
    } catch (failure) {
      setError(catalogMessage(failure, true))
      if (!(failure instanceof ApiError) || [0, 403, 409].includes(failure.status)) setNeedsReload(true)
      requestAnimationFrame(() => summary.current?.focus())
    } finally { setBusy(false) }
  }
  return <Dialog title={resource === 'barcodes' && row ? t("Verify barcode identity") : row ? t("Edit record") : t("Create record")} close={requestClose}>
    {(discard || blocker.state === 'blocked') && <div className="notice">
      <p>{t("Discard unsaved changes?")}</p>
      <Button onClick={() => { if (blocker.state === 'blocked') blocker.proceed(); close() }}>{t("Discard changes")}</Button>{' '}
      <Button className="secondary" onClick={() => { setDiscard(false); if (blocker.state === 'blocked') blocker.reset() }}>{t("Keep editing")}</Button>
    </div>}
    <form onSubmit={save} onChange={event => { if(event.target instanceof HTMLInputElement && event.target.type==='search')return; setDirty(true) }}>
      <fieldset disabled={busy || discard || blocker.state === 'blocked'} className="catalog-fields">
        {fields.map(field => <div key={field.key}>
          <EditorField field={field} row={row} canSee={!field.read || grants.includes(field.read)} error={fieldsError[field.key]} />
          {fieldsError[field.key] && <small id={field.key + '-error'} className="field-error">{fieldsError[field.key]}</small>}
        </div>)}
      </fieldset>
      {error && <div ref={summary} tabIndex={-1}><Notification error>{t(error)}</Notification></div>}
      <div className="catalog-actions">
        <Button type="submit" disabled={busy || needsReload || discard || blocker.state === 'blocked'}>
          {busy ? t("Saving…") : resource === 'barcodes' && row ? t("Verify identity") : t("Save")}
        </Button>
        <Button className="secondary" disabled={busy} onClick={requestClose}>{t("Cancel")}</Button>
        {needsReload && <Button className="secondary" onClick={reload}>{t("Discard edits and reload")}</Button>}
      </div>
    </form>
  </Dialog>
}
