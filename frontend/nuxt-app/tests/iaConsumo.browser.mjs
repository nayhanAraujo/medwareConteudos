// Against the local frontend; every API call is mocked. No provider or operational DB is used.
// PLAYWRIGHT_MODULE may point to an existing local Playwright installation.
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const origin = process.env.IA_TEST_URL || 'http://localhost:3000'
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const summary = { total: 4, statuses: { pendente: 1, executando: 0, concluida: 2, erro: 0, cancelada: 0, aplicada: 1 }, averageProcessingSeconds: 12.5, timedAnalyses: 3, lastCreatedAtUtc: '2026-12-13T12:00:00Z' }
const inventory = [{ id: 'orcamentos', module: 'orcamentos', purpose: 'Classificação e análise de orçamentos', provider: 'cursor', model: 'composer-2.5', status: 'configurado', history: 'orcamentos', note: 'Configuração local; credenciais e conectividade não testadas.' }, { id: 'studio', module: 'studio', purpose: 'Voz em tempo real', provider: 'xai', model: 'grok-voice-latest', status: 'desabilitado', history: 'indisponivel', note: 'Histórico não disponível' }]
let mode = 'normal', usageCalls = [], forbiddenCalls = []
function contrast(a, b) {
  const luminance = s => s.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((n, v, i) => n + v * [.2126, .7152, .0722][i], 0)
  const first = luminance(a), second = luminance(b)
  return (Math.max(first, second) + .05) / (Math.min(first, second) + .05)
}
async function context(role = 'admin', theme = 'dark', width = 1440) {
  const c = await browser.newContext({ viewport: { width, height: 1000 } })
  const token = 'test.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), mdw_session: 'ia-ui-test' })).toString('base64url') + '.test'
  const user = { codusuario: 999999, nome: 'Administrador de teste', role, permissions: [] }
  await c.addCookies([{ name: 'mdw_token', value: token, url: origin }, { name: 'mdw_user', value: encodeURIComponent(JSON.stringify(user)), url: origin }, { name: 'mdw_dashboard_theme', value: theme, url: origin }])
  await c.addInitScript(({ token, user }) => { localStorage.setItem('mdw_token', token); localStorage.setItem('mdw_user', JSON.stringify(user)) }, { token, user })
  await c.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (!url.pathname.includes('/api/')) return route.continue()
    if (url.pathname.endsWith('/api/web/ia/integracoes')) {
      if (role !== 'admin') forbiddenCalls.push(url.pathname)
      return route.fulfill({ json: { success: true, data: inventory } })
    }
    if (url.pathname.endsWith('/api/web/ia/consumo')) {
      if (role !== 'admin') forbiddenCalls.push(url.pathname)
      usageCalls.push(url.searchParams.toString())
      if (mode === 'network-error') return route.fulfill({ status: 503, json: { message: 'Falha simulada' } })
      const unavailable = !!url.searchParams.get('module') && url.searchParams.get('module') !== 'orcamentos' || !!url.searchParams.get('provider') && url.searchParams.get('provider') !== 'cursor'
      const from = url.searchParams.get('from'), to = url.searchParams.get('to')
      return route.fulfill({ json: { success: true, data: { sourceStatus: unavailable ? 'indisponivel' : mode === 'missing' ? 'ausente' : 'disponivel', message: unavailable ? 'Histórico não disponível para o módulo ou provedor selecionado.' : mode === 'missing' ? 'O histórico de análises de Orçamentos não está instalado neste banco.' : null, period: { from, to }, models: ['composer-2.5', 'old-model'], summary: unavailable || mode === 'missing' ? null : mode === 'empty' ? { ...summary, total: 0, averageProcessingSeconds: null, timedAnalyses: 0 } : summary, groups: [{ model: 'old-model', phase: 'classificacao', totals: summary }], days: [{ day: from, total: 1 }, { day: to, total: 3 }], queriedAtUtc: '2026-12-13T12:00:00Z' } } })
    }
    return route.fulfill({ json: { success: true, data: [], total: 0 } })
  })
  return c
}
try {
  const c = await context(), p = await c.newPage(), errors = []
  p.on('pageerror', e => errors.push(e.message))
  await p.goto(origin + '/biblioteca/configuracoes/ia')
  await p.getByText('Análises registradas', { exact: true }).waitFor()
  assert.equal((await p.locator('.ia-stats').innerText()).includes('Não registrados'), true)
  assert.equal(await p.locator('.ia-page table tbody tr').count(), 1)
  for (const width of [320, 390, 1024, 1440]) {
    await p.setViewportSize({ width, height: 1000 })
    for (const theme of ['dark', 'light']) {
      if (await p.locator('.mobile-menu-layout').getAttribute('data-theme') !== theme) {
        if (width < 851) await p.locator('.mobile-nav button').click()
        await p.locator('.sidebar-theme-toggle').click()
        if (width < 851) await p.locator('.mobile-nav button').click()
        await p.waitForFunction(theme => document.querySelector('.mobile-menu-layout').dataset.theme === theme, theme)
      }
      await p.getByRole('heading', { name: 'IA e Consumo', exact: true }).waitFor()
      await p.locator('.ia-page').evaluate(async root => {
        const controls = [...root.querySelectorAll('input,select,button')]
        controls.forEach(el => getComputedStyle(el).color)
        await Promise.all(controls.flatMap(el => el.getAnimations().map(a => a.finished.catch(() => {}))))
      })
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `overflow ${width}/${theme}`)
      assert.equal(await p.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth), true, `main overflow ${width}/${theme}`)
      const colors = await p.locator('#ia-from').evaluate(el => ({ background: getComputedStyle(el).backgroundColor, foreground: getComputedStyle(el).color }))
      assert.notEqual(colors.background, colors.foreground)
      assert.ok(contrast(colors.background, colors.foreground) >= 4.5, `field contrast ${theme}: ${JSON.stringify(colors)}`)
      const buttonColors = await p.locator('button[type="submit"]').evaluate(el => ({ background: getComputedStyle(el).backgroundColor, foreground: getComputedStyle(el).color }))
      assert.ok(contrast(buttonColors.background, buttonColors.foreground) >= 4.5, `button contrast ${theme}: ${JSON.stringify(buttonColors)}`)
      assert.equal(await p.locator('#ia-from').evaluate(el => getComputedStyle(el).borderRadius), '8px')
    }
  }
  await p.locator('#ia-from').focus(); await p.keyboard.press('Tab')
  assert.notEqual(await p.evaluate(() => document.activeElement.tagName), 'BODY')
  await p.locator('#ia-module').selectOption('studio'); await p.getByRole('button', { name: 'Aplicar filtros', exact: true }).click()
  await p.getByText('Histórico não disponível para o módulo ou provedor selecionado.', { exact: true }).waitFor()
  assert.equal(await p.locator('.ia-stats').count(), 0)
  await p.locator('#ia-module').selectOption(''); mode = 'empty'; await p.getByRole('button', { name: 'Aplicar filtros', exact: true }).click()
  await p.getByText('Nenhuma análise registrada para esses filtros.').waitFor()
  mode = 'missing'; await p.getByRole('button', { name: 'Aplicar filtros', exact: true }).click()
  await p.getByText('O histórico de análises de Orçamentos não está instalado neste banco.').waitFor()
  mode = 'network-error'; await p.getByRole('button', { name: 'Aplicar filtros', exact: true }).click()
  await p.getByText('Não foi possível consultar o histórico. Tente aplicar os filtros novamente.').waitFor()
  mode = 'normal'; await p.getByRole('button', { name: '7 dias', exact: true }).click()
  await p.getByText('Análises registradas', { exact: true }).waitFor()
  const last = new URLSearchParams(usageCalls.at(-1)); assert.equal((Date.parse(last.get('to')) - Date.parse(last.get('from'))) / 86400000, 6)
  if (process.env.IA_SCREENSHOTS) {
    await mkdir(process.env.IA_SCREENSHOTS, { recursive: true })
    await p.locator('#usage-heading').scrollIntoViewIfNeeded()
    await p.screenshot({ path: process.env.IA_SCREENSHOTS + '/ia-desktop.png' })
    await p.setViewportSize({ width: 390, height: 844 })
    await p.locator('.ia-stats').scrollIntoViewIfNeeded()
    await p.screenshot({ path: process.env.IA_SCREENSHOTS + '/ia-mobile.png' })
  }
  assert.deepEqual(errors, [])
  await c.close()
  const nonAdmin = await context('usuario'), q = await nonAdmin.newPage()
  await q.goto(origin + '/biblioteca/configuracoes/ia')
  await q.waitForURL(url => url.pathname !== '/biblioteca/configuracoes/ia')
  assert.equal(await q.locator('.ia-page').count(), 0)
  await q.goto(origin + '/biblioteca')
  await q.getByRole('heading', { name: 'Biblioteca de Recursos', exact: true }).waitFor()
  assert.equal(await q.getByText('IA e Consumo', { exact: true }).count(), 0)
  assert.deepEqual(forbiddenCalls, [])
  await nonAdmin.close()
  console.log('IA e Consumo: responsive themes, filters, empty/missing/error, keyboard and admin guard OK')
} finally { await browser.close() }
