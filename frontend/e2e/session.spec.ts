import { expect, test } from '@playwright/test'

const auth = '/api/v1/auth/browser'
const csrf = 'a'.repeat(43)
const user = { id: 42, username: 'operator', roles: ['VIEWER'], permissions: ['WAREHOUSE_READ'],
  warehouseScope: { globalAccess: false, warehouseIds: [11] } }
const session = { user, accessToken: 'test-memory-token', tokenType: 'Bearer',
  accessTokenExpiresAt: new Date(Date.now() + 600000).toISOString() }

test('guard, cookie rotation coordination and cross-tab logout in a real browser', async ({ page, context }) => {
  let sessionActive = false
  let refreshing = 0
  let maxRefreshing = 0
  let refreshes = 0
  await context.route('**/api/v1/warehouses?*', route => route.fulfill({
    json: { success: true, data: { totalElements: 1,
      content: [{ id: 11, name: 'North', code: 'N', status: 'ACTIVE' }] } },
  }))
  await context.route('**/api/v1/me/profile?*', route => route.fulfill({
    json: { success: true, data: {
      version: 0,
      overrides: { displayName: null, language: null, timeZone: null },
      effective: { displayName: user.username, language: 'en', timeZone: 'Asia/Ho_Chi_Minh' },
    } },
  }))
  await context.route('**/api/v1/auth/**', async route => {
    const path = new URL(route.request().url()).pathname
    let status = 200
    let data: unknown = null
    if (path === auth + '/csrf') data = { csrfToken: csrf }
    if (path === auth + '/login') {
      sessionActive = true
      data = session
    }
    if (path === auth + '/refresh') {
      if (!sessionActive) status = 401
      else {
        refreshing++
        maxRefreshing = Math.max(maxRefreshing, refreshing)
        await new Promise(resolve => setTimeout(resolve, 100))
        refreshing--
        refreshes++
        data = session
      }
    }
    if (path === auth + '/logout') sessionActive = false
    if (path === '/api/v1/auth/me') data = user
    await route.fulfill({ status, json: { success: status === 200, data } })
  })

  await page.goto('/account/change-password')
  const origin = new URL(page.url()).origin
  await expect(page).toHaveURL(origin + '/login')
  await page.getByLabel('Username').fill('operator')
  await page.getByLabel('Password', { exact: true }).fill('mock-browser-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Warehouse workspace' })).toBeVisible()

  const other = await context.newPage()
  await Promise.all([page.reload(), other.goto('/workspace')])
  await expect(page.getByRole('heading', { name: 'Warehouse workspace' })).toBeVisible()
  await expect(other.getByRole('heading', { name: 'Warehouse workspace' })).toBeVisible()
  expect(refreshes).toBe(2)
  expect(maxRefreshing).toBe(1)
  expect(await page.evaluate(async () => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
    databases: (await indexedDB.databases()).length,
  }))).toEqual({ local: ['stockflow.session-boundary'], session: [], databases: 0 })

  await page.locator('.workspace-top .disclosure > summary').click()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(other).toHaveURL(origin + '/login')
  await other.reload()
  await expect(other.getByRole('heading', { name: 'Sign in to StockFlow' })).toBeVisible()
})

test('live login, refresh on reload and revoke current session', async ({ page, context }) => {
  const username = process.env.STOCKFLOW_TEST_USERNAME
  const password = process.env.STOCKFLOW_TEST_PASSWORD
  test.skip(!username || !password, 'Live test account has not been configured.')
  if (!username || !password) return
  await page.goto('/login')
  const origin = new URL(page.url()).origin
  try {
    await page.getByRole('heading', { name: 'Sign in to StockFlow' }).waitFor()
    await page.evaluate(({ user, secret }) => {
      const usernameInput = document.querySelector<HTMLInputElement>('input[name="username"]')
      const passwordInput = document.querySelector<HTMLInputElement>('input[name="password"]')
      if (!usernameInput || !passwordInput) throw new Error('Sign-in fields missing')
      usernameInput.value = user
      passwordInput.value = secret
    }, { user: username, secret: password })
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Warehouse workspace' })).toBeVisible()
    const cookie = (await context.cookies(origin + auth + '/refresh')).find(c => c.name === '__Secure-StockFlowRefresh')
    expect(Boolean(cookie?.httpOnly && cookie.secure && cookie.sameSite === 'Strict' && cookie.path === auth)).toBe(true)
    const other = await context.newPage()
    await Promise.all([page.reload(), other.goto('/workspace')])
    await expect(page.getByRole('heading', { name: 'Warehouse workspace' })).toBeVisible()
    await expect(other.getByRole('heading', { name: 'Warehouse workspace' })).toBeVisible()
    const rotated = (await context.cookies(origin + auth + '/refresh')).find(c => c.name === '__Secure-StockFlowRefresh')
    expect(Boolean(rotated?.value && rotated.value !== cookie?.value)).toBe(true)
    await page.locator('.workspace-top .disclosure > summary').click()
    await Promise.all([
      page.waitForResponse(response => response.url() === origin + auth + '/logout' && response.ok()),
      page.getByRole('button', { name: 'Sign out', exact: true }).click(),
    ])
    await expect(other).toHaveURL(origin + '/login')
    expect((await context.cookies(origin + auth + '/refresh')).some(c => c.name === '__Secure-StockFlowRefresh')).toBe(false)
    await page.goto('/account')
    await expect(page).toHaveURL(origin + '/login')
  } finally {
    if ((await context.cookies(origin + auth + '/refresh')).some(c => c.name === '__Secure-StockFlowRefresh')) {
      // Best-effort cleanup revokes only this fresh browser context's verification family.
      const revoked = await page.evaluate(async (path) => navigator.locks.request('stockflow.cookie-session', async () => {
        const options = { credentials: 'same-origin', cache: 'no-store' } as const
        const csrfReply = await fetch(path + '/csrf', options)
        if (!csrfReply.ok) return false
        const { data } = await csrfReply.json() as { data: { csrfToken: string } }
        const result = await fetch(path + '/logout', { ...options, method: 'POST',
          headers: { 'X-StockFlow-CSRF': data.csrfToken } })
        return result.ok
      }), auth)
      expect(revoked, 'Verification session cleanup').toBe(true)
    }
  }
})