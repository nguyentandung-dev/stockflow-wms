import { ApiError, createApiClient } from '../../shared/api/client'
import { decodeCsrf, decodeSession, decodeUser, decodeVoid, type CurrentUser } from './contracts'

const prefix = '/auth/browser'
const boundaryKey = 'stockflow.session-boundary'
const pending = 'blocked:'
const rotationKey = 'stockflow.cookie-request-pending'

type State =
  | { status: 'signed-out'; recoveryCodes?: string[]; mfaChanged?: 'enabled' | 'disabled' }
  | { status: 'checking' | 'expired' | 'unsupported' | 'logout-unconfirmed' }
  | { status: 'authenticated'; user: CurrentUser }

type Coordinator = {
  read: () => string | null
  rotationPending: () => boolean
  setRotationPending: (value: boolean) => void
  write: (value: string) => void
  exclusive: <T>(operation: () => Promise<T>) => Promise<T>
  listen: (handler: () => void) => () => void
}

export function browserCoordinator(): Coordinator | null {
  if (!window.isSecureContext || !navigator.locks) return null
  try {
    localStorage.getItem(boundaryKey)
  } catch {
    return null
  }
  return {
    read: () => localStorage.getItem(boundaryKey),
    rotationPending: () => localStorage.getItem(rotationKey) === 'pending',
    setRotationPending: (value) => {
      if (value) localStorage.setItem(rotationKey, 'pending')
      else localStorage.removeItem(rotationKey)
    },
    write: (value) => localStorage.setItem(boundaryKey, value),
    exclusive: (operation) => navigator.locks.request('stockflow.cookie-session', operation),
    listen: (handler) => {
      const receive = (event: StorageEvent) => {
        if (event.key === boundaryKey || event.key === null) handler()
      }
      window.addEventListener('storage', receive)
      return () => window.removeEventListener('storage', receive)
    },
  }
}

function decodeLogin(value: unknown) {
  if (value && typeof value === 'object' && 'challenge' in value) {
    if (typeof value.challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.challenge)) throw new TypeError()
    return { challenge: value.challenge } as const
  }
  return { session: decodeSession(value) } as const
}

export function decodeRecoveryCodes(value: unknown): string[] {
  if (!value || typeof value !== 'object' || !('codes' in value) || !Array.isArray(value.codes) ||
      value.codes.length !== 10 || !value.codes.every(code => typeof code === 'string' && /^[a-f0-9]{32}$/.test(code))) {
    throw new TypeError()
  }
  return value.codes
}

export class Session {
  private state: State = { status: 'checking' }
  private access: string | null = null
  private expiresAt = 0
  private generation = 0
  private requests = new AbortController()
  private revision: string | null
  private refresh: Promise<boolean> | null = null
  private identity: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly listeners = new Set<() => void>()
  private readonly cleanup = new Set<() => void>()
  private started = false
  readonly api: ReturnType<typeof createApiClient>

  private readonly coordination: Coordinator | null

  constructor(coordination: Coordinator | null, send?: typeof fetch) {
    this.coordination = coordination
    this.revision = coordination?.read() ?? null
    this.api = createApiClient({
      accessToken: () => this.access,
      generation: () => {
        this.syncBoundary()
        return this.generation
      },
      signal: () => this.requests.signal,
      recover: (token) => this.renew(token),
      forbidden: () => { void this.refreshIdentity() },
    }, send)
  }

  getSnapshot = () => this.state
  subscribe = (handler: () => void) => {
    this.listeners.add(handler)
    return () => { this.listeners.delete(handler) }
  }

  // Future query providers can register their synchronous cache purge and cancellation.
  onSensitiveChange = (handler: () => void) => {
    this.cleanup.add(handler)
    return () => { this.cleanup.delete(handler) }
  }

  start() {
    if (this.started) return
    this.started = true
    if (!this.coordination) {
      this.publish({ status: 'unsupported' })
      return
    }
    this.coordination.listen(() => this.syncBoundary())
    if (this.revision?.startsWith(pending)) {
      this.clear('logout-unconfirmed')
      return
    }
    void this.renew(null)
  }

  async login(username: string, password: string) {
    const coordinator = this.requireCoordinator()
    return coordinator.exclusive(async () => {
      this.syncBoundary()
      this.dismissRecoveryCodes()
      try {
        const csrf = await this.csrf()
        const result = await this.cookieRequest(() => this.api({ path: `${prefix}/login`, method: 'POST', auth: 'browser', csrf,
          body: { username, password }, decode: decodeLogin }), true)
        if ('challenge' in result) return result.challenge
        this.updateBoundary()
        this.clear('signed-out')
        this.install(result.session)
      } catch (error) {
        this.handleAmbiguous(error)
        throw error
      }
    })
  }

  async completeMfa(challenge: string, proof: string) {
    const coordinator = this.requireCoordinator()
    await coordinator.exclusive(async () => {
      this.syncBoundary()
      try {
        const csrf = await this.csrf()
        const result = await this.cookieRequest(() => this.api({
          path: `${prefix}/mfa/verify`, method: 'POST', auth: 'browser', csrf,
          body: { challenge, proof }, decode: decodeSession,
        }), true)
        this.updateBoundary()
        this.clear('signed-out')
        this.install(result)
      } catch (error) {
        this.handleAmbiguous(error)
        throw error
      }
    })
  }

  dismissRecoveryCodes() {
    if (this.state.status === 'signed-out' && this.state.recoveryCodes) {
      this.publish({ status: 'signed-out', mfaChanged: this.state.mfaChanged })
    }
  }

  async mfaStatus<T>(decode: (value: unknown) => T) {
    return this.api({ path: `${prefix}/mfa/status`, auth: 'browser', browserBearer: this.access ?? undefined,
      decode, recover: false })
  }

  async mfaAction<T>(action: 'enroll' | 'confirm' | 'disable' | 'recovery-codes', body: unknown,
      decode: (value: unknown) => T): Promise<T> {
    const coordinator = this.requireCoordinator()
    const originalRevision = this.revision
    return coordinator.exclusive(async () => {
      this.syncBoundary()
      const bearer = this.access
      if (!bearer || originalRevision !== this.revision) throw new ApiError(401, 'unauthorized')
      try {
        const csrf = await this.csrf()
        const invalidates = action === 'confirm' || action === 'disable'
        const send = () => this.api({ path: `${prefix}/mfa/${action}`, method: 'POST', auth: 'browser',
          browserBearer: bearer, csrf, body, decode, recover: false })
        const result = invalidates ? await this.cookieRequest(send) : await send()
        if (invalidates) {
          this.updateBoundary()
          const codes = action === 'confirm' && Array.isArray(result) ? result as string[] : undefined
          this.clear('signed-out', codes, action === 'confirm' ? 'enabled' : 'disabled')
        }
        return result
      } catch (error) {
        this.handleAmbiguous(error)
        throw error
      }
    })
  }

  async logout(all = false) {
    const coordinator = this.requireCoordinator()
    const originalRevision = this.revision
    // Hide protected data immediately. Keep a temporary bearer for logout-all in this action.
    const token = this.access
    const tokenExpiresAt = this.expiresAt
    this.clear('signed-out')
    await coordinator.exclusive(async () => {
      if (coordinator.read() !== originalRevision) {
        this.syncBoundary()
        return
      }
      this.updateBoundary(true)
      try {
        if (all && !token) throw new ApiError(401, 'unauthorized')
        const csrf = await this.csrf()
        let bearer = all ? token ?? undefined : undefined
        if (all && tokenExpiresAt - Date.now() < 5000 && !coordinator.rotationPending()) {
          bearer = (await this.cookieRequest(() => this.api({
            path: `${prefix}/refresh`, method: 'POST', auth: 'browser', csrf, decode: decodeSession,
          }))).token
        }
        await this.cookieRequest(() => this.api({
          path: all ? `${prefix}/logout-all` : `${prefix}/logout`, method: 'POST',
          auth: 'browser', browserBearer: bearer, csrf, decode: decodeVoid,
        }), !all)
        this.updateBoundary()
        this.clear('signed-out')
      } catch (error) {
        this.clear('logout-unconfirmed')
        throw error
      }
    })
  }

  async changePassword(currentPassword: string, newPassword: string) {
    const coordinator = this.requireCoordinator()
    const originalRevision = this.revision
    await coordinator.exclusive(async () => {
      this.syncBoundary()
      const bearer = this.access
      if (!bearer || originalRevision !== this.revision) throw new ApiError(401, 'unauthorized')
      try {
        const csrf = await this.csrf()
        await this.cookieRequest(() => this.api({ path: `${prefix}/change-password`, method: 'POST', auth: 'browser',
          browserBearer: bearer, csrf, body: { currentPassword, newPassword }, decode: decodeVoid }))
        this.updateBoundary()
        this.clear('signed-out')
      } catch (error) {
        this.handleAmbiguous(error)
        throw error
      }
    })
  }

  refreshIdentity = () => {
    this.syncBoundary()
    if (this.state.status !== 'authenticated') return Promise.resolve()
    if (this.identity) return this.identity
    const generation = this.generation
    this.identity = this.api({ path: '/auth/me', decode: decodeUser, recover: false })
      .then(user => {
        if (generation === this.generation && this.state.status === 'authenticated') {
          if (JSON.stringify(user) !== JSON.stringify(this.state.user)) this.invalidate()
          this.publish({ status: 'authenticated', user })
        }
      })
      .catch(async (error: unknown) => {
        if (error instanceof ApiError && error.status === 401 && generation === this.generation) {
          await this.renew(this.access)
        }
      })
      .finally(() => { this.identity = null })
    return this.identity
  }

  private requireCoordinator() {
    if (!this.coordination) throw new ApiError(0, 'unsupported-browser')
    return this.coordination
  }

  async recovery<T>(action: 'request' | 'check' | 'reset', body: unknown, decode: (data: unknown) => T) {
    const csrf = await this.csrf()
    return this.api({ path: `${prefix}/recovery/${action}`, method: 'POST', auth: 'browser',
      csrf, body, decode, recover: false })
  }

  private async csrf() {
    return this.api({ path: `${prefix}/csrf`, auth: 'browser', decode: decodeCsrf })
  }

  private renew(failedToken: string | null) {
    const coordinator = this.coordination
    if (!coordinator || this.revision?.startsWith(pending)) return Promise.resolve(false)
    if (this.refresh) return this.refresh
    const revision = this.revision
    if (this.access && this.access !== failedToken) return Promise.resolve(true)
    this.refresh = coordinator.exclusive(async () => {
      this.syncBoundary()
      if (this.revision !== revision || this.revision?.startsWith(pending)) return false
      if (this.state.status !== 'checking' && this.state.status !== 'authenticated') return false
      if (this.access && this.access !== failedToken) return true
      if (coordinator.rotationPending()) {
        this.updateBoundary(true)
        this.clear('logout-unconfirmed')
        return false
      }
      const restoring = this.state.status === 'checking'
      try {
        const csrf = await this.csrf()
        const session = await this.cookieRequest(() => this.api({
          path: `${prefix}/refresh`, method: 'POST', auth: 'browser', csrf, decode: decodeSession,
        }))
        this.install(session)
        return true
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          if (!restoring) this.updateBoundary()
          this.clear(restoring ? 'signed-out' : 'expired')
        } else if (error instanceof ApiError && (error.status === 0 || error.status >= 500)) {
          this.handleAmbiguous(error)
        } else {
          this.clear('expired')
        }
        return false
      }
    }).catch(() => {
      this.clear('unsupported')
      return false
    }).finally(() => { this.refresh = null })
    return this.refresh
  }

  private async cookieRequest<T>(send: () => Promise<T>, recovery = false): Promise<T> {
    const coordinator = this.requireCoordinator()
    const wasPending = coordinator.rotationPending()
    if (wasPending && !recovery) throw new ApiError(0, 'unconfirmed-cookie-request')
    coordinator.setRotationPending(true)
    try {
      const result = await send()
      coordinator.setRotationPending(false)
      return result
    } catch (error) {
      if (!wasPending && error instanceof ApiError && error.status >= 400 && error.status < 500) {
        coordinator.setRotationPending(false)
      }
      throw error
    }
  }

  private install(session: ReturnType<typeof decodeSession>) {
    const remaining = session.expiresAt - Date.now()
    if (remaining <= 0) throw new ApiError(0, 'invalid-response')
    if (this.state.status === 'authenticated' && JSON.stringify(this.state.user) !== JSON.stringify(session.user)) {
      this.invalidate()
    }
    this.access = session.token
    this.expiresAt = session.expiresAt
    this.publish({ status: 'authenticated', user: session.user })
    clearTimeout(this.timer)
    this.timer = setTimeout(() => { void this.renew(session.token) }, Math.max(1000, remaining - 15000))
  }

  private handleAmbiguous(error: unknown) {
    if (!(error instanceof ApiError) || error.status === 0 || error.status >= 500) {
      this.updateBoundary(true)
      this.clear('logout-unconfirmed')
    }
  }

  private updateBoundary(blocked = false) {
    const revision = (blocked ? pending : 'changed:') + crypto.randomUUID()
    this.requireCoordinator().write(revision)
    this.revision = revision
  }

  private syncBoundary() {
    if (!this.coordination) return
    let revision: string | null
    try {
      revision = this.coordination.read()
    } catch {
      this.clear('unsupported')
      return
    }
    if (revision !== this.revision) {
      this.revision = revision
      this.clear(revision?.startsWith(pending) ? 'logout-unconfirmed' : 'expired')
    }
  }

  private invalidate() {
    this.generation++
    this.requests.abort()
    this.requests = new AbortController()
    this.cleanup.forEach(handler => handler())
  }

  private clear(status: Exclude<State['status'], 'authenticated'>, recoveryCodes?: string[],
      mfaChanged?: 'enabled' | 'disabled') {
    clearTimeout(this.timer)
    this.access = null
    this.expiresAt = 0
    this.invalidate()
    this.publish(status === 'signed-out' ? { status, recoveryCodes, mfaChanged } : { status })
  }

  private publish(state: State) {
    this.state = state
    this.listeners.forEach(listener => listener())
  }
}
