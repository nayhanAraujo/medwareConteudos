import { defineStore } from 'pinia'
import { sessionActivityKey, sessionIdleMs, storedSessionActivity, webSessionToken } from '~/utils/sessionActivity'

export interface AuthUser {
  codusuario: number
  nome: string
  role: string
  permissions?: string[]
}

export const TOKEN_KEY = 'mdw_token'
const USER_KEY = 'mdw_user'
const SESSION_MAX_AGE_SECONDS = sessionIdleMs / 1000

function getTokenCookie() {
  return useCookie<string | null>(TOKEN_KEY, {
    maxAge: SESSION_MAX_AGE_SECONDS,
    path: '/',
    sameSite: 'lax'
  })
}

function getUserCookie() {
  return useCookie<AuthUser | null>(USER_KEY, {
    maxAge: SESSION_MAX_AGE_SECONDS,
    path: '/',
    sameSite: 'lax'
  })
}

function readStoredUser(value: string | null): AuthUser | null {
  if (!value) return null
  try {
    return JSON.parse(value) as AuthUser
  } catch {
    return null
  }
}

export const useAuthStore = defineStore('auth', {
  state: () => ({
    token: '' as string,
    user: null as AuthUser | null
  }),
  getters: {
    isAuthenticated: (s) => !!s.token,
    isAdmin: (s) => String(s.user?.role || '').toLowerCase() === 'admin',
    can: (s) => (domain: string, action: string) => {
      if (String(s.user?.role || '').toLowerCase() === 'admin') return true
      const key = `${domain}.${action}`.toLowerCase()
      return (s.user?.permissions || []).some((permission) => permission.toLowerCase() === key)
    }
  },
  actions: {
    loadFromStorage(onlyBrowserStorage = false) {
      const tokenCookie = getTokenCookie()
      const userCookie = getUserCookie()
      if (import.meta.client) {
        const localToken = localStorage.getItem(TOKEN_KEY) || ''
        const localUser = readStoredUser(localStorage.getItem(USER_KEY))
        this.token = localToken || (onlyBrowserStorage ? '' : tokenCookie.value || '')
        this.user = localUser || (onlyBrowserStorage ? null : userCookie.value || null)
      } else {
        this.token = tokenCookie.value || ''
        this.user = userCookie.value || null
      }
      const session = webSessionToken(this.token)
      const now = Date.now()
      const at = import.meta.client && session
        ? storedSessionActivity(localStorage.getItem(sessionActivityKey), session.key, now) : 0
      if (this.token && (!session || session.expiresAt <= now || (at > 0 && at + sessionIdleMs <= now))) this.logout()
    },
    setSession(token: string, user: AuthUser) {
      this.token = token
      this.user = user
      const session = webSessionToken(token)
      if (import.meta.client && session) {
        localStorage.setItem(sessionActivityKey, JSON.stringify({ session: session.key, at: Date.now() }))
      }
      this.persistSession()
    },
    renewSession(previous: string, token: string, user: AuthUser) {
      if (this.token !== previous) return
      const oldSession = webSessionToken(previous)
      const nextSession = webSessionToken(token)
      if (!oldSession || !nextSession) return
      if (import.meta.client) {
        const storedToken = localStorage.getItem(TOKEN_KEY)
        if (storedToken && storedToken !== previous) return
        if (oldSession.key !== nextSession.key) {
          const at = storedSessionActivity(localStorage.getItem(sessionActivityKey), oldSession.key, Date.now())
          localStorage.setItem(sessionActivityKey, JSON.stringify({ session: nextSession.key, at: at || oldSession.issuedAt }))
        }
      }
      this.token = token
      this.user = user
      this.persistSession()
    },
    persistSession() {
      const tokenCookie = getTokenCookie()
      const userCookie = getUserCookie()
      tokenCookie.value = this.token || null
      userCookie.value = this.user

      if (import.meta.client) {
        if (this.token && this.user) {
          localStorage.setItem(USER_KEY, JSON.stringify(this.user))
          localStorage.setItem(TOKEN_KEY, this.token)
        } else {
          localStorage.removeItem(TOKEN_KEY)
          localStorage.removeItem(USER_KEY)
        }
      }
    },
    logout() {
      if (import.meta.client) localStorage.removeItem(sessionActivityKey)
      this.token = ''
      this.user = null
      this.persistSession()
    }
  }
})
