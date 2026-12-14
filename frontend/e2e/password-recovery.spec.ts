import { expect, test } from '@playwright/test'
import { vi } from '../src/shared/i18n/vi.js'

test('recovery returns to username sign-in without creating a session', async ({ page }) => {
  let requests = 0
  let resets = 0
  await page.addInitScript(() => localStorage.setItem('stockflow.language', 'vi'))
  await page.route('**/api/v1/auth/browser/**', async route => {
    const endpoint = new URL(route.request().url()).pathname.split('/').at(-1)
    let status = 200
    let data: unknown = null
    if (endpoint === 'csrf') data = { csrfToken: 'a'.repeat(43) }
    if (endpoint === 'refresh') status = 401
    if (endpoint === 'request') requests++
    if (endpoint === 'check') data = { grant: 'b'.repeat(43) }
    if (endpoint === 'reset') resets++
    await route.fulfill({ status, json: { success: status === 200, data } })
  })
  await page.goto('/login')
  await page.getByRole('link', { name: vi['Forgot password?'] }).press('Enter')
  await page.getByLabel(vi['Verified email address']).fill('viewer@example.invalid')
  await page.getByRole('button', { name: vi['Request recovery code'] }).press('Enter')
  await page.getByRole('button', { name: vi['Resend recovery code'] }).press('Enter')
  await page.getByLabel(vi['Recovery code'], { exact: true }).fill('12345678')
  await page.getByRole('button', { name: vi['Verify recovery code'] }).press('Enter')
  await page.getByLabel(vi['New password'], { exact: true }).fill('synthetic-new-password')
  await page.getByLabel(vi['Confirm new password'], { exact: true }).fill('synthetic-new-password')
  await page.getByRole('button', { name: vi['Reset password'], exact: true }).press('Enter')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByLabel(vi['Username'], { exact: true })).toBeVisible()
  expect(requests).toBe(2)
  expect(resets).toBe(1)
})
