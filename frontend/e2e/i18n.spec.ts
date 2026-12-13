import { expect, test } from '@playwright/test'
import { modules } from '../src/app/navigation.js'
import { vi } from '../src/shared/i18n/vi.js'

test('login language switch retains input, is keyboard accessible and defaults safely to English', async ({ page }) => {
  let logins = 0
  await page.addInitScript(() => localStorage.setItem('stockflow.language', 'invalid'))
  await page.route('**/api/v1/auth/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/login')) logins++
    await route.fulfill({ status: path.endsWith('/csrf') ? 200 : 401, json: { success: path.endsWith('/csrf'), data: path.endsWith('/csrf') ? { csrfToken: 'a'.repeat(43) } : null } })
  })
  await page.goto('/login')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.getByLabel('Username', { exact: true }).fill('SyntheticName')
  await page.getByLabel('Password', { exact: true }).fill('Synthetic!Locale123')
  const language = page.getByLabel('Language', { exact: true })
  await language.focus(); await expect(language).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi')
  await expect(page.getByRole('heading', { name: 'Đăng nhập StockFlow' })).toBeVisible()
  await expect(page).toHaveTitle('Đăng nhập | StockFlow WMS')
  await expect(page.getByLabel('Tên đăng nhập', { exact: true })).toHaveValue('SyntheticName')
  const password = page.getByLabel('Mật khẩu', { exact: true })
  await expect(password).toHaveValue('Synthetic!Locale123')
  await expect(password).toHaveAttribute('type', 'password')
  await expect(password).toHaveAttribute('autocomplete', 'current-password')
  await page.getByRole('button', { name: 'Hiện mật khẩu', exact: true }).click()
  await expect(password).toBeFocused()
  await page.getByRole('button', { name: 'Ẩn mật khẩu', exact: true }).click()
  expect(logins).toBe(0)
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveText('Đăng nhập thất bại. Kiểm tra tên đăng nhập và mật khẩu.')
  await page.getByLabel('Ngôn ngữ', { exact: true }).selectOption('en')
  await expect(page.getByRole('alert')).toHaveText('Sign-in failed. Check your username and password.')
  expect(await page.evaluate(() => Object.entries(localStorage))).toContainEqual(['stockflow.language', 'en'])
  expect(await page.evaluate(() => JSON.stringify(Object.entries(localStorage)))).not.toContain('Synthetic!Locale123')
})

test('every existing module and account screen smoke in EN/VI at desktop and narrow widths', async ({ page }) => {
  test.setTimeout(180000)
  let accountLanguage = 'en'
  const permissions = [...new Set([...modules.map(module => module.permission), 'INVENTORY_COST_READ', 'PERMISSION_READ', 'PRODUCT_READ', 'CATEGORY_READ', 'UNIT_READ', 'BATCH_READ', 'SUPPLIER_READ', 'CUSTOMER_READ'])]
  const user = { id: 1, username: 'Password', roles: ['ADMIN'], permissions, warehouseScope: { globalAccess: true, warehouseIds: [11] } }
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    let data: unknown = { content: [], totalElements: 0 }
    if (path.endsWith('/me/profile')) data = { version: 0, overrides: { displayName: null, language: accountLanguage, timeZone: null }, effective: { displayName: user.username, language: accountLanguage, timeZone: 'Asia/Ho_Chi_Minh' } }
    else if (path.endsWith('/csrf')) data = { csrfToken: 'a'.repeat(43) }
    else if (path.endsWith('/refresh')) data = { user, accessToken: 'synthetic-i18n-token', tokenType: 'Bearer', accessTokenExpiresAt: new Date(Date.now() + 600000).toISOString() }
    else if (path.endsWith('/me')) data = user
    else if (path.endsWith('/dashboard')) data = { generatedAt: '2026-12-13T00:00:00.123456Z', inventory: { stockedSkus: 2, activeWarehouses: 1, availableSkus: 2, zeroAvailableSkus: 0 } }
    else if (path.endsWith('/operational-audit')) data = { events: [], nextBeforeId: null }
    else if (path.endsWith('/roles')) data = [{ id: 1, code: 'ADMIN', name: 'Administrator' }]
    else if (path.endsWith('/permissions')) data = [{ id: 1, code: 'USER_READ', name: 'Read users' }]
    else if (path.endsWith('/warehouses')) data = { content: [{ id: 11, code: 'WH-01', name: 'Products', status: 'ACTIVE', version: 0, address: null }], totalElements: 1 }
    else if (path.includes('/reports/')) data = { rows: [], nextCursor: null, generatedAt: '2026-12-13T00:00:00Z' }
    await route.fulfill({ json: { success: true, data } })
  })
  await page.goto('/workspace')
  for (const locale of ['en', 'vi'] as const) {
    accountLanguage = locale
    await page.locator('.language-select select').selectOption(locale)
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 850 })
      for (const module of modules) {
        await page.goto('/workspace/' + module.id)
        await expect(page.locator('html')).toHaveAttribute('lang', locale)
        const scope = page.getByRole('combobox', { name: locale === 'en' ? 'Warehouse scope' : 'Phạm vi kho', exact: true })
        if (module.scope === 'one') await scope.selectOption('11')
        await expect(page.locator('main h1')).toHaveCount(1)
        const titles: Record<string, string> = { dashboard: 'Warehouse dashboard', users: 'User administration', roles: 'Roles and permissions', reports: 'Reporting center', audit: 'Operational audit', locations: 'Warehouse locations', units: 'Units', 'inventory-movements': 'Stock movements', batches: 'Batch information' }
        const title = titles[module.id] ?? module.label
        await expect(page.locator('main h1')).toHaveText(locale === 'en' ? title : vi[title])
        await expect(page.getByRole('alert')).toHaveCount(0)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${locale}/${width}/${module.id}`).toBe(true)
        await expect(scope.locator('option[value="11"]')).toContainText('Products')
      }
    }
    await page.goto('/account')
    await expect(page.getByRole('heading', { name: locale === 'en' ? 'Account security' : vi['Account security'], exact: true })).toBeVisible()
    await expect(page.locator('.disclosure > summary')).toHaveText('Password')
    await page.goto('/account/change-password')
    await expect(page.getByLabel(locale === 'en' ? 'Current password' : vi['Current password'], { exact: true })).toBeVisible()
  }
})
