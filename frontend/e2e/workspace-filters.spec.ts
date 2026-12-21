import { expect, test, type Page } from '@playwright/test'

async function preview(page: Page, warehouseRead = true) {
  const user = { id: 7, username: 'operator', roles: ['ADMIN'],
    permissions: ['AUDIT_READ', 'USER_READ', 'ROLE_READ', 'INVENTORY_READ', 'PRODUCT_READ', 'LOCATION_READ',
      'BATCH_READ', 'SALES_ORDER_READ', 'SALES_ORDER_CREATE', 'CUSTOMER_READ',
      'PURCHASE_ORDER_READ', 'PURCHASE_ORDER_CREATE', 'SUPPLIER_READ',
      ...(warehouseRead ? ['WAREHOUSE_READ'] : [])],
    warehouseScope: { globalAccess: false, warehouseIds: [11, 12] } }
  const accounts = ['alice', 'linh', 'minh'].map((username, i) => ({
    username, id: [1, 12345, '9223372036854775807'][i], status: 'ACTIVE', lockedUntil: null,
  }))
  const warehouses = [
    { id: 11, code: 'DEMO-A', name: 'North', status: 'ACTIVE' },
    { id: 12, code: 'DEMO-QA', name: 'Quality assurance', status: 'ACTIVE' },
  ]
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    const resource = url.pathname.split('/').pop()
    const content = resource === 'users' ? accounts : resource === 'warehouses' ? warehouses :
      ['products', 'customers', 'suppliers', 'locations', 'batches'].includes(resource ?? '') ?
        [{ id: 55, code: 'QA', name: 'Sample' }] : []
    const data = resource === 'csrf' ? { csrfToken: 'a'.repeat(43) } :
      resource === 'me' ? user : resource === 'refresh' ? { user, accessToken: 'fixture',
        tokenType: 'Bearer', accessTokenExpiresAt: new Date(Date.now() + 600000).toISOString() } :
      resource === 'operational-audit' ? {events: [
        {id:314,actorId:7,createdAt:'2026-12-19T03:12:45.123456Z',entityType:'STOCKTAKING_SESSION',entityId:812,warehouseId:12,action:'STOCKTAKING_REVIEWED'},
        {id:313,actorId:7,createdAt:'2026-12-19T03:02:00Z',entityType:'PURCHASE_ORDER',entityId:348,warehouseId:12,action:'PURCHASE_ORDER_APPROVED'}
      ]} : resource === '12' ? {...warehouses[1],version:0,address:null} : resource === 'roles' ? [{ id: 1, code: 'ADMIN', name: 'Administrator' }] :
      { content, totalElements: content.length }
    await route.fulfill({ contentType: 'application/json',
      body: JSON.stringify({ success: true, data }).replace('"9223372036854775807"', '9223372036854775807') })
  })
  return user
}

async function checkLayout(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const boxes = await page.locator(':is(form.catalog-filters,form.audit-filters) :is(input,select,button,summary):visible')
    .evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))
  for (const [index, box] of boxes.entries()) {
    expect(box.left).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(page.viewportSize()!.width)
    for (const other of boxes.slice(index + 1)) {
      expect(box.right <= other.left || other.right <= box.left ||
        box.bottom <= other.top || other.bottom <= box.top).toBe(true)
    }
  }
}

for (const width of [1440, 375, 320]) for (const language of ['en', 'vi']) {
  test(`workspace filters ${language} at ${width}px`, async ({ page }) => {
    const user = await preview(page)
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript(locale => localStorage.setItem('stockflow.language', locale), language)
    await page.goto('/workspace/users')
    const scope = page.locator('.scope-field select')
    await scope.selectOption('12')
    await page.reload()
    await expect(scope).toHaveValue('12')
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    const form = page.locator('form.catalog-filters')
    const permissions = page.locator('.account-access summary')
    await expect(page.locator('.account-access details')).not.toHaveAttribute('open', '')
    await permissions.press('Enter')
    const codes = page.locator('.access-modules section code')
    await expect(codes.first()).toBeVisible()
    expect((await codes.allTextContents()).sort()).toEqual([...user.permissions].sort())
    await checkLayout(page)
    await permissions.press('Space')
    await expect(codes.first()).toBeHidden()
    const warehouse = form.locator('select[name=warehouseId]')
    await expect(warehouse.locator('option')).toHaveCount(3)
    await expect(form.locator('[name=roleId]')).toBeVisible()
    await expect(page.locator('tbody tr:last-child td:first-child')).toHaveText('9223372036854775807')
    await checkLayout(page)
    const rows = await page.locator('table tr').evaluateAll(nodes => nodes.map(row =>
      Array.from(row.children, cell => {
        const style = getComputedStyle(cell)
        const { x, width } = cell.getBoundingClientRect()
        return { x, width, align: style.textAlign, padding: style.padding, whiteSpace: style.whiteSpace }
      })))
    expect(rows[0][0].whiteSpace).toBe('nowrap')
    for (const row of rows.slice(1)) {
      expect(row[0]).toEqual(rows[0][0])
      expect(row.map(cell => cell.x)).toEqual(rows[0].map(cell => cell.x))
    }
    if (width === 1440) {
      const tops = await form.locator(':is(input,select,button):visible').evaluateAll(nodes =>
        nodes.map(node => node.getBoundingClientRect().top))
      expect(tops).toHaveLength(5)
      expect(new Set(tops).size).toBe(1)
    }
    const more = form.locator('summary')
    await expect(warehouse).toBeHidden()
    await more.press('Enter')
    await page.keyboard.press('Tab')
    await expect(form.locator('.reference-picker input')).toBeFocused()
    if (language === 'vi') {
      await expect(form.locator('.reference-picker input')).toHaveAccessibleName('Tìm kho theo tên hoặc mã')
      await expect(warehouse).toHaveAccessibleName('Kho được gán')
    }
    await checkLayout(page)
    await warehouse.selectOption('11')
    await more.press('Space')
    await expect(more).toContainText('DEMO-A')
    const filtered = page.waitForRequest(req => req.url().includes('/users?') &&
      new URL(req.url()).searchParams.get('warehouseId') === '11')
    await form.locator('[type=submit]').press('Enter')
    await filtered
    await expect(more).toContainText('DEMO-A')
    await Promise.all([
      page.waitForRequest(req => req.url().includes('/users?') && !req.url().includes('warehouseId=')),
      form.locator('[type=reset]').press('Enter'),
    ])
    await expect(more).not.toContainText('DEMO-A')
    await expect(warehouse).toHaveValue('')
    await expect(scope).toHaveValue('12')
    await page.goto('/workspace/audit')
    await expect(page.locator('.audit-context')).toContainText('DEMO-QA')
    await page.reload()
    await expect(scope).toHaveValue('12')
    const audit = page.locator('.audit-filters')
    const context = page.locator('.audit-context')
    await expect(context).toContainText('DEMO-QA')
    const evidence = page.locator('.audit-events details').first()
    await expect(page.locator('.audit-events time').first()).toContainText('10:12:45')
    await evidence.locator('summary').press('Enter')
    await expect(evidence).toContainText('2026-12-19T03:12:45.123456Z')
    await expect(evidence).toContainText('Asia/Ho_Chi_Minh')
    await checkLayout(page)
    await evidence.locator('summary').press('Space')
    const entity = audit.locator('[name=entityType]')
    const id = audit.locator('[name=entityId]')
    const advancedAudit = audit.locator('.redesign-advanced > summary')
    await expect(audit.locator('[name=warehouseId]')).toBeHidden()
    for (const value of ['', 'WAREHOUSE', 'STOCKTAKING_SESSION']) {
      await entity.selectOption(value)
      await checkLayout(page)
      if (width === 1440) {
        const tops = await audit.locator('.audit-toolbar :is(input,select,button):visible')
          .evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top))
        expect(new Set(tops).size).toBe(1)
      }
    }
    await id.fill('812')
    await advancedAudit.press('Enter')
    const actor = audit.locator('.advanced-filters summary')
    await actor.press('Space')
    await page.keyboard.press('Tab')
    await expect(audit.locator('.advanced-filters input')).toBeFocused()
    await checkLayout(page)
    await actor.press('Enter')
    await audit.locator('[name=warehouseId]').selectOption('11')
    await checkLayout(page)
    await advancedAudit.press('Space')
    const auditQuery = (warehouse: string, entityId: string | null) => page.waitForRequest(req => {
      const url = new URL(req.url())
      return url.pathname.endsWith('/operational-audit') && url.searchParams.get('warehouseId') === warehouse &&
        url.searchParams.get('entityId') === entityId && url.searchParams.get('entityType') === (entityId ? 'STOCKTAKING_SESSION' : null)
    })
    await Promise.all([auditQuery('11','812'), audit.locator('[type=submit]').press('Enter')])
    await expect(context).toContainText('DEMO-A')
    await expect(scope).toHaveValue('12')
    await Promise.all([auditQuery('12',null), audit.locator('[type=reset]').press('Enter')])
    await expect(context).toContainText('DEMO-QA')
    await expect(id).toHaveValue('')
    await expect(entity).toHaveValue('')
    for (const route of ['sales-orders', 'purchase-orders', 'inventory-balances']) {
      await page.goto('/workspace/' + route)
      await expect(form.locator('.reference-picker small').first()).toBeVisible()
      if (width === 1440) {
        const fields = await form.locator(':is(input,select):visible').evaluateAll(nodes =>
          nodes.filter(node => node.getAttribute('name') !== 'sort').map(node => node.getBoundingClientRect().top))
        expect(new Set(fields).size).toBe(1)
      }
      await checkLayout(page)
      const summary = form.locator('summary')
      await summary.press('Enter')
      const advanced = form.locator('details[open]')
      await expect(advanced).toBeVisible()
      await page.keyboard.press('Tab')
      await expect(advanced.locator('input').first()).toBeFocused()
      const value = route === 'inventory-balances' ? 'SKU-1' : '2026-01-01T00:00:00Z'
      await page.keyboard.type(value)
      await expect(advanced.locator('input').first()).toHaveValue(value)
      await page.keyboard.press('Shift+Tab')
      await expect(summary).toBeFocused()
      await checkLayout(page)
      await summary.press('Space')
      await expect(advanced).toHaveCount(0)
    }
    const balances = (sku: string | null) => page.waitForRequest(req => {
      const url = new URL(req.url())
      return url.pathname.endsWith('/inventory/balances') && url.searchParams.get('sku') === sku &&
        url.searchParams.get('warehouseId') === '12'
    })
    await Promise.all([balances('SKU-1'), form.locator('[type=submit]').press('Enter')])
    await Promise.all([balances(null), form.locator('[type=reset]').press('Enter')])
    await expect(form.locator('[name=sku]')).toHaveValue('')
  })
}

test('account filters respect warehouse read permission', async ({ page }) => {
  await preview(page, false)
  await page.goto('/workspace/users')
  await expect(page.locator('tbody tr')).toHaveCount(3)
  await expect(page.locator('[name=warehouseId]')).toHaveCount(0)
  await expect(page.locator('.scope-field select')).toBeDisabled()
})

test('long evidence stays in the audit region at 320px', async ({ page }) => {
  await preview(page)
  await page.setViewportSize({ width: 320, height: 800 })
  const action = 'STOCKTAKING_' + 'A'.repeat(150)
  await page.route('**/operational-audit?*', route => route.fulfill({ json: {
    success: true, data: { events: [{ id: 90, actorId: 7, action, entityType: 'WAREHOUSE',
      entityId: 11, createdAt: '2026-12-19T10:12:45.123456+07:00' }] },
  } }))
  await page.goto('/workspace/audit')
  const evidence = page.locator('.audit-events details')
  await evidence.locator('summary').press('Enter')
  await expect(evidence).toContainText(action)
  await expect(evidence).toContainText('2026-12-19T10:12:45.123456+07:00')
  await checkLayout(page)
})
