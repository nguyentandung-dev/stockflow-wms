import { expect, test } from '@playwright/test'
import { vi } from '../src/shared/i18n/vi.js'

test('enroll with a manual key and require two-factor proof on the next sign-in', async ({ page }) => {
  const user = { id: 1, username: 'SyntheticViewer', roles: ['VIEWER'], permissions: [],
    warehouseScope: { globalAccess: false, warehouseIds: [] } }
  const codes = Array.from({ length: 10 }, (_, index) => index.toString(16).padStart(32, 'a'))
  const session = () => ({ user, accessToken: 'synthetic-session-token', tokenType: 'Bearer',
    accessTokenExpiresAt: new Date(Date.now() + 900000).toISOString() })
  let signedIn = true
  let enrolled = false
  let proofs = 0
  await page.addInitScript(() => localStorage.setItem('stockflow.language', 'vi'))
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    let status = 200
    let data: unknown = null
    if (path.endsWith('/csrf')) data = { csrfToken: 'a'.repeat(43) }
    else if (path.endsWith('/refresh')) { status = signedIn ? 200 : 401; data = signedIn ? session() : null }
    else if (path.endsWith('/me')) data = user
    else if (path.endsWith('/me/profile')) data = { version: 0, overrides: { displayName: null, language: null, timeZone: null },
      effective: { displayName: user.username, language: 'vi', timeZone: 'Asia/Ho_Chi_Minh' } }
    else if (path.endsWith('/me/email')) data = { captureEnabled: false, verifiedAddress: null, pendingAddress: null }
    else if (path.endsWith('/mfa/status')) data = { available: true, enrolled }
    else if (path.endsWith('/mfa/enroll')) data = { manualKey: 'A'.repeat(32), expiresAt: new Date(Date.now() + 300000).toISOString() }
    else if (path.endsWith('/mfa/confirm')) { enrolled = true; signedIn = false; data = { codes } }
    else if (path.endsWith('/login')) data = enrolled ? { challenge: 'b'.repeat(43) } : session()
    else if (path.endsWith('/mfa/verify')) { proofs++; signedIn = true; data = session() }
    await route.fulfill({ status, json: { success: status === 200, data } })
  })
  await page.goto('/account')
  await page.getByRole('button', { name: vi['Security and sessions'], exact: true }).press('Enter')
  await page.getByRole('button', { name: vi['Manage two-factor authentication'] }).press('Enter')
  const mfa = page.getByRole('region', { name: vi['Two-factor authentication'] })
  await mfa.getByLabel(vi['Current password'], { exact: true }).fill('synthetic-password')
  await mfa.getByRole('button', { name: vi['Start two-factor setup'] }).press('Enter')
  await expect(mfa.getByRole('img', { name: vi['Authenticator setup QR code'] })).toBeVisible()
  await expect(mfa.locator('code')).toHaveCount(1)
  await mfa.getByLabel(vi['Authenticator code'], { exact: true }).fill('123456')
  await mfa.getByRole('button', { name: vi['Enable two-factor authentication'], exact: true }).press('Enter')
  await expect(page).toHaveURL(/\/login$/)
  const recovery = page.getByRole('region', { name: vi['Recovery codes'] })
  await expect(recovery.locator('code')).toHaveCount(10)
  await recovery.getByRole('button', { name: vi['I saved my recovery codes'] }).press('Enter')
  await expect(recovery).toHaveCount(0)
  await page.getByLabel(vi['Username'], { exact: true }).fill(user.username)
  await page.getByLabel(vi['Password'], { exact: true }).fill('synthetic-password')
  await page.getByRole('button', { name: vi['Sign in'], exact: true }).press('Enter')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByLabel(vi['Authenticator or recovery code'])).toBeVisible()
  expect(proofs).toBe(0)
  await page.getByLabel(vi['Authenticator or recovery code']).fill('123456')
  await page.getByRole('button', { name: vi['Verify and sign in'] }).press('Enter')
  await expect(page).toHaveURL(/\/workspace/)
  expect(proofs).toBe(1)
})
