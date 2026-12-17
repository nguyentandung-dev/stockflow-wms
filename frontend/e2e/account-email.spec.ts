import { expect, test } from '@playwright/test'
import { vi } from '../src/shared/i18n/vi.js'

test('account email request and verification in Vietnamese', async ({ page }) => {
  const user = { id: 1, username: 'SyntheticViewer', roles: ['VIEWER'], permissions: [],
    warehouseScope: { globalAccess: false, warehouseIds: [] } }
  const address = 'Synthetic+tag@example.invalid'
  const code = 'a'.repeat(43)
  let pendingAddress: string | null = null
  let verifiedAddress: string | null = null
  await page.addInitScript(() => localStorage.setItem('stockflow.language', 'vi'))
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    let data: unknown = null
    if (path.endsWith('/csrf')) data = { csrfToken: 'a'.repeat(43) }
    if (path.endsWith('/refresh')) data = { user, accessToken: 'synthetic-token', tokenType: 'Bearer',
      accessTokenExpiresAt: new Date(Date.now() + 600000).toISOString() }
    if (path.endsWith('/me')) data = user
    if (path.endsWith('/me/profile')) data = { version: 0, overrides: { displayName: null, language: 'vi', timeZone: null },
      effective: { displayName: user.username, language: 'vi', timeZone: 'Asia/Ho_Chi_Minh' } }
    if (path.includes('/me/email')) {
      if (path.endsWith('/request')) {
        expect(route.request().postDataJSON()).toEqual({ address, language: 'vi' })
        pendingAddress = address
      }
      if (path.endsWith('/verify')) {
        expect(route.request().postDataJSON()).toEqual({ code })
        verifiedAddress = pendingAddress
        pendingAddress = null
      }
      data = { captureEnabled: true, pendingAddress, verifiedAddress }
    }
    await route.fulfill({ json: { success: true, data } })
  })
  await page.goto('/account')
  await page.getByRole('tab', { name: vi['Security'], exact: true }).click()
  await page.getByLabel(vi['New email address']).fill(address)
  await page.getByRole('button', { name: vi['Request verification code'] }).press('Enter')
  await expect(page.getByText(address, { exact: true })).toBeVisible()
  await page.getByLabel(vi['Email verification code']).fill(code)
  await page.getByRole('button', { name: vi['Verify email'], exact: true }).press('Enter')
  await expect(page.getByText(vi['Email verified.'], { exact: true })).toBeVisible()
  await expect(page.getByLabel(vi['Email verification code'])).toHaveCount(0)
})
