import { describe, expect, it, vi } from 'vitest'
import { Session } from './session'
import { ApiError } from '../../shared/api/client'
import { decimal, int64 } from '../../shared/api/numbers'

const user = { id: 42, username: 'operator', roles: ['VIEWER'], permissions: ['WAREHOUSE_READ'],
  warehouseScope: { globalAccess: false, warehouseIds: [11] } }
const envelope = (data: unknown, status = 200) => Response.json({ success: status === 200, data }, { status })

function fixture() {
  let boundary: string | null = null
  let pending = false
  let queue = Promise.resolve()
  const listeners: Array<() => void> = []
  const coordination = {
    read: () => boundary,
    rotationPending: () => pending,
    setRotationPending: (value: boolean) => { pending = value },
    write: (value: string) => {
      boundary = value
      queueMicrotask(() => listeners.forEach(listener => listener()))
    },
    exclusive: <T>(operation: () => Promise<T>) => {
      const result = queue.then(operation)
      queue = result.then(() => undefined, () => undefined)
      return result
    },
    listen: (handler: () => void) => {
      listeners.push(handler)
      return () => undefined
    },
  }
  let cookie = false
  let rotations = 0
  let running = 0
  let maxRunning = 0
  let nextRefreshFailure = false
  let permissions = user.permissions
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    const path = String(input).split('/').at(-1)
    if (path === 'csrf') return envelope({ csrfToken: 'a'.repeat(43) })
    if (path === 'change-password' && JSON.parse(String(init?.body)).currentPassword === 'wrong-current') return envelope(null, 401)
    if (path === 'logout' || path === 'logout-all' || path === 'change-password') {
      cookie = false
      return envelope(null)
    }
    if (path === 'login' || path === 'refresh') {
      if (path === 'login' && !init?.body?.toString().includes('valid-password')) return envelope(null, 401)
      if (path === 'refresh') {
        if (nextRefreshFailure) throw new TypeError('Lost response')
        if (!cookie) return envelope(null, 401)
        running++
        maxRunning = Math.max(running, maxRunning)
        await new Promise(resolve => setTimeout(resolve, 2))
        running--
        rotations++
      }
      cookie = true
      return envelope({ user: { ...user, permissions }, accessToken: `access-${rotations}`, tokenType: 'Bearer',
        accessTokenExpiresAt: new Date(Date.now() + 60000).toISOString() })
    }
    if (path === 'me') return envelope({ ...user, permissions })
    if (path === 'exact') return new Response('{"success":true,"data":{"id":9223372036854775807,"qty":0.0000010}}')
    const token = new Headers(init?.headers).get('Authorization')
    return path === 'forbidden' ? envelope(null, 403) : token === 'Bearer access-0' ? envelope(null, 401) : envelope(true)
  })
  return { tab: () => new Session(coordination, transport), transport,
    rotations: () => rotations, maxRunning: () => maxRunning, marker: () => boundary,
    revoke: () => { cookie = false }, abandoned: () => { pending = true }, failRefresh: () => { nextRefreshFailure = true }, permissions: (grants: string[]) => { permissions = grants } }
}

describe('session transport', () => {
  it('keeps tabs signed in after rejected password change and ends them only after success', async () => {
    const f = fixture()
    const first = f.tab()
    await first.login('operator', 'valid-password')
    const second = f.tab()
    second.start()
    await vi.waitFor(() => expect(second.getSnapshot().status).toBe('authenticated'))
    const before = f.marker()
    await expect(first.changePassword('wrong-current', 'synthetic-new-password')).rejects.toMatchObject({ status: 401 })
    expect(f.marker()).toBe(before)
    expect(first.getSnapshot().status).toBe('authenticated')
    expect(second.getSnapshot().status).toBe('authenticated')
    await first.changePassword('valid-password', 'synthetic-new-password')
    expect(first.getSnapshot().status).toBe('signed-out')
    await vi.waitFor(() => expect(second.getSnapshot().status).toBe('expired'))
    const fresh = f.tab()
    fresh.start()
    await vi.waitFor(() => expect(fresh.getSnapshot().status).toBe('signed-out'))
    expect(f.transport.mock.calls.filter(([path]) => String(path).endsWith('/change-password'))).toHaveLength(2)
  })
  it('handles failed login and anonymous restoration, then restores a signed-in session', async () => {
    const f = fixture()
    const tab = f.tab()
    tab.start()
    await vi.waitFor(() => expect(tab.getSnapshot().status).toBe('signed-out'))
    await expect(tab.login('operator', 'incorrect')).rejects.toMatchObject({ status: 401 })
    await tab.login('operator', 'valid-password')
    const restored = f.tab()
    restored.start()
    await vi.waitFor(() => expect(restored.getSnapshot().status).toBe('authenticated'))
    expect(f.marker()).toMatch(/^changed:/)
    expect(f.marker()).not.toContain('access-')
    await tab.logout()
  })

  it('coalesces concurrent safe reads and never retries a write', async () => {
    const f = fixture()
    const tab = f.tab()
    await tab.login('operator', 'valid-password')
    await expect(tab.api({ path: '/work', method: 'POST', decode: Boolean })).rejects.toMatchObject({ status: 401 })
    expect(f.rotations()).toBe(0)
    await expect(Promise.all([
      tab.api({ path: '/work', decode: Boolean }), tab.api({ path: '/work', decode: Boolean }),
    ])).resolves.toEqual([true, true])
    expect(f.rotations()).toBe(1)
    await tab.logout()
  })

  it('serializes restorations across tabs and clears protected state on logout-all', async () => {
    const f = fixture()
    const tab = f.tab()
    await tab.login('operator', 'valid-password')
    const first = f.tab()
    const second = f.tab()
    const purge = vi.fn()
    first.onSensitiveChange(purge)
    first.start()
    second.start()
    await vi.waitFor(() => expect(second.getSnapshot().status).toBe('authenticated'))
    expect(first.getSnapshot().status).toBe('authenticated')
    expect(f.rotations()).toBe(2)
    expect(f.maxRunning()).toBe(1)
    await tab.logout(true)
    expect(purge).toHaveBeenCalled()
    expect(first.getSnapshot().status).not.toBe('authenticated')
    expect(second.getSnapshot().status).not.toBe('authenticated')
  })

  it('refreshes permissions after a 403 and invalidates sensitive cache', async () => {
    const f = fixture()
    const tab = f.tab()
    await tab.login('operator', 'valid-password')
    const purge = vi.fn()
    tab.onSensitiveChange(purge)
    f.permissions([])
    await expect(tab.api({ path: '/forbidden', decode: Boolean })).rejects.toBeInstanceOf(ApiError)
    await vi.waitFor(() => expect(purge).toHaveBeenCalledOnce())
    expect(tab.getSnapshot()).toMatchObject({ user: { permissions: [] } })
    await tab.logout()
  })

  it('purges protected state when renewal reports a revoked or expired session', async () => {
    const f = fixture()
    const tab = f.tab()
    await tab.login('operator', 'valid-password')
    const purge = vi.fn()
    tab.onSensitiveChange(purge)
    f.revoke()
    await expect(tab.api({ path: '/work', decode: Boolean })).rejects.toMatchObject({ status: 401 })
    expect(tab.getSnapshot().status).toBe('expired')
    expect(purge).toHaveBeenCalledOnce()
  })

  it('blocks later tabs from refreshing after ambiguous rotation', async () => {
    const f = fixture()
    const tab = f.tab()
    await tab.login('operator', 'valid-password')
    f.failRefresh()
    await expect(tab.api({ path: '/work', decode: Boolean })).rejects.toMatchObject({ status: 401 })
    expect(f.marker()).toMatch(/^blocked:/)
    const another = f.tab()
    const requests = f.transport.mock.calls.length
    another.start()
    expect(another.getSnapshot().status).toBe('logout-unconfirmed')
    expect(f.transport.mock.calls).toHaveLength(requests)
  })

  it('fails closed when a tab abandoned an in-flight rotation', async () => {
    const f = fixture()
    const tab = f.tab()
    await tab.login('operator', 'valid-password')
    f.abandoned()
    const another = f.tab()
    another.start()
    await vi.waitFor(() => expect(another.getSnapshot().status).toBe('logout-unconfirmed'))
    expect(f.rotations()).toBe(0)
    await another.logout()
  })

  it('preserves exact numeric tokens and the original idempotency header', async () => {
    const f = fixture()
    const tab = f.tab()
    const key = '4d4b852c-c6f4-4289-aae8-e076ed4f295b'
    const reply = await tab.api({ path: '/exact', method: 'POST', body: { version: int64('9223372036854775807'),
      quantity: decimal('0.0000010') }, idempotencyKey: key, decode: value => value })
    const init = f.transport.mock.calls.at(-1)?.[1]
    expect(init?.body).toBe('{"version":9223372036854775807,"quantity":0.0000010}')
    expect(new Headers(init?.headers).get('Idempotency-Key')).toBe(key)
    expect(reply).toEqual({ id: int64('9223372036854775807'), qty: decimal('0.0000010') })
    expect(() => int64('9223372036854775808')).toThrow(RangeError)
  })
})
