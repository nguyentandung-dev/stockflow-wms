import { positiveId } from '../../shared/api/numbers'

export type CurrentUser = {
  id: string
  username: string
  roles: string[]
  permissions: string[]
  warehouseScope: { globalAccess: boolean; warehouseIds: string[] }
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError()
  return value as Record<string, unknown>
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value) throw new TypeError()
  return value
}

function list<T>(value: unknown, decode: (entry: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new TypeError()
  return value.map(decode)
}

export function decodeUser(value: unknown): CurrentUser {
  const user = record(value)
  const scope = record(user.warehouseScope)
  if (typeof scope.globalAccess !== 'boolean') throw new TypeError()
  return {
    id: positiveId(user.id),
    username: text(user.username),
    roles: list(user.roles, text).sort(),
    permissions: list(user.permissions, text).sort(),
    warehouseScope: { globalAccess: scope.globalAccess, warehouseIds: list(scope.warehouseIds, positiveId).sort() },
  }
}

export function decodeSession(value: unknown) {
  const session = record(value)
  if (session.tokenType !== 'Bearer') throw new TypeError()
  const expiresAt = Date.parse(text(session.accessTokenExpiresAt))
  if (!Number.isFinite(expiresAt)) throw new TypeError()
  return { token: text(session.accessToken), expiresAt, user: decodeUser(session.user) }
}

export function decodeCsrf(value: unknown): string {
  const token = text(record(value).csrfToken)
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new TypeError()
  return token
}

export function decodeVoid(value: unknown) {
  if (value !== null) throw new TypeError()
}

export function hasPermission(user: CurrentUser, permission: string) {
  return user.permissions.includes(permission)
}

export function hasWarehouse(user: CurrentUser, warehouseId: string) {
  // Global access still requires the backend to admit the warehouse and action.
  return user.warehouseScope.globalAccess || user.warehouseScope.warehouseIds.includes(warehouseId)
}

export type MfaStatus = { enrolled: boolean; available: boolean }

export function decodeStatus(value: unknown): MfaStatus {
  if (!value || typeof value !== 'object' || !('enrolled' in value) || !('available' in value) ||
      typeof value.enrolled !== 'boolean' || typeof value.available !== 'boolean') throw new TypeError()
  return { enrolled: value.enrolled, available: value.available }
}


export type OwnSession = { id: string; current: boolean; startedAt: string; lastActiveAt: string }

export function decodeSessions(value: unknown): OwnSession[] {
  if (!Array.isArray(value)) throw new Error('Invalid session inventory')
  return value.map(row => {
    if (!row || typeof row.id !== 'string' || !/^[0-9a-f-]{36}$/.test(row.id) ||
        typeof row.current !== 'boolean' || typeof row.startedAt !== 'string' ||
        typeof row.lastActiveAt !== 'string' || !Number.isFinite(Date.parse(row.startedAt)) ||
        !Number.isFinite(Date.parse(row.lastActiveAt))) throw new Error('Invalid session inventory')
    return { id: row.id, current: row.current, startedAt: row.startedAt, lastActiveAt: row.lastActiveAt }
  })
}
