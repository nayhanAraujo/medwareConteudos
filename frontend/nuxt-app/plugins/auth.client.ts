import type { NuxtApp } from '#app'
import { isPublicCuradoriaPath } from '~/utils/curadoriaPublicRoutes'
import { isPublicChatfastPath } from '~/utils/chatfastPublicRoutes'
import { TOKEN_KEY, type AuthUser } from '~/stores/auth'
import { nextSessionCheck, sessionActivityKey, sessionIdleMs, sessionRenewIntervalMs, storedSessionActivity, webSessionToken } from '~/utils/sessionActivity'

export default defineNuxtPlugin(nuxt => {
  const { currentRoute } = useRouter()
  let stopMonitoring: (() => void) | undefined
  watch(() => currentRoute.value.path, path => {
    if (isPublicCuradoriaPath(path) || isPublicChatfastPath(path)) {
      stopMonitoring?.()
      stopMonitoring = undefined
    } else if (!stopMonitoring) {
      stopMonitoring = nuxt.runWithContext(() => monitorSession(nuxt, () => currentRoute.value))
    }
  }, { immediate: true, flush: 'sync' })
})

function monitorSession(nuxt: NuxtApp, route: () => { path: string, fullPath: string }) {
  const auth = useAuthStore()
  const config = useRuntimeConfig()
  const apiBase = String(config.public.apiBase || '').replace(/\/$/, '')
  const isPublic = () => ['/login', '/forgot-password', '/reset-password', '/apiconteudos/docs'].includes(route().path)
    || /^\/scripts\/aprovar\/[^/]+$/.test(route().path)
  auth.loadFromStorage()

  const lifecycle = new AbortController()
  const { signal } = lifecycle
  let timer: ReturnType<typeof setTimeout> | undefined
  let publishTimer: ReturnType<typeof setTimeout> | undefined
  let renewTimeout: ReturnType<typeof setTimeout> | undefined
  let renewal: AbortController | undefined
  let sessionKey = ''
  let localActivity = 0
  let renewedActivity = 0
  let retryAfter = 0
  let pending = false
  let lastPublished = 0

  function readActivity(key: string, now: number) {
    return storedSessionActivity(localStorage.getItem(sessionActivityKey), key, now)
  }

  function publish() {
    if (signal.aborted || !sessionKey || !localActivity || webSessionToken(auth.token)?.key !== sessionKey) return
    const now = Date.now()
    if (localActivity > readActivity(sessionKey, now)) {
      localStorage.setItem(sessionActivityKey, JSON.stringify({ session: sessionKey, at: localActivity }))
    }
    lastPublished = now
  }

  function logoutAndRedirect() {
    if (!auth.token) return
    nuxt.runWithContext(() => auth.logout())
    redirect()
  }

  function redirect() {
    if (signal.aborted || isPublic()) return
    void nuxt.runWithContext(() => navigateTo({
      path: '/login', query: { redirect: route().fullPath }, replace: true
    }))
  }

  function timing() {
    if (signal.aborted) return
    const session = webSessionToken(auth.token)
    if (!session) return
    const now = Date.now()
    const last = Math.max(localActivity, readActivity(session.key, now)) || session.issuedAt
    const deadline = last + sessionIdleMs
    // Renew only for recent user interaction, never for background polling or tab visibility.
    const renewAt = localActivity > renewedActivity && !pending
      ? Math.max(retryAfter, Math.min(session.issuedAt + sessionRenewIntervalMs, session.expiresAt - 10_000))
      : undefined
    return { session, now, deadline, renewAt }
  }

  function schedule() {
    clearTimeout(timer)
    const state = timing()
    if (!state) return
    timer = setTimeout(check, nextSessionCheck(state.now, state.deadline, state.session.expiresAt, state.renewAt))
  }

  function check() {
    const state = timing()
    if (!state) return
    if (state.now >= state.deadline || state.now >= state.session.expiresAt) {
      // Another tab may already have renewed the token.
      const stored = localStorage.getItem(TOKEN_KEY)
      if (stored && stored !== auth.token) {
        nuxt.runWithContext(() => auth.loadFromStorage(true))
        if (auth.token) schedule()
        else redirect()
        return
      }
      logoutAndRedirect()
      return
    }
    if (state.renewAt !== undefined && state.now >= state.renewAt) {
      void renew()
      return
    }
    schedule()
  }

  async function renew() {
    const token = auth.token
    const hadStoredToken = localStorage.getItem(TOKEN_KEY) === token
    const sentActivity = localActivity
    const controller = renewal = new AbortController()
    renewTimeout = setTimeout(() => controller.abort(), 8000)
    pending = true
    schedule()

    function sessionChanged() {
      if (signal.aborted || auth.token !== token) return true
      const stored = localStorage.getItem(TOKEN_KEY)
      if (stored === token || (!stored && !hadStoredToken)) return false
      nuxt.runWithContext(() => auth.loadFromStorage(true))
      if (!auth.token) redirect()
      return true
    }

    try {
      const response = await fetch(`${apiBase}/api/web/auth/renew`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}` }, signal: controller.signal
      })
      if (sessionChanged()) return
      if (response.status === 401) {
        logoutAndRedirect()
        return
      }
      if (!response.ok) throw new Error('Falha ao renovar a sessão.')
      const result = await response.json() as { token: string, user: AuthUser }
      if (sessionChanged()) return
      if (!result.token || !result.user) throw new Error('Resposta de renovação inválida.')
      const state = timing()
      if (!state || state.now >= state.deadline) return
      renewedActivity = Math.max(renewedActivity, sentActivity)
      retryAfter = 0
      nuxt.runWithContext(() => auth.renewSession(token, result.token, result.user))
    } catch {
      if (!signal.aborted && auth.token === token) retryAfter = Date.now() + 5_000
    } finally {
      clearTimeout(renewTimeout)
      renewal = undefined
      pending = false
      schedule()
    }
  }

  function onActivity(event: Event) {
    if (!event.isTrusted || document.hidden || isPublic()) return
    const state = timing()
    if (!state) return
    if (state.now >= state.deadline || state.now >= state.session.expiresAt) {
      check()
      return
    }
    const firstUnsent = localActivity <= renewedActivity
    localActivity = state.now
    if (state.now - lastPublished >= 1000) publish()
    else if (!publishTimer) {
      publishTimer = setTimeout(() => { publishTimer = undefined; publish() }, 1000)
    }
    if (firstUnsent) schedule()
  }

  const stopWatchingToken = watch(() => auth.token, token => {
    const next = webSessionToken(token)
    if ((next?.key ?? '') !== sessionKey) {
      clearTimeout(publishTimer)
      publishTimer = undefined
      sessionKey = next?.key ?? ''
      localActivity = renewedActivity = retryAfter = lastPublished = 0
    }
    schedule()
  }, { immediate: true })

  window.addEventListener('storage', event => {
    if (event.key === sessionActivityKey) schedule()
    if (event.key !== TOKEN_KEY && event.key !== null) return
    const wasAuthenticated = !!auth.token
    nuxt.runWithContext(() => auth.loadFromStorage(true))
    if (wasAuthenticated && !auth.token) redirect()
  }, { signal })
  window.addEventListener('focus', check, { signal })
  window.addEventListener('pagehide', publish, { signal })
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check() }, { signal })
  for (const event of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'click']) {
    window.addEventListener(event, onActivity, { passive: true, capture: true, signal })
  }
  return () => {
    if (publishTimer !== undefined) publish()
    lifecycle.abort()
    stopWatchingToken()
    clearTimeout(timer)
    clearTimeout(publishTimer)
    clearTimeout(renewTimeout)
    renewal?.abort()
  }
}
