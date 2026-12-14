import { expect, test, type Page } from '@playwright/test'
import { vi } from '../src/shared/i18n/vi.js'

async function fixture(page: Page, signedIn = true, language: string | null = null) {
  const user = { id: 1, username: 'SyntheticViewer', roles: ['VIEWER'], permissions: ['REPORT_READ'], warehouseScope: { globalAccess: false, warehouseIds: [] } }
  let overrides = { displayName: null as string | null, language, timeZone: null as string | null }
  let version = 0
  let forceConflict = false
  let loadFailure = false
  const session = () => ({ user, accessToken: 'synthetic-profile-token', tokenType: 'Bearer', accessTokenExpiresAt: new Date(Date.now() + 600000).toISOString() })
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname
    let status = 200, data: unknown = { content: [], totalElements: 0 }
    if (path.endsWith('/csrf')) data = { csrfToken: 'a'.repeat(43) }
    else if (path.endsWith('/login')) { signedIn = true; data = session() }
    else if (path.endsWith('/refresh')) { status = signedIn ? 200 : 401; data = signedIn ? session() : null }
    else if (path.endsWith('/logout')) { signedIn = false; data = null }
    else if (path.endsWith('/me')) data = user
    else if (path.endsWith('/me/email')) data = { captureEnabled: false, verifiedAddress: null, pendingAddress: null }
    else if (path.includes('/me/profile')) {
      if (loadFailure && route.request().method() === 'GET') status = 503
      if (route.request().method() !== 'GET') {
        const body = route.request().postDataJSON()
        if (forceConflict || body.version !== version) status = 409
        else { overrides = path.endsWith('/reset') ? { displayName: null, language: null, timeZone: null } : { displayName: body.displayName, language: body.language, timeZone: body.timeZone }; version++ }
      }
      data = { version, overrides, effective: { displayName: overrides.displayName ?? user.username, language: overrides.language ?? url.searchParams.get('browserLanguage') ?? 'en', timeZone: overrides.timeZone ?? 'Asia/Ho_Chi_Minh' } }
    } else if (path.endsWith('/dashboard')) data = { generatedAt: '2026-12-12T20:01:02.123456Z', inventory: { stockedSkus: 2, activeWarehouses: 1, availableSkus: 2, zeroAvailableSkus: 0 } }
    await route.fulfill({ status, json: { success: status === 200, data } })
  })
  return { conflict: (value: boolean) => { forceConflict = value }, failLoad: (value: boolean) => { loadFailure = value }, version: () => version, revokeReport: () => { user.permissions = [] } }
}

test('browser reset updates effective fallback without discarding the profile draft', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('stockflow.language', 'vi'))
  await fixture(page)
  await page.goto('/account')
  await page.getByLabel(vi['Display name'], { exact: true }).fill('Unsaved fallback draft')
  await page.getByRole('button', { name: vi['Reset browser language'], exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('.account-effective').getByText('English', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('Unsaved fallback draft')
  expect(await page.evaluate(() => localStorage.getItem('stockflow.language'))).toBeNull()
})

test('profile saves and resets in EN/VI and preserves edits on version conflicts', async ({ page }) => {
  const api = await fixture(page)
  await page.goto('/account')
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('')
  await page.setViewportSize({ width: 320, height: 850 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByLabel('Display name', { exact: true }).fill('Synthetic Name')
  await page.getByLabel('Account language', { exact: true }).focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByLabel('Account language', { exact: true })).toHaveValue('en')
  await page.getByLabel('Account language', { exact: true }).selectOption('vi')
  await page.getByRole('button', { name: 'Save preferences', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi')
  await expect(page.getByLabel(vi['Display name'], { exact: true })).toHaveValue('Synthetic Name')
  expect(api.version()).toBe(1)
  api.revokeReport()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByLabel(vi['Display name'], { exact: true })).toHaveValue('Synthetic Name')
  await page.setViewportSize({ width: 320, height: 850 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  api.conflict(true)
  await page.getByLabel(vi['Display name'], { exact: true }).fill('Unsaved Draft')
  await page.getByRole('button', { name: vi['Save preferences'], exact: true }).click()
  await expect(page.getByRole('region', { name: vi['Profile and preferences'], exact: true }).getByRole('alert')).toHaveText(vi['Preferences changed elsewhere. Your edits are kept. Reload and review before saving.'])
  await expect(page.getByLabel(vi['Display name'], { exact: true })).toHaveValue('Unsaved Draft')
  await expect(page.getByRole('button', { name: vi['Save preferences'], exact: true })).toBeDisabled()
  api.conflict(false)
  await page.getByRole('button', { name: vi['Reload preferences'], exact: true }).click()
  await page.getByRole('button', { name: vi['Keep editing'], exact: true }).click()
  await expect(page.getByLabel(vi['Display name'], { exact: true })).toHaveValue('Unsaved Draft')
  await page.getByRole('button', { name: vi['Reload preferences'], exact: true }).click()
  await page.getByRole('button', { name: vi['Discard edits and reload'], exact: true }).click()
  await expect(page.getByLabel(vi['Display name'], { exact: true })).toHaveValue('Synthetic Name')
  api.conflict(true)
  await page.getByRole('button', { name: vi['Reset account preferences'], exact: true }).click()
  await page.getByRole('button', { name: vi['Confirm reset'], exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(api.version()).toBe(1)
  api.conflict(false)
  await page.reload()
  await page.getByRole('button', { name: vi['Reset account preferences'], exact: true }).click()
  await page.getByRole('button', { name: vi['Confirm reset'], exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('')
  expect(api.version()).toBe(2)
  await page.getByRole('button', { name: 'Reset browser language', exact: true }).click()
  expect(await page.evaluate(() => localStorage.getItem('stockflow.language'))).toBeNull()
  await page.getByLabel('Display name', { exact: true }).fill('Keep this draft')
  await page.getByRole('button', { name: 'Security and sessions', exact: true }).click()
  await page.getByRole('link', { name: 'Change password', exact: true }).click()
  await expect(page.getByText('Discard unsaved changes?', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing', exact: true }).click()
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('Keep this draft')
})

test('account locale wins after login, workspace choice stays temporary, logout restores browser and timezone is display only', async ({ page }) => {
  await fixture(page, false, 'vi')
  await page.goto('/login')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.getByLabel('Language', { exact: true }).selectOption('en')
  await page.getByLabel('Username', { exact: true }).fill('SyntheticViewer')
  await page.getByLabel('Password', { exact: true }).fill('SyntheticOnly!')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi')
  await page.locator('.language-select select').selectOption('en')
  await page.goto('/account')
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi')
  await page.getByLabel(vi['Display timezone'], { exact: true }).selectOption('UTC')
  await page.getByRole('button', { name: vi['Save preferences'], exact: true }).click()
  await expect(page.getByLabel(vi['Display timezone'], { exact: true })).toHaveValue('UTC')
  await page.goto('/workspace/dashboard')
  await expect(page.locator('.business-timestamp').first()).toContainText('20:01:02.123456')
  await expect(page.locator('.business-timestamp').first()).toContainText('UTC')
  await page.goto('/account')
  await page.getByLabel(vi['Display name'], { exact: true }).focus()
  await expect(page.getByLabel(vi['Display name'], { exact: true })).toBeFocused()
  await page.getByRole('button', { name: vi['Security and sessions'], exact: true }).click()
  await page.getByRole('button', { name: vi['Sign out'], exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  expect(await page.evaluate(() => localStorage.getItem('stockflow.language'))).toBe('en')
  expect(await page.evaluate(() => JSON.stringify(Object.entries(localStorage)))).not.toContain('Synthetic Name')
})

test('account cards keep one primary preference action, accessible controls and narrow EN/VI reflow', async ({ page }) => {
  await fixture(page)
  await page.goto('/account')
  await expect(page.getByLabel('Display name', { exact: true })).toBeVisible()
  for (const locale of ['en', 'vi'] as const) {
    const label = (text: string) => locale === 'vi' ? vi[text] : text
    await page.locator('.language-select select').selectOption(locale)
    await page.getByRole('button', { name: label('Profile and preferences'), exact: true }).click()
    for (const width of [1440, 375, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(page.locator('.account-cards .surface')).toHaveCount(3)
      expect((await page.locator('.account-page').boundingBox())!.width).toBeLessThanOrEqual(900)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await expect(page.locator('.account-cards .surface').first().locator('button:not(.secondary)')).toHaveCount(1)
      await expect(page.getByRole('button', { name: label('Reload preferences'), exact: true })).toHaveCount(0)
      await expect(page.locator('.account-effective')).not.toContainText('Asia/Ho_Chi_Minh')
      await expect(page.locator('.account-effective')).toContainText(label('Vietnam time (UTC+7)'))
      const name = page.getByLabel(label('Display name'), { exact: true })
      await name.focus(); await expect(name).toBeFocused()
      await page.keyboard.press('Tab'); await expect(page.getByLabel(label('Account language'), { exact: true })).toBeFocused()
      await page.keyboard.press('Tab'); await expect(page.getByLabel(label('Display timezone'), { exact: true })).toBeFocused()
      await page.keyboard.press('Tab'); await expect(page.getByRole('button', { name: label('Save preferences'), exact: true })).toBeFocused()
    }
    await expect(page.getByRole('button', { name: label('Sign out all sessions'), exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: label('Security and sessions'), exact: true }).click()
    await expect(page.getByLabel(label('Display name'), { exact: true })).toBeHidden()
    await page.getByRole('button', { name: label('Sign out all sessions'), exact: true }).click()
    await expect(page.getByRole('group', { name: label('Sign out all sessions'), exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: label('Confirm sign-out'), exact: true })).toHaveClass(/account-session-danger/)
    await page.getByRole('button', { name: label('Cancel'), exact: true }).click()
  }
})

test('account load failure surfaces secondary Reload and recovers without a normal reload action', async ({ page }) => {
  const api = await fixture(page)
  api.failLoad(true)
  await page.goto('/account')
  await expect(page.getByRole('region', { name: 'Profile and preferences', exact: true }).getByRole('alert')).toHaveText('Preferences could not be loaded.')
  const reload = page.getByRole('button', { name: 'Reload preferences', exact: true })
  await expect(reload).toHaveClass('secondary')
  api.failLoad(false)
  await reload.click()
  await expect(page.getByLabel('Display name', { exact: true })).toBeVisible()
  await expect(reload).toHaveCount(0)
})
