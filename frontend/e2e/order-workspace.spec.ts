import { expect, test, type Page } from '@playwright/test'

async function fixture(page: Page) {
  const user = { id: 42, username: 'operator', roles: [],
    permissions: ['WAREHOUSE_READ','LOCATION_READ','SALES_ORDER_READ','SALES_ORDER_CREATE',
      'PURCHASE_ORDER_READ','PURCHASE_ORDER_CREATE','PURCHASE_PRICE_WRITE',
      'PRODUCT_READ','UNIT_READ','SUPPLIER_READ','CUSTOMER_READ'],
    warehouseScope: { globalAccess: false, warehouseIds: [11,12] } }
  const content = [11,12].map(id => ({ id, code: id === 12 ? 'DEMO-QA' : 'A', name: 'Fixture', status: 'ACTIVE' }))
  const requests: URL[] = []
  const order = { order: { id: 99, warehouseId: 12, status: 'DRAFT' }, lines: [] }
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    requests.push(url)
    const path = url.pathname
    const data = path.endsWith('/csrf') ? { csrfToken: 'a'.repeat(43) } :
      path.endsWith('/me') ? user :
      path.includes('/auth/') ? { user, accessToken: 'fixture', tokenType: 'Bearer',
        accessTokenExpiresAt: new Date(Date.now()+600000).toISOString() } :
      path.endsWith('/purchase-orders/99') || route.request().method() === 'POST' ? order :
      /\/(sales-orders|purchase-orders|locations)$/.test(path) ? { content: [], totalElements: 0 } :
      { content, totalElements: 2 }
    await route.fulfill({ json: { success: true, data } })
  })
  return { user, requests, scope: page.locator('.scope-field select') }
}

test('reload validates saved scope per account and honors Locations links', async ({page}) => {
  const { user, requests, scope } = await fixture(page)
  await page.goto('/workspace/sales-orders')
  await scope.selectOption('12')
  await expect(page.locator('input[name=code]')).toBeVisible()
  await page.reload()
  await expect(scope).toHaveValue('12')
  await page.goto('/workspace/locations?warehouse=11')
  await expect(scope).toHaveValue('11')
  await expect.poll(() => requests.some(url => url.pathname.endsWith('/warehouses/11/locations'))).toBe(true)
  user.id = 43
  await page.goto('/workspace/sales-orders')
  await expect(scope).toBeEnabled()
  await expect(scope).toHaveValue('')
  user.id = 42
  await page.reload()
  await expect(scope).toHaveValue('12')
  user.warehouseScope.warehouseIds = [11]
  requests.length = 0
  await page.reload()
  await expect(scope.locator('option')).toHaveCount(2)
  await expect(scope).toHaveValue('')
  await page.goto('/workspace/locations?warehouse=12')
  await expect(scope).toBeEnabled()
  expect(requests.filter(url => url.searchParams.has('warehouseId') || url.pathname.includes('/warehouses/12'))).toEqual([])
})

test('two purchase lines survive invalid input and save trimmed exact decimals', async ({page}) => {
  const { scope } = await fixture(page)
  await page.goto('/workspace/purchase-orders')
  await scope.selectOption('12')
  await page.getByRole('button',{name:'Create draft',exact:true}).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Supplier',{exact:true}).selectOption('11')
  for (const id of ['11','12']) {
    await dialog.getByRole('button',{name:'Add line',exact:true}).click()
    const line = dialog.locator('.document-line-editor').last()
    await line.getByLabel('Product',{exact:true}).selectOption(id)
    await line.getByLabel('Order unit ID',{exact:true}).selectOption('11')
    await line.getByLabel('Quantity',{exact:true}).fill(id === '11' ? '20 ' : '1e2')
    await line.getByLabel('Purchase unit price (VND)').fill(' 12345678901234.123456 ')
  }
  const save = dialog.getByRole('button',{name:'Save draft'})
  await save.click()
  await expect(dialog.locator('#purchasing-editor-error')).toContainText('Line 2 - Quantity')
  await dialog.getByLabel('Quantity',{exact:true}).last().fill(' 3.5')
  const pending = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/purchase-orders'))
  await save.click()
  const request = await pending
  expect(request.postDataJSON().lines.map((line:{quantity:number}) => line.quantity)).toEqual([20,3.5])
  expect(request.postData()).toContain('12345678901234.123456')
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/id=99/)
})

for (const width of [1440,375]) for (const language of ['en','vi']) {
  test('sales actions at '+width+' in '+language, async ({page}) => {
    await page.setViewportSize({width,height:800})
    await page.addInitScript(locale => localStorage.setItem('stockflow.language',locale),language)
    const {scope,requests} = await fixture(page)
    await page.goto('/workspace/sales-orders')
    await scope.selectOption('12')
    const apply = page.getByRole('button',{name:language==='en'?'Apply filters':'Áp dụng bộ lọc',exact:true})
    const create = page.getByRole('button',{name:language==='en'?'Create draft':'Tạo bản nháp',exact:true})
    const code = page.locator('input[name=code]')
    await code.fill('FILTER')
    const a = (await apply.boundingBox())!
    const b = (await create.boundingBox())!
    expect(a.x+a.width < b.x || a.y+a.height < b.y).toBe(true)
    await apply.click()
    const submitted = () => requests.filter(url => url.pathname.endsWith('/sales-orders')).map(url => url.searchParams.get('code'))
    await expect.poll(submitted).toContain('FILTER')
    await code.fill('UNSUBMITTED')
    await create.click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(submitted()).not.toContain('UNSUBMITTED')
  })
}
