export const sessionIdleMs = 30 * 60 * 1000
export const sessionActivityKey = 'mdw_session_activity'
export const sessionRenewIntervalMs = 30 * 1000

export function webSessionToken(token: string) {
  try {
    const payload = token.split('.')[1]!.replaceAll('-', '+').replaceAll('_', '/')
    const claims = JSON.parse(atob(payload))
    if (!Number.isFinite(claims.exp)) return undefined
    const expiresAt = claims.exp * 1000
    return {
      key: typeof claims.mdw_session === 'string' ? claims.mdw_session : 'legacy:' + token.slice(-22),
      expiresAt,
      issuedAt: Number.isFinite(claims.iat) ? claims.iat * 1000 : expiresAt - sessionIdleMs
    }
  } catch {
    return undefined
  }
}

export function storedSessionActivity(value: string | null, session: string, now: number) {
  try {
    const activity = JSON.parse(value ?? 'null')
    if (activity?.session !== session || !Number.isFinite(activity?.at) || activity.at <= 0) return 0
    return Math.min(activity.at, now)
  } catch {
    return 0
  }
}

export function nextSessionCheck(now: number, deadline: number, expiresAt: number, renewAt?: number) {
  return Math.max(0, Math.min(deadline, expiresAt, renewAt ?? Infinity) - now)
}
