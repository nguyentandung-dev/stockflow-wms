import { expect, test, type Page } from '@playwright/test'
import { vi } from '../src/shared/i18n/vi.js'

function text(source: string, language: 'en' | 'vi', values: string[] = []) {
  return (language === 'vi' ? vi[source] ?? source : source).replace(/\{(\d+)\}/g, (_: string, index: string) => values[Number(index)] ?? '')
}

function recordShowFocus(page: Page) {
  return page.evaluateHandle(() => {
    const controller = new AbortController()
    const field = document.querySelector<HTMLInputElement>('input[name="newPassword"]')
    const form = field?.form
    const control = (element: EventTarget | null) => {
      if (!form || !(element instanceof HTMLElement) || !form.contains(element)) return 'OTHER'
      if (element instanceof HTMLInputElement) {
        if (element === field) return 'NEW_PASSWORD'
        if (element.name === 'currentPassword') return 'CURRENT_PASSWORD'
        if (element.name === 'confirmPassword') return 'CONFIRM_PASSWORD'
      }
      if (element instanceof HTMLButtonElement) {
        if (element.type === 'submit') return 'SUBMIT'
        if (field?.id && element.getAttribute('aria-controls') === field.id) return 'SHOW_TOGGLE'
      }
      return element.getAttribute('role') === 'alert' ? 'VALIDATION_ALERT' : 'OTHER'
    }
    const inputType = () => field?.type === 'password' ? 'PASSWORD' : field?.type === 'text' ? 'TEXT' : 'OTHER'
    let before = 'OTHER'
    const events: string[][] = []
    const options = { capture: true, signal: controller.signal }
    for (const event of ['focusin', 'focusout']) {
      document.addEventListener(event, e => {
        if (events.length === 16) events.shift()
        events.push([event, control(e.target), control(document.activeElement)])
      }, options)
    }
    document.addEventListener('keydown', e => {
      if (e.key === 'Enter' && control(e.target) === 'SHOW_TOGGLE') before = inputType()
    }, options)
    return {
      snapshot: () => ({ before, after: inputType(), active: control(document.activeElement), events }),
      stop: () => controller.abort(),
    }
  })
}

async function fixture(page: Page, language: 'en' | 'vi', administrator = false) {
  let signedIn = true, changes = 0, resets = 0
  let reject = false
  const payloads: unknown[] = []
  const user = { id: 1, username: 'SyntheticActor', roles: [administrator ? 'ADMIN' : 'VIEWER'],
    permissions: administrator ? ['USER_READ', 'USER_PASSWORD_RESET'] : [], warehouseScope: { globalAccess: administrator, warehouseIds: [] } }
  const session = () => ({ user, accessToken: 'synthetic-password-token', tokenType: 'Bearer', accessTokenExpiresAt: new Date(Date.now() + 600000).toISOString() })
  await page.addInitScript(language => localStorage.setItem('stockflow.language', language), language)
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    let status = 200, data: unknown = null
    if (path.endsWith('/csrf')) data = { csrfToken: 'a'.repeat(43) }
    else if (path.endsWith('/refresh')) { status = signedIn ? 200 : 401; data = signedIn ? session() : null }
    else if (path.endsWith('/change-password')) {
      changes++; payloads.push(route.request().postDataJSON())
      status = reject ? 401 : 200
      if (!reject) signedIn = false
    } else if (path.endsWith('/reset-password')) { resets++; payloads.push(route.request().postDataJSON()) }
    else if (path.endsWith('/me')) data = user
    else if (path.endsWith('/me/profile')) data = { version: 0, overrides: { displayName: null, language, timeZone: null }, effective: { displayName: user.username, language, timeZone: 'Asia/Ho_Chi_Minh' } }
    else if (path.endsWith('/users/2')) data = { account: { id: 2, username: 'SyntheticTarget', status: 'ACTIVE', lockedUntil: null }, roles: [{ id: 6, code: 'VIEWER', name: 'Viewer' }] }
    await route.fulfill({ status, json: { success: status === 200, data } })
  })
  return { changes: () => changes, resets: () => resets, payloads, reject: (value: boolean) => { reject = value } }
}

for (const language of ['en', 'vi'] as const) {
  const t = (source: string, values?: string[]) => text(source, language, values)
  test(`self password guidance, byte boundary and fresh login in ${language}`, async ({ page, context }, testInfo) => {
    const api = await fixture(page, language)
    await page.goto('/account/change-password')
    await page.setViewportSize({ width: 320, height: 900 })
    const current = page.getByLabel(t('Current password'), { exact: true })
    const next = page.getByLabel(t('New password'), { exact: true })
    const confirm = page.getByLabel(t('Confirm new password'), { exact: true })
    await expect(current).toHaveAttribute('autocomplete', 'current-password')
    await expect(next).toHaveAttribute('autocomplete', 'new-password')
    await expect(next).not.toHaveAttribute('maxlength')
    await expect(next).toHaveAttribute('aria-describedby', /help/)
    await current.fill('synthetic-current-password')
    const over = 'é'.repeat(37)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.evaluate(value => navigator.clipboard.writeText(value), over)
    await next.focus(); await next.press('Control+V')
    await expect(next).toHaveValue(over)
    await confirm.fill(over)
    const focusTrace = language === 'en' ? await recordShowFocus(page).catch(() => undefined) : undefined
    await page.getByRole('button', { name: t('Change password'), exact: true }).click()
    await expect(page.getByRole('alert')).toHaveText(t('Use at least 12 characters and at most 72 UTF-8 bytes.'))
    expect(api.changes()).toBe(0)
    await expect(next).toHaveValue(over)
    const show = page.getByRole('button', { name: t('Show {0}', [t('New password')]), exact: true })
    await show.focus(); await show.press('Enter')
    try {
      await expect(next).toBeFocused()
    } catch (failure) {
      const snapshot = await focusTrace?.evaluate(trace => trace.snapshot()).catch(() => undefined)
      if (snapshot) testInfo.annotations.push({ type: 'password-show-focus', description: JSON.stringify(snapshot) })
      throw failure
    } finally {
      await focusTrace?.evaluate(trace => trace.stop()).catch(() => undefined)
      await focusTrace?.dispose().catch(() => undefined)
    }
    await expect(next).toHaveAttribute('type', 'text')
    expect(api.changes()).toBe(0)
    await next.press('Tab')
    await page.getByRole('button', { name: t('Hide {0}', [t('New password')]), exact: true }).press('Space')
    await expect(next).toHaveAttribute('type', 'password')
    await next.fill('é'.repeat(36)); await confirm.fill('does-not-match')
    await page.getByRole('button', { name: t('Change password'), exact: true }).click()
    await expect(page.getByRole('alert')).toHaveText(t('New passwords must match.'))
    expect(api.changes()).toBe(0)
    await confirm.fill('é'.repeat(36)); api.reject(true)
    await page.getByRole('button', { name: t('Change password'), exact: true }).click()
    await expect(page.getByRole('alert')).toHaveText(t('The current password or session could not be verified.'))
    await expect(page).toHaveURL(/change-password/)
    await expect(current).toHaveValue('')
    api.reject(false)
    await current.fill('synthetic-current-password'); await next.fill('é'.repeat(36)); await confirm.fill('é'.repeat(36))
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('button', { name: t('Change password'), exact: true }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('status')).toContainText(t('Password changed. Sign in again on every device.'))
    expect(api.changes()).toBe(2)
    expect(api.payloads.at(-1)).toEqual({ currentPassword: 'synthetic-current-password', newPassword: 'é'.repeat(36) })
    expect(await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]))).not.toContain('synthetic-current-password')
  })

  test(`administrator reset requires exact target confirmation in ${language}`, async ({ page }) => {
    const api = await fixture(page, language, true)
    await page.goto('/workspace/users?id=2')
    const password = page.getByLabel(t('New reset password'), { exact: true })
    await expect(password).toHaveAttribute('autocomplete', 'new-password')
    await expect(password).not.toHaveAttribute('maxlength')
    await password.fill('é'.repeat(37))
    await page.getByRole('button', { name: t('Review password reset'), exact: true }).click()
    await expect(page.getByRole('alert')).toContainText(t('Use at least 12 characters and at most 72 UTF-8 bytes.'))
    expect(api.resets()).toBe(0)
    await password.fill('synthetic-reset-password')
    await page.getByRole('button', { name: t('Show {0}', [t('New reset password')]), exact: true }).click()
    await expect(password).toBeFocused()
    await page.getByRole('button', { name: t('Review password reset'), exact: true }).click()
    const dialog = page.getByRole('dialog')
    const execute = dialog.getByRole('button', { name: t('Confirm password reset'), exact: true })
    await expect(dialog).toContainText('SyntheticTarget')
    await expect(execute).toBeDisabled()
    await dialog.getByRole('button', { name: t('Cancel'), exact: true }).click()
    expect(api.resets()).toBe(0)
    await expect(password).toHaveValue(''); await expect(password).toHaveAttribute('type', 'password')
    await password.fill('synthetic-reset-password')
    await page.getByRole('button', { name: t('Review password reset'), exact: true }).click()
    await expect(execute).toBeDisabled()
    await dialog.getByRole('checkbox', { name: t('I confirm resetting the password for {0} (account {1}).', ['SyntheticTarget', '2']) }).check()
    await execute.click()
    await expect(page.getByRole('status').filter({ hasText: t('Password reset for {0} (account {1}). All of their sessions ended; they must sign in again. Your session remains active.', ['SyntheticTarget', '2']) })).toBeVisible()
    expect(api.resets()).toBe(1)
    expect(api.payloads).toEqual([{ newPassword: 'synthetic-reset-password' }])
    await expect(page).toHaveURL(/users\?id=2/)
    expect(await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]))).not.toContain('synthetic-reset-password')
  })
}
