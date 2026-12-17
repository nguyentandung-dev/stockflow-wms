import { expect, test } from '@playwright/test'

test('workspace gates modules, validates scope and clears revoked selection', async ({ page }) => {
  let allowed = ['WAREHOUSE_READ', 'INVENTORY_READ', 'REPORT_READ']
  let ids = [11, 12]
  const user = () => ({ id: 42, username: 'operator', roles: [], permissions: allowed,
    warehouseScope: { globalAccess: false, warehouseIds: ids } })
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    const data = path.endsWith('/csrf') ? { csrfToken: 'a'.repeat(43) } :
      path.endsWith('/me') ? user() : path.endsWith('/warehouses') ? {
        totalElements: 3, content: [
          { id: 11, code: 'A', name: 'North', status: 'ACTIVE' },
          { id: 12, code: 'B', name: 'South', status: 'ACTIVE' },
          { id: 13, code: 'C', name: 'Closed', status: 'INACTIVE' },
        ],
      } : { user: user(), accessToken: 'test-memory-token', tokenType: 'Bearer',
        accessTokenExpiresAt: new Date(Date.now() + 600000).toISOString() }
    await route.fulfill({ json: { success: true, data } })
  })
  await page.goto('/workspace')
  await expect(page.getByRole('heading', { name: 'Warehouse workspace' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Users', exact: true })).toHaveCount(0)
  await page.goto('/workspace/users')
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await page.getByRole('navigation', { name: 'Modules' }).getByRole('link', { name: 'Dashboard' }).click()
  const scope = page.getByLabel('Warehouse scope')
  await expect(scope.locator('option')).toHaveCount(4)
  await scope.selectOption('all')
  await page.getByRole('link', { name: 'Inventory balances' }).click()
  await expect(scope).toHaveValue('')
  await scope.selectOption('12')
  ids = [11]
  allowed = ['WAREHOUSE_READ', 'REPORT_READ']
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await expect(scope.locator('option')).toHaveCount(2)
  await expect(scope).toHaveValue('')
  await page.setViewportSize({ width: 375, height: 700 })
  const toggle = page.getByRole('button', { name: 'Toggle navigation' })
  await toggle.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('navigation', { name: 'Modules' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
})
test('redesign keeps scoped audit queries and blind counts on narrow screens', async ({ page }) => {
  const actor = { id: 1, username: 'Synthetic reviewer', roles: ['VIEWER'],
    permissions: ['AUDIT_READ', 'STOCKTAKING_READ', 'WAREHOUSE_READ'],
    warehouseScope: { globalAccess: false, warehouseIds: [11] } }
  const audits: URLSearchParams[] = []
  const counts: URLSearchParams[] = []
  await page.setViewportSize({ width: 320, height: 900 })
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url())
    let data: unknown = { content: [], totalElements: 0 }
    if (url.pathname.endsWith('/csrf')) data = { csrfToken: 'a'.repeat(43) }
    else if (url.pathname.endsWith('/refresh')) data = { user: actor, accessToken: 'synthetic-redesign',
      tokenType: 'Bearer', accessTokenExpiresAt: new Date(Date.now() + 600000).toISOString() }
    else if (url.pathname.endsWith('/me')) data = actor
    else if (url.pathname.endsWith('/me/profile')) data = { version: 0, overrides: { displayName: null, language: null, timeZone: null },
      effective: { displayName: actor.username, language: url.searchParams.get('browserLanguage') ?? 'en', timeZone: 'Asia/Ho_Chi_Minh' } }
    else if (url.pathname.endsWith('/warehouses')) data = { content: [{ id: 11, code: 'WH-01',
      name: 'North warehouse', status: 'ACTIVE', version: 0, address: null }], totalElements: 1 }
    else if (url.pathname.endsWith('/operational-audit')) {
      audits.push(url.searchParams)
      data = { events: [{ id: 1042, actorId: 1, createdAt: '2026-12-14T02:12:00Z',
        action: 'STOCKTAKING_REVIEWED', entityType: 'STOCKTAKING_SESSION', entityId: 104, warehouseId: 11 }] }
    } else if (url.pathname.endsWith('/stocktaking-sessions/104')) {
      counts.push(url.searchParams)
      data = { session: { id: 104, warehouseId: 11, status: 'OPEN', version: 0 },
        coordinates: [{ id: 42, locationId: 101, productId: 17, baseUnitId: 1, status: 'OBSERVED',
          observedQuantity: '12.500000', expectedQuantity: '900.000000', reviewedVariance: '888.000000' }] }
    } else if (url.pathname.endsWith('/investigation')) data = { attempts: { events: [] }, corrections: { events: [] } }
    await route.fulfill({ json: { success: true, data } })
  })
  await page.goto('/workspace')
  await expect(page.getByRole('navigation', { name: 'Workspace module index' })).toHaveCount(0)
  const menu = page.getByRole('button', { name: 'Toggle navigation' })
  // Exercise Escape before the browser can run an opening animation frame.
  await menu.focus()
  const now = Date.now()
  await page.clock.install({ time: now })
  await page.clock.pauseAt(now + 60_000)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
  await expect(menu).toBeFocused()
  await page.clock.resume()

  await menu.press('Enter')
  const nav = page.getByRole('navigation', { name: 'Modules' })
  await expect(nav.getByRole('link', { name: 'Users', exact: true })).toHaveCount(0)
  await expect(nav).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()
  await menu.press('Enter')
  await page.getByRole('button', { name: 'Close navigation backdrop' }).click({ position: { x: 315, y: 100 } })
  await expect(menu).toBeFocused()
  await menu.press('Enter')
  await nav.getByRole('link', { name: 'Audit', exact: true }).click()
  await expect(page).toHaveURL(/\/workspace\/audit$/)
  await expect(menu).toBeFocused()
  await page.getByText('More filters', { exact: true }).click()
  await page.getByLabel('Exact action', { exact: true }).fill('STOCKTAKING_REVIEWED')
  await page.getByLabel('From timestamp (inclusive)', { exact: true }).fill('2026-12-14T00:00:00Z')
  await page.getByLabel('To timestamp (exclusive)', { exact: true }).fill('2026-12-15T00:00:00Z')
  await page.getByRole('button', { name: 'Filter audit', exact: true }).click()
  await expect.poll(() => audits.at(-1)?.get('action')).toBe('STOCKTAKING_REVIEWED')
  expect(audits.at(-1)?.get('from')).toBe('2026-12-14T00:00:00Z')
  expect(audits.at(-1)?.get('to')).toBe('2026-12-15T00:00:00Z')
  await page.getByRole('link', { name: 'STOCKTAKING_SESSION 104' }).click()
  await expect(page).toHaveURL(/\/workspace\/stocktaking\?id=104$/)
  await expect(page.getByRole('heading', { name: 'Stocktaking', exact: true })).toBeVisible()
  const scope = page.getByLabel('Warehouse scope')
  await scope.selectOption('11')
  await expect(scope).toHaveValue('11')
  await expect(page.getByRole('heading', { name: 'Count sheet 104', exact: true })).toBeVisible()
  await expect(page.locator('.stocktaking-records .redesign-quantity')).toHaveText('12.500000')
  expect(counts.at(-1)?.get('showExpected')).toBe('false')
  await expect(page.getByText('900.000000', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Review independently' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
