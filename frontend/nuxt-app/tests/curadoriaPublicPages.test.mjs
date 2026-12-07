import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import { nextTick, reactive, shallowRef, watch } from 'vue'

const read = relative => readFile(new URL(relative, import.meta.url), 'utf8')
const importTs = async relative => import(`data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(await read(relative))).toString('base64')}`)
const { isPublicCuradoriaPath } = await importTs('../utils/curadoriaPublicRoutes.ts')
const { isPublicChatfastPath } = await importTs('../utils/chatfastPublicRoutes.ts')
const { contentRouteDomain } = await importTs('../utils/contentNavigation.ts')
const session = await importTs('../utils/sessionActivity.ts')
const { curadoriaPrivacy, curadoriaTerms } = await importTs('../content/curadoriaDocuments.ts')
const middlewareSource = await read('../middleware/auth.global.ts')
const pluginSource = await read('../plugins/auth.client.ts')

function loadDefinition(source, factoryName, dependencies) {
  const code = stripTypeScriptTypes(source).replace(/^import .+ from .+\r?\n/gm, '').replace('export default ', 'return ')
  return new Function(factoryName, ...Object.keys(dependencies), code)(callback => callback, ...Object.values(dependencies))
}
function middleware(auth) {
  return loadDefinition(middlewareSource, 'defineNuxtRouteMiddleware', {
    useAuthStore: () => auth,
    isPublicCuradoriaPath,
    isPublicChatfastPath,
    contentRouteDomain,
    navigateTo: target => ({ redirect: target }),
    createError: error => error,
    abortNavigation: error => ({ denied: error })
  })
}
const route = path => ({ path, fullPath: path, meta: {} })
const anonymous = () => ({ loadFromStorage() {}, isAuthenticated: false, can: () => false })
const TOKEN_KEY = 'mdw_token'
const initialTime = 1_800_000_000_000
const jwt = (issuedAt = initialTime, key = 'session') =>
  'header.' + Buffer.from(JSON.stringify({
    mdw_session: key, iat: issuedAt / 1000, exp: (issuedAt + session.sessionIdleMs) / 1000
  })).toString('base64url') + '.signature'

function mountPlugin(path, { token = '', fetch, forbidPublicAuth = false } = {}) {
  let now = initialTime
  let timerId = 0
  let contextDepth = 0
  let forbidAccess = forbidPublicAuth
  const calls = { load: [], store: 0, config: 0, fetch: [], redirect: [], logout: 0, renew: 0 }
  const storage = new Map(token ? [[TOKEN_KEY, token]] : [])
  const timers = new Map()
  const currentRoute = shallowRef(route(path))
  function assertAccess() { assert.equal(forbidAccess, false, 'Public page accessed auth or storage') }
  function assertContext() { assert.ok(contextDepth, 'Called a Nuxt composable outside its context') }
  function events() {
    const listings = new Map()
    return {
      addEventListener(type, handler, { signal } = {}) {
        if (!listings.has(type)) listings.set(type, new Set())
        listings.get(type).add(handler)
        signal?.addEventListener('abort', () => listings.get(type).delete(handler), { once: true })
      },
      count: type => listings.get(type)?.size ?? 0,
      emit(type, event = {}) { for (const callback of listings.get(type) ?? []) callback(event) }
    }
  }
  const window = events()
  const document = { ...events(), hidden: false }
  const auth = reactive({
    token: '',
    loadFromStorage(onlyBrowserStorage = false) {
      assertAccess()
      assertContext()
      calls.load.push(onlyBrowserStorage)
      this.token = storage.get(TOKEN_KEY) ?? ''
    },
    logout() {
      assertAccess()
      assertContext()
      calls.logout++
      storage.delete(TOKEN_KEY)
      storage.delete(session.sessionActivityKey)
      this.token = ''
    },
    renewSession(previous, next) {
      assertAccess()
      assertContext()
      assert.equal(this.token, previous)
      calls.renew++
      storage.set(TOKEN_KEY, next)
      this.token = next
    }
  })
  const nuxt = {
    runWithContext(callback) {
      contextDepth++
      try { return callback() } finally { contextDepth-- }
    }
  }
  const plugin = loadDefinition(pluginSource, 'defineNuxtPlugin', {
    isPublicCuradoriaPath, isPublicChatfastPath, TOKEN_KEY, ...session, watch,
    useRouter: () => ({ currentRoute }),
    useAuthStore() { assertAccess(); assertContext(); calls.store++; return auth },
    useRuntimeConfig() { assertAccess(); assertContext(); calls.config++; return { public: { apiBase: '/api-dotnet/' } } },
    navigateTo(target) { assertAccess(); assertContext(); calls.redirect.push(target) },
    window, document, Date: { now: () => now },
    localStorage: {
      getItem(key) { assertAccess(); return storage.get(key) ?? null },
      setItem(key, value) { assertAccess(); storage.set(key, value) }
    },
    setTimeout(callback, delay) { timers.set(++timerId, { callback, at: now + delay }); return timerId },
    clearTimeout(id) { timers.delete(id) },
    fetch(url, options) {
      assertAccess()
      calls.fetch.push({ url, options })
      return fetch?.(url, options) ?? Promise.resolve({ ok: true, json: async () => ({ token: jwt(now), user: {} }) })
    }
  })
  const result = nuxt.runWithContext(() => plugin(nuxt))
  async function settle() { await Promise.resolve(); await nextTick(); await Promise.resolve(); await nextTick() }
  async function advance(delay) {
    const end = now + delay
    for (let count = 0; ; count++) {
      const next = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!next) break
      assert.ok(count < 100, 'Session timers looped')
      const [id, timer] = next
      now = timer.at
      timers.delete(id)
      timer.callback()
      await settle()
    }
    now = end
    await settle()
  }
  return {
    result, advance, settle, calls, storage, window, document, auth, timers,
    forbidsAuth(value) { forbidAccess = value },
    navigate(path) { currentRoute.value = route(path) }
  }
}

const publicCuradoriaPaths = ['/curadoria/privacidade', '/curadoria/termos', '/curadoria/teams/configurar', '/curadoria/teams/aba']

test('only the exact document and Teams page paths are public', () => {
  for (const path of publicCuradoriaPaths) assert.equal(isPublicCuradoriaPath(path), true)
  for (const path of ['/curadoria', '/curadoria/admin', '/curadoria/teams', '/curadoria/teams/aba/admin', '/curadoria/teams/configurar-extra', '/curadoria/termos/editar', '/curadoria/privacidade-extra', '/Curadoria/termos', '/api/web/curadoria', '/biblioteca', '/studio'])
    assert.equal(isPublicCuradoriaPath(path), false, path)
})

test('documents bypass auth initialization and the client auth plugin without storage or session', () => {
  const forbidden = new Proxy({}, { get() { throw new Error('Public document accessed auth state') } })
  for (const path of publicCuradoriaPaths) {
    assert.equal(middleware(forbidden)(route(path)), undefined)
    const plugin = mountPlugin(path, { token: jwt(), forbidPublicAuth: true })
    assert.equal(plugin.result, undefined)
    assert.equal(plugin.window.count('storage'), 0)
    assert.equal(plugin.timers.size, 0)
  }
})

test('other pages remain protected and existing public routes retain their behavior', () => {
  const guard = middleware(anonymous())
  for (const path of ['/biblioteca', '/biblioteca/configuracoes/auditoria', '/scripts', '/curadoria/admin', '/api/web/scripts'])
    assert.deepEqual(guard(route(path)), { redirect: { path: '/login', query: { redirect: path } } })
  for (const path of ['/login', '/forgot-password', '/reset-password', '/apiconteudos/docs', '/scripts/aprovar/token-de-teste'])
    assert.equal(guard(route(path)), undefined)
  assert.deepEqual(middleware({ ...anonymous(), isAuthenticated: true })(route('/login')), { redirect: '/' })
})

test('module permission denial and normal client session initialization remain active outside the documents', () => {
  const auth = { ...anonymous(), isAuthenticated: true }
  assert.equal(middleware(auth)(route('/scripts')).denied.statusCode, 403)
  assert.equal(middleware(auth)(route('/biblioteca/orcamentos')).denied.statusCode, 403)
  const plugin = mountPlugin('/login')
  assert.deepEqual(plugin.calls.load, [false])
})

const publicChatfastPaths = ['/automacoes/chatfast/diario', '/automacoes/chatfast/diario/', '/automacoes/chatfast/semanal', '/automacoes/chatfast/semanal/']
const protectedChatfastPaths = ['/automacoes', '/automacoes/chatfast/gestao', '/automacoes/chatfast/diario/admin', '/automacoes/chatfast/semanal/editar', '/automacoes/chatfast/diario-extra', '/automacoes/chatfast/diario%2fgestao', '/Automacoes/chatfast/diario', '/automacoes/chatfast/DIARIO', '/automacoes/chatfast//diario', '/api/web/automacoes/chatfast/relatorios']

test('exact ChatFast dashboard routes bypass auth initialization without opening other automation paths', () => {
  const forbidden = new Proxy({}, { get() { throw new Error('Public ChatFast page accessed auth state') } })
  for (const path of publicChatfastPaths) {
    assert.equal(isPublicChatfastPath(path), true, path)
    assert.equal(middleware(forbidden)(route(path)), undefined, path)
    const plugin = mountPlugin(path, { token: jwt(), forbidPublicAuth: true })
    assert.equal(plugin.result, undefined, path)
    assert.equal(plugin.window.count('storage'), 0, path)
    assert.equal(plugin.timers.size, 0, path)
  }
})

test('ChatFast private routes and variants still require sessions and normal plugin initialization', () => {
  for (const path of protectedChatfastPaths) {
    assert.equal(isPublicChatfastPath(path), false, path)
    assert.deepEqual(middleware(anonymous())(route(path)), { redirect: { path: '/login', query: { redirect: path } } }, path)
    const plugin = mountPlugin(path)
    assert.deepEqual(plugin.calls.load, [false], path)
  }
  const user = { ...anonymous(), isAuthenticated: true, isAdmin: false }
  assert.equal(middleware(user)(route('/automacoes/chatfast/gestao')).denied.statusCode, 403)
  assert.equal(middleware(user)(route('/automacoes/chatfast/diario/admin')).denied.statusCode, 403)
  assert.equal(middleware({ ...user, isAdmin: true })(route('/automacoes/chatfast/gestao')), undefined)
})

test('SPA transitions initialize the session only outside exempt pages and clean up before returning to them', async () => {
  const client = mountPlugin('/curadoria/termos', { token: jwt(), forbidPublicAuth: true })
  client.navigate('/automacoes/chatfast/diario/')
  client.window.emit('storage', { key: TOKEN_KEY })
  assert.equal(client.calls.store, 0)
  assert.equal(client.calls.config, 0)
  assert.deepEqual(client.calls.load, [])
  client.forbidsAuth(false)
  client.navigate('/studio/voz')
  assert.equal(client.auth.token, jwt())
  assert.equal(client.window.count('storage'), 1)
  assert.equal(client.timers.size, 1)
  client.navigate('/studio/modelos')
  assert.deepEqual(client.calls.load, [false])
  client.forbidsAuth(true)
  client.navigate('/curadoria/teams/aba')
  assert.equal(client.window.count('storage'), 0)
  assert.equal(client.document.count('visibilitychange'), 0)
  assert.equal(client.timers.size, 0)
  client.window.emit('focus')
  client.window.emit('storage', { key: TOKEN_KEY })
  await client.advance(session.sessionIdleMs)
  assert.deepEqual(client.calls.redirect, [])
  client.forbidsAuth(false)
  client.storage.set(TOKEN_KEY, jwt(initialTime + session.sessionIdleMs, 'another-session'))
  client.navigate('/biblioteca')
  assert.deepEqual(client.calls.load, [false, false])
  assert.equal(client.window.count('storage'), 1)
  assert.equal(client.auth.token, client.storage.get(TOKEN_KEY))
})

test('only trusted foreground interaction renews the session and the idle deadline is still thirty minutes', async () => {
  const client = mountPlugin('/studio/voz', { token: jwt() })
  client.window.emit('focus')
  client.document.emit('visibilitychange')
  client.window.emit('pointermove', { isTrusted: false })
  client.document.hidden = true
  client.window.emit('keydown', { isTrusted: true })
  client.document.hidden = false
  await client.advance(session.sessionRenewIntervalMs)
  assert.equal(client.calls.fetch.length, 0)
  assert.equal(client.storage.has(session.sessionActivityKey), false)
  client.window.emit('keydown', { isTrusted: true })
  await client.advance(0)
  assert.equal(client.calls.fetch.length, 1)
  assert.equal(client.calls.fetch[0].url, '/api-dotnet/api/web/auth/renew')
  assert.equal(client.calls.fetch[0].options.method, 'POST')
  assert.equal(client.calls.fetch[0].options.headers.Authorization, `Bearer ${jwt()}`)
  assert.equal(client.calls.renew, 1)
  // This second interaction extends the idle deadline and renews once more, ahead of expiry.
  await client.advance(1000)
  client.window.emit('wheel', { isTrusted: true })
  await client.advance(session.sessionRenewIntervalMs - 1000)
  assert.equal(client.calls.renew, 2)
  await client.advance(session.sessionIdleMs - (session.sessionRenewIntervalMs - 1000) - 1)
  assert.equal(client.calls.logout, 0)
  assert.equal(client.calls.fetch.length, 2)
  await client.advance(1)
  assert.equal(client.calls.logout, 1)
  assert.deepEqual(client.calls.redirect, [{ path: '/login', query: { redirect: '/studio/voz' }, replace: true }])
})

test('entering an exempt page cancels renewal and ignores a late response', async () => {
  let respond
  const client = mountPlugin('/studio', { token: jwt(), fetch: () => new Promise(resolve => { respond = resolve }) })
  await client.advance(session.sessionRenewIntervalMs)
  client.window.emit('pointerdown', { isTrusted: true })
  await client.advance(0)
  assert.equal(client.calls.fetch.length, 1)
  const signal = client.calls.fetch[0].options.signal
  client.navigate('/automacoes/chatfast/semanal')
  client.forbidsAuth(true)
  assert.equal(signal.aborted, true)
  respond({ ok: true, json: async () => ({ token: jwt(initialTime + 30_000), user: {} }) })
  await client.settle()
  assert.equal(client.calls.renew, 0)
  assert.deepEqual(client.calls.redirect, [])
  assert.equal(client.timers.size, 0)
})

test('syncs renewed tokens and logout from another tab without reviving a locally renewed session', async () => {
  let sendBody
  const client = mountPlugin('/biblioteca', {
    token: jwt(), fetch: async () => ({ ok: true, json: () => new Promise(resolve => { sendBody = resolve }) })
  })
  const external = jwt(initialTime - 5000, 'shared-session')
  client.storage.set(TOKEN_KEY, external)
  client.window.emit('storage', { key: TOKEN_KEY })
  await client.settle()
  assert.equal(client.auth.token, external)
  assert.deepEqual(client.calls.load, [false, true])
  await client.advance(session.sessionRenewIntervalMs)
  client.window.emit('pointerdown', { isTrusted: true })
  await client.advance(0)
  assert.equal(client.calls.fetch.length, 1)
  client.storage.delete(TOKEN_KEY)
  // The fetch body can finish before the browser dispatches the storage event.
  sendBody({ token: jwt(initialTime + 30_000, 'shared-session'), user: {} })
  await client.settle()
  client.window.emit('storage', { key: TOKEN_KEY })
  assert.equal(client.auth.token, '')
  assert.equal(client.calls.renew, 0)
  assert.equal(client.storage.has(TOKEN_KEY), false)
  assert.equal(client.calls.redirect.length, 1)
})

test('editorial content retains all sections, pilot limitations and the confirmed contact', () => {
  assert.equal(curadoriaPrivacy.sections.length, 8)
  assert.equal(curadoriaTerms.sections.length, 8)
  const privacy = curadoriaPrivacy.sections.map(s => s.text).join('\n')
  const terms = curadoriaTerms.sections.map(s => s.text).join('\n')
  for (const text of [privacy, terms]) {
    assert.ok(text.includes('Desenvolvimento | Demandas'))
    assert.ok(text.includes('nayhan@medware.com.br'))
  }
  for (const fragment of ['depende de instalação e concessão', 'Anexos e links externos não são baixados', 'Não foi definido neste aviso um prazo numérico de retenção', 'Não autoriza gravação automática', 'Microsoft Teams/Microsoft Graph', 'Grok Bot'])
    assert.ok(privacy.includes(fragment), fragment)
  for (const fragment of ['não concedem acesso técnico', 'podem conter erros', 'não autoriza, por si só', 'não deve executar comandos', 'não substitui a avaliação técnica'])
    assert.ok(terms.includes(fragment), fragment)
})

test('dedicated pages/layout retain date, version, reciprocal links and no general app shell', async () => {
  const layout = await read('../layouts/curadoria.vue')
  const document = await read('../components/curadoria/CuradoriaDocument.vue')
  for (const slug of ['privacidade', 'termos']) {
    const page = await read(`../pages/curadoria/${slug}.vue`)
    assert.ok(page.includes("layout: 'curadoria'"))
    assert.ok(page.includes('titleTemplate: null'))
    assert.ok(layout.includes(`to="/curadoria/${slug}"`))
  }
  assert.ok(document.includes('datetime="2026-11-13"'))
  assert.ok(document.includes('Versão 1.0'))
  assert.ok(layout.includes('Ir para o conteúdo'))
  assert.ok(layout.includes("lang: 'pt-BR'"))
  assert.ok(!layout.includes('LayoutAppSidebar'))
  assert.ok(!document.includes('v-html'))
})

test('existing IIS template forwards both document paths to Nuxt, not the API', async () => {
  const xml = await read('../../../tools/production/templates/public.web.config')
  const rules = [...xml.matchAll(/<rule\b[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/rule>/g)]
    .filter(([, name]) => !['HTTPS', 'Trusted proxy scheme'].includes(name))
    .map(([, name, body]) => ({ name, match: new RegExp(body.match(/<match url="([^"]+)"/)[1]), body }))
  for (const path of publicCuradoriaPaths.map(path => path.slice(1))) {
    const first = rules.find(rule => rule.match.test(path))
    assert.equal(first.name, 'Nuxt SSR')
    assert.ok(first.body.includes('http://127.0.0.1:3000/'))
  }
  assert.equal(rules.find(rule => rule.match.test('api/web/scripts')).name, 'API and Swagger')
})
