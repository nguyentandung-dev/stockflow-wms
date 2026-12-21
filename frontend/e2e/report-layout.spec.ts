import { expect, test, type Page } from '@playwright/test'

const quantities = '/reports/inventory/quantities'

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>(release => { resolve = release })
  return { promise, resolve }
}

async function fixture(page: Page) {
  const user = { id: 7, username: 'reader', roles: ['VIEWER'],
    permissions: ['REPORT_READ','WAREHOUSE_READ','PRODUCT_READ','INVENTORY_READ','INVENTORY_COST_READ',
      'PURCHASE_ORDER_READ','SALES_ORDER_READ','BATCH_READ','STOCKTAKING_READ'],
    warehouseScope: { globalAccess: false, warehouseIds: [12] } }
  const queries: URLSearchParams[] = []
  await page.route('**/api/**', async route => {
    const { pathname, searchParams } = new URL(route.request().url())
    let data: unknown = {}
    if (pathname.endsWith('/csrf')) data = { csrfToken: 'a'.repeat(43) }
    else if (pathname.endsWith('/refresh')) data = { user, accessToken: 'fixture',
      tokenType: 'Bearer', accessTokenExpiresAt: new Date(Date.now()+600000).toISOString() }
    else if (pathname.endsWith('/me')) data = user
    else if (pathname.endsWith('/warehouses')) data = { totalElements: 1,
      content: [{ id: 12, code: 'DEMO-QA', name: 'Quality assurance', status: 'ACTIVE' }] }
    else if (pathname.endsWith('/products')) data = { totalElements: 1,
      content: [{ id: 22, sku: 'SKU-22', name: 'Fixture product' }] }
    else if (pathname.endsWith(quantities)) {
      queries.push(searchParams)
      const next = searchParams.has('cursor')
      data = { generatedAt: '2026-12-14T02:12:00.123456Z', nextCursor: next ? null : 'second',
        rows: [{ sku: next ? 'SECOND' : 'FIRST', physical: '12345678901234.123456',
          reserved: '12345678901234.123456', available: '0', baseUnitId: 15, warehouseId: 12 },
          { physical: '12000', reserved: '0.000000', available: '12000.000000' },
          { physical: '0.000001', reserved: '1234.500001', available: '-1234.500000' },
          { physical: '9007199254740993.010020', reserved: '0.010020', available: '9007199254740993.000000' }] }
    }
    await route.fulfill({ json: { success: true, data } })
  })
  return queries
}

for (const width of [1440, 375, 320]) for (const language of ['en','vi']) {
  test(`report controls and paging in ${language} at ${width}px`, async ({ page }) => {
    const queries = await fixture(page)
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript(locale => localStorage.setItem('stockflow.language', locale), language)
    await page.goto('/workspace/reports')
    const scope = page.locator('.scope-field select')
    await scope.selectOption('12')
    await expect(page.locator('.report-results')).toContainText('FIRST')
    await page.reload()
    await expect(scope).toHaveValue('12')
    const form = page.locator('.report-filters')
    const table = page.locator('.report-results')
    await expect(table).toContainText('FIRST')
    await expect(table.locator('th.numeric-cell')).toHaveText(language === 'vi'
      ? ['Tồn thực tế', 'Giữ chỗ', 'Khả dụng'] : ['Physical', 'Reserved', 'Available'])
    // Read the displayed text separately from the screen-reader-only exact source.
    const cells = table.locator('td.numeric-cell')
    const displayed = await cells.evaluateAll(nodes => nodes.map(cell => cell.querySelector('.exact-value')?.firstChild?.textContent))
    expect(displayed).toEqual(language === 'vi' ? [
      '12.345.678.901.234,123456', '12.345.678.901.234,123456', '0',
      '12.000', '0', '12.000',
      '0,000001', '1.234,500001', '-1.234,5',
      '9.007.199.254.740.993,01002', '0,01002', '9.007.199.254.740.993',
    ] : [
      '12,345,678,901,234.123456', '12,345,678,901,234.123456', '0',
      '12,000', '0', '12,000',
      '0.000001', '1,234.500001', '-1,234.5',
      '9,007,199,254,740,993.01002', '0.01002', '9,007,199,254,740,993',
    ])
    expect(await cells.evaluateAll(nodes => nodes.every(cell =>
      getComputedStyle(cell).textAlign === 'right' && getComputedStyle(cell).fontVariantNumeric.includes('tabular-nums')
    ))).toBe(true)
    await expect(form.locator('[name=productId] option[value="22"]')).toHaveCount(1)
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    const boxes = await form.locator(':is(input,select,summary,button,a):visible')
      .evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()))
    for (const [i, box] of boxes.entries()) {
      expect(box.left >= 0 && box.right <= width).toBe(true)
      for (const other of boxes.slice(i+1)) {
        expect(box.right <= other.left || other.right <= box.left ||
          box.bottom <= other.top || other.bottom <= box.top).toBe(true)
      }
    }
    if (width === 1440) {
      expect(new Set(boxes.slice(0,3).map(box => box.top)).size).toBe(1)
      expect(new Set(boxes.slice(-3).map(box => box.bottom)).size).toBe(1)
    } else {
      expect(await table.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
      const lines = await page.locator('.report-tabs a').evaluateAll(links => links.map(a => a.getBoundingClientRect().top))
      expect(new Set(lines).size).toBeGreaterThan(1)
    }
    await form.locator('[name=productId]').selectOption('22')
    await form.locator('[name=limit]').selectOption('50')
    await form.locator('[type=submit]').click()
    await expect.poll(() => queries.at(-1)?.get('productId')).toBe('22')
    const paging = page.locator('.pagination button')
    await paging.last().click()
    await expect(table).toContainText('SECOND')
    expect(Object.fromEntries(queries.at(-1)!)).toMatchObject({
      warehouseId: '12', productId: '22', limit: '50', cursor: 'second', groupBy: 'PRODUCT',
    })
    await paging.nth(1).click()
    await expect(table).toContainText('FIRST')
    await form.locator('.report-actions a').click()
    await expect.poll(() => queries.at(-1)?.get('limit')).toBe('20')
    expect(queries.at(-1)?.has('productId')).toBe(false)
    await expect(scope).toHaveValue('12')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('workspace loading follows refresh, route reads, failures and reduced motion', async ({ page }) => {
  await fixture(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const bar = page.getByRole('progressbar')
  await page.goto('/workspace')
  await page.locator('.scope-field select').selectOption('12')
  await expect(bar).toHaveCount(0)
  const refresh = gate()
  await page.route('**/auth/browser/refresh', async route => {
    await refresh.promise
    await route.fallback()
  }, { times: 1 })
  await page.reload()
  await expect(bar).toBeVisible()
  expect(await bar.evaluate(node => [getComputedStyle(node).position, getComputedStyle(node).pointerEvents,
    getComputedStyle(node,'::after').animationName])).toEqual(['fixed','none','none'])
  await expect(bar).not.toHaveAttribute('aria-valuenow', /.+/)
  refresh.resolve()
  await expect(page.locator('.scope-field select')).toHaveValue('12')
  await expect(bar).toHaveCount(0)
  const slow = gate()
  await page.route('**/inventory/quantities?*', async route => {
    await slow.promise
    await route.fulfill({ status: 503, json: { success: false } })
  }, { times: 1 })
  const moduleLoad = gate()
  await page.route(/\/ReportsPage[^/]*\.js(?:\?.*)?$/, async route => {
    await moduleLoad.promise
    await route.continue()
  })
  await page.locator('nav a[href="/workspace/reports"]').click()
  await expect(bar).toBeVisible()
  moduleLoad.resolve()
  await expect(page.locator('.report-filters')).toBeVisible()
  await expect(bar).toBeVisible()
  const top = await page.locator('.workspace-top').boundingBox()
  slow.resolve()
  await expect(page.getByRole('button', { name: 'Retry report' })).toBeVisible()
  await expect(bar).toHaveCount(0)
  expect(await page.locator('.workspace-top').boundingBox()).toEqual(top)
  await page.getByRole('button', { name: 'Retry report' }).click()
  await expect(page.locator('.report-results')).toBeVisible()
  const next = gate()
  await page.route('**/inventory/quantities?*', async route => {
    await next.promise
    await route.fallback()
  }, { times: 1 })
  const pending = page.waitForRequest(request => request.url().includes('cursor=second'))
  await page.locator('.pagination button').last().click()
  await pending
  await expect(bar).toHaveCount(0)
  next.resolve()
  await expect(page.locator('.report-results')).toContainText('SECOND')
})
