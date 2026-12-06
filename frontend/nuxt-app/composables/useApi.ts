import { TOKEN_KEY } from '~/stores/auth'

export function useApi() {
  const config = useRuntimeConfig()
  const auth = useAuthStore()
  const route = useRoute()
  const swal = useSwal()

  const isAuthRedirecting = useState<boolean>('auth-redirecting', () => false)

  function apiUrl(path: string) {
    const base = import.meta.client ? config.public.apiBase : config.apiServerBase
    return `${String(base || '').replace(/\/$/, '')}${path}`
  }

  function errorMessage(data: { message?: string; error?: string; traceId?: string }, status: number) {
    const message = data?.message || data?.error || `Erro HTTP ${status}`
    return data?.traceId ? `${message} Código de atendimento: ${data.traceId}` : message
  }
  function failure(data: {message?: string; error?: string; traceId?: string; code?: string; details?: unknown}, status: number) {
    return Object.assign(new Error(errorMessage(data,status)), {status, code: data?.code, details: data?.details, traceId: data?.traceId})
  }

  async function handleUnauthorized(token: string) {
    if (!token || auth.token !== token) return
    if (import.meta.client) {
      const persisted = localStorage.getItem(TOKEN_KEY)
      if (persisted && persisted !== token) return
    }
    auth.logout()
    if (!import.meta.client || isAuthRedirecting.value) return
    isAuthRedirecting.value = true
    await swal.error('Sessao expirada', 'Sua sessao expirou. Faca login novamente.')
    const redirect = route.fullPath && route.fullPath !== '/login' ? route.fullPath : '/'
    await navigateTo({ path: '/login', query: { redirect } })
    isAuthRedirecting.value = false
  }

  async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const token = auth.token
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string> || {})
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`
    }
    const res = await fetch(apiUrl(path), {
      ...options,
      headers
    })
    const data = await res.json().catch(() => ({}))
    if (res.status === 401 && !path.includes('/api/web/auth/login')) {
      await handleUnauthorized(token)
    }
    if (!res.ok) {
      throw failure(data, res.status)
    }
    return data as T
  }

  async function requestForm<T>(path: string, form: FormData, method = 'POST'): Promise<T> {
    const token = auth.token
    const headers: Record<string, string> = {}
    if (token) headers.Authorization = `Bearer ${token}`
    const res = await fetch(apiUrl(path), { method, headers, body: form })
    const data = await res.json().catch(() => ({}))
    if (res.status === 401 && !path.includes('/api/web/auth/login')) {
      await handleUnauthorized(token)
    }
    if (!res.ok) throw failure(data, res.status)
    return data as T
  }

  async function getStream(path: string, options: RequestInit = {}): Promise<Response> {
    const token = auth.token
    const headers: Record<string, string> = {}
    if (token) headers.Authorization = `Bearer ${token}`
    const res = await fetch(apiUrl(path), { ...options, headers: { ...headers, ...options.headers } })
    if (res.status === 401 && !path.includes('/api/web/auth/login')) {
      await handleUnauthorized(token)
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw failure(data, res.status)
    }
    return res
  }

  async function postStream(path: string, body?: unknown, options: RequestInit = {}): Promise<Response> {
    const token = auth.token
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string> || {})
    }
    if (token) headers.Authorization = `Bearer ${token}`
    const res = await fetch(apiUrl(path), {
      ...options,
      method: 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    if (res.status === 401 && !path.includes('/api/web/auth/login')) {
      await handleUnauthorized(token)
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw failure(data, res.status)
    }
    return res
  }

  return {
    request,
    get: <T>(path: string) => request<T>(path),
    post: <T>(path: string, body?: unknown) =>
      request<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
    put: <T>(path: string, body?: unknown) =>
      request<T>(path, { method: 'PUT', body: body ? JSON.stringify(body) : undefined }),
    del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
    postForm: <T>(path: string, form: FormData) => requestForm<T>(path, form, 'POST'),
    putForm: <T>(path: string, form: FormData) => requestForm<T>(path, form, 'PUT'),
    getStream,
    getBlob: async (path: string, options?: RequestInit) => (await getStream(path, options)).blob(),
    postStream
  }
}
