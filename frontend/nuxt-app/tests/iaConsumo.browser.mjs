// Against the local frontend; every API call is mocked. No provider or operational DB is used.
// PLAYWRIGHT_MODULE may point to an existing local Playwright installation.
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const origin = process.env.IA_TEST_URL || 'http://localhost:3000'
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const summary = { total: 4, statuses: { pendente: 1, executando: 0, concluida: 2, erro: 0, cancelada: 0, aplicada: 1 }, averageProcessingSeconds: 12.5, timedAnalyses: 3, lastCreatedAtUtc: '2026-12-13T12:00:00Z' }
const missingMetric = { total: null, samples: 0 }
const callTotals = { attempts: 8, succeeded: 5, failed: 2, cancelled: 1, inputTokens: { total: 120, samples: 2 }, outputTokens: { total: 0, samples: 1 }, totalTokens: { total: 120, samples: 1 }, cachedInputTokens: missingMetric, reasoningTokens: missingMetric, audioInputTokens: missingMetric, audioOutputTokens: missingMetric, averageDurationSeconds: null, durationSamples: 0, costs: [{ currency: 'USD', total: '0.030000000000', samples: 1 }, { currency: 'BRL', total: 0, samples: 1 }] }
let callMode = 'normal', callQueries = [], recordingStatus = 'persisted'
const inventory = [{ id: 'orcamentos', canTest: true, usageHistory: 'chamadas', testNote: 'Verifica metadados sem geração.', module: 'orcamentos', purpose: 'Classificação e análise de orçamentos', provider: 'cursor', model: 'composer-2.5', status: 'configurado', history: 'orcamentos', note: 'Configuração local; credenciais e conectividade não testadas.' }, { id: 'studio', module: 'studio', purpose: 'Voz em tempo real', provider: 'xai', model: 'grok-voice-latest', status: 'desabilitado', history: 'indisponivel', note: 'Histórico não disponível' }]
let testStatus = 'validated', testCalls = [], releaseTest, mode = 'normal', usageCalls = [], forbiddenCalls = []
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
    if (url.pathname.endsWith('/api/web/ia/integracoes/orcamentos/teste')) {
      testCalls.push({ method: route.request().method(), body: route.request().postDataJSON() })
      if (testStatus === 'pending') await new Promise(resolve => { releaseTest = resolve })
      if (testStatus === 'network-error') return route.fulfill({ status: 503, json: { message: 'secret-provider-key-never-render' } })
      return route.fulfill({ json: { data: { status: testStatus === 'pending' ? 'validated' : testStatus, message: 'Verificação simulada de metadados.', checkedAtUtc: '2026-12-13T12:00:00Z', durationMs: 123, scope: 'catalogo_autenticado', recordingStatus } } })
    }
    if (url.pathname.endsWith('/api/web/ia/integracoes')) {
      if (role !== 'admin') forbiddenCalls.push(url.pathname)
      return route.fulfill({ json: { success: true, data: inventory } })
    }
    if (url.pathname.endsWith('/api/web/ia/chamadas')) {
      if (role !== 'admin') forbiddenCalls.push(url.pathname)
      callQueries.push(url.searchParams.toString())
      if (callMode === 'error') return route.fulfill({ status: 503, json: { message: 'secret-call-error' } })
      const operation = url.searchParams.get('operation')
      const voice = callMode !== 'voice' ? undefined : {
        sessions: operation === 'realtime-tts' ? 0 : 1, sessionSeconds: 300,
        responses: operation === 'realtime-tts' ? 0 : 2, ttsAttempts: operation === 'realtime-sessao' ? 0 : 2,
        ttsSamples: 1, ttsCharacters: 13,
        sessionEstimate: { currency: 'USD', total: '0.40', samples: 1 },
        ttsEstimate: { currency: 'USD', total: '0.000195', samples: 1 }
      }
      return route.fulfill({ json: { data: {
        sourceStatus: callMode === 'missing' ? 'ausente' : 'disponivel', message: callMode === 'missing' ? 'Registro de chamadas não instalado.' : null,
        period: { from: url.searchParams.get('from'), to: url.searchParams.get('to') }, timeZone: 'America/Sao_Paulo', tests: url.searchParams.get('tests'),
        summary: callMode === 'missing' ? null : callMode === 'empty' ? { ...callTotals, attempts: 0, costs: [], inputTokens: missingMetric, totalTokens: missingMetric } : callTotals,
        groups: callMode === 'empty' ? [] : [{ module: 'studio', provider: 'openai', model: null, requestedModel: 'whisper-1', operation: 'transcription', isTest: url.searchParams.get('tests') === 'only', day: '2026-12-13', totals: callTotals }],
        voice, recording: { status: 'pendente', pending: 1, quarantined: 0, detectedGaps: 0, gapCountComplete: false }, queriedAtUtc: '2026-12-13T12:00:00Z'
      } } })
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
  const view = name => p.locator('button:visible').filter({hasText: new RegExp('^' + name + '$')}).click({timeout:5000})
  await p.getByText('Tentativas registradas', { exact: true }).waitFor()
  const callsPanel = p.locator('[aria-labelledby="calls-heading"]')
  assert.equal(new URLSearchParams(callQueries[0]).get('tests'), 'exclude')
  assert.match(await callsPanel.innerText(), /25%/)
  assert.equal(await p.locator('#ia-dimension').inputValue(), 'module')
  await view('Ver tabela')
  await callsPanel.locator('.ia-trend table').waitFor()
  await view('Ver gráfico')
  await p.locator('#ia-dimension').selectOption('provider')
  await p.locator('#ia-dimension').selectOption('model')
  await callsPanel.locator('summary').press('Enter')
  await view('Mais filtros')
  assert.match(await callsPanel.innerText(), /Solicitado: whisper-1/)
  assert.match(await callsPanel.innerText(), /Retornado: Não informado/)
  assert.equal(await p.getByLabel('Modelo solicitado ou retornado', { exact: true }).count(), 1)
  assert.match(await callsPanel.innerText(), /USD 0,03/)
  assert.match(await callsPanel.innerText(), /BRL 0/)
  assert.match(await callsPanel.innerText(), /Não informado pelo provedor/)
  assert.match(await callsPanel.innerText(), /Cobertura: 2 de 8/)
  assert.match(await callsPanel.innerText(), /contagem parcial/)
  assert.equal(await callsPanel.locator('.ia-stats article').first().locator('strong').innerText(), '8')
  assert.equal(testCalls.length, 0, 'nenhum teste automático')
  await view('Integrações e testes')
  await p.getByText('Chamadas registradas após a ativação da coleta', { exact: true }).waitFor()
  const testButton = p.getByRole('button', { name: 'Testar conexão: Classificação e análise de orçamentos', exact: true })
  assert.equal(await p.getByRole('button', { name: 'Testar conexão: Voz em tempo real', exact: true }).isDisabled(), true)
  testStatus = 'pending'
  await testButton.click()
  await p.waitForFunction(() => [...document.querySelectorAll('.ia-integration button')].every(b => b.disabled))
  while (!releaseTest) await new Promise(resolve => setTimeout(resolve, 10))
  releaseTest()
  await p.getByText('Verificação limitada validada', { exact: true }).waitFor()
  assert.deepEqual(testCalls[0], { method: 'POST', body: {} })
  assert.match(await p.locator('.ia-test-result').innerText(), /123 ms/)
  assert.match(await p.locator('.ia-test-result').innerText(), /13\/12\/2026/)
  for (const [status, expected] of Object.entries({ credential_rejected: 'Credencial rejeitada', model_denied: 'Acesso ao modelo negado', rate_limited: 'Limite de requisições', unavailable: 'Indisponível', inconclusive: 'Inconclusivo', not_configured: 'Não configurado', unsupported: 'Não suportado' })) {
    testStatus = status
    await testButton.click()
    await p.locator('.ia-test-result').getByText(expected, { exact: true }).waitFor()
  }
  recordingStatus = 'unavailable'; testStatus = 'validated'; await testButton.click()
  await p.getByText('Não foi possível assegurar o registro deste teste no consumo.', { exact: true }).waitFor()
  testStatus = 'network-error'; await testButton.click()
  await p.getByText('Não foi possível concluir a verificação. Tente novamente.', { exact: true }).waitFor()
  assert.equal((await p.locator('.ia-page').innerText()).includes('secret-provider-key-never-render'), false)
  await view('Análises de Orçamentos')
  await p.getByText('Análises registradas', { exact: true }).waitFor()
  assert.equal((await p.locator('[aria-labelledby="usage-heading"] .ia-stats').innerText()).includes('Não registrados'), true)
  assert.equal(await p.locator('[aria-labelledby="usage-heading"] table tbody tr').count(), 1)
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
      for (const name of ['Consumo','Integrações e testes','Análises de Orçamentos']) {
        await view(name)
        assert.ok(await p.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth), name + width + theme)
      }
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `overflow ${width}/${theme}`)
      assert.equal(await p.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth), true, `main overflow ${width}/${theme}`)
      const colors = await p.locator('#ia-from').evaluate(el => ({ background: getComputedStyle(el).backgroundColor, foreground: getComputedStyle(el).color }))
      assert.notEqual(colors.background, colors.foreground)
      assert.ok(contrast(colors.background, colors.foreground) >= 4.5, `field contrast ${theme}: ${JSON.stringify(colors)}`)
      const buttonColors = await p.locator('[aria-labelledby="usage-heading"] button[type="submit"]').evaluate(el => ({ background: getComputedStyle(el).backgroundColor, foreground: getComputedStyle(el).color }))
      assert.ok(contrast(buttonColors.background, buttonColors.foreground) >= 4.5, `button contrast ${theme}: ${JSON.stringify(buttonColors)}`)
      for (const selector of ['#ia-calls-tests', '[aria-labelledby="calls-heading"] button[type="submit"]', '.ia-integration button:not(:disabled)']) {
        const colors = await p.locator(selector).first().evaluate(el => ({ background: getComputedStyle(el).backgroundColor, foreground: getComputedStyle(el).color }))
        assert.ok(contrast(colors.background, colors.foreground) >= 4.5, `new control contrast ${selector}/${theme}`)
      }
      assert.equal(await p.locator('#ia-from').evaluate(el => getComputedStyle(el).borderRadius), '8px')
    }
  }
  await view('Consumo')
  assert.equal(await p.locator('#ia-dimension').inputValue(), 'model')
  const legacyRequests = usageCalls.length
  await p.locator('#ia-calls-model').fill('model+v2&private')
  await p.locator('#ia-calls-operation').fill('transcription')
  for (const tests of ['include', 'only']) {
    await p.locator('#ia-calls-tests').selectOption(tests)
    await view('Aplicar')
    await callsPanel.getByText('Tentativas registradas', { exact: true }).waitFor()
    const query = new URLSearchParams(callQueries.at(-1))
    assert.equal(query.get('tests'), tests); assert.equal(query.get('model'), 'model+v2&private'); assert.equal(query.get('operation'), 'transcription')
  }
  assert.equal(usageCalls.length, legacyRequests, 'filtros de chamadas independentes das análises')
  callMode = 'empty'; await view('Aplicar')
  await p.getByText('Nenhuma chamada registrada para esses filtros.').waitFor()
  assert.match(await callsPanel.innerText(), /Sem dados/)
  callMode = 'missing'; await view('Aplicar')
  await p.getByText('Registro de chamadas não instalado.', { exact: true }).waitFor()
  assert.equal(await callsPanel.locator('.ia-stats').count(), 0)
  callMode = 'error'; await view('Aplicar')
  await p.getByText('Não foi possível consultar as chamadas. Tente novamente.', { exact: true }).waitFor()
  assert.equal(await callsPanel.locator('.ia-stats').count(), 0)
  assert.equal((await callsPanel.innerText()).includes('secret-call-error'), false)
  callMode = 'normal'; await view('Aplicar')
  await callsPanel.getByText('Tentativas registradas', { exact: true }).waitFor()
  const beforePreset = callQueries.length
  await view('7 dias')
  assert.equal(callQueries.length, beforePreset)
  await view('Aplicar')
  await callsPanel.getByText('Tentativas registradas', { exact: true }).waitFor()
  const selected = new URLSearchParams(callQueries.at(-1))
  assert.equal((Date.parse(selected.get('to')) - Date.parse(selected.get('from'))) / 86400000, 6)
  await view('Limpar')
  await callsPanel.getByText('Tentativas registradas', { exact: true }).waitFor()
  assert.equal(new URLSearchParams(callQueries.at(-1)).get('tests'), 'exclude')
  callMode = 'voice'
  await view('Aplicar')
  const voiceTable = p.getByRole('region', { name: 'Consumo de voz do Studio' })
  const continuous = voiceTable.getByRole('row').filter({ hasText: 'Conversação contínua' })
  const tts = voiceTable.getByRole('row').filter({ hasText: 'Responder por voz' })
  await continuous.waitFor()
  assert.match(await continuous.innerText(), /1 sessão · 5 min/)
  assert.match(await continuous.innerText(), /USD 0,4/)
  assert.match(await continuous.innerText(), /Não informado pelo provedor/)
  assert.match(await tts.innerText(), /13 caracteres/)
  assert.match(await tts.innerText(), /USD 0,000195/)
  assert.doesNotMatch(await callsPanel.locator('.ia-stats').innerText(), /USD 0,4|USD 0,000195/)
  await view('Mais filtros')
  for (const [name, operation] of [['Conversação contínua', 'realtime-sessao'], ['Responder por voz', 'realtime-tts']]) {
    await p.getByRole('button', { name, exact: true }).click()
    await view('Aplicar')
    await voiceTable.getByRole('rowheader', { name, exact: true }).waitFor()
    assert.equal(await voiceTable.getByRole('rowheader').count(), 1)
    const query = new URLSearchParams(callQueries.at(-1))
    assert.equal(query.get('module'), 'studio')
    assert.equal(query.get('provider'), 'xai')
    assert.equal(query.get('operation'), operation)
  }
  await view('Análises de Orçamentos')
  await p.locator('#ia-from').focus(); await p.keyboard.press('Tab')
  assert.notEqual(await p.evaluate(() => document.activeElement.tagName), 'BODY')
  await p.locator('#ia-module').selectOption('studio'); await p.getByRole('button', { name: 'Aplicar filtros', exact: true }).click()
  await p.getByText('Histórico não disponível para o módulo ou provedor selecionado.', { exact: true }).waitFor()
  assert.equal(await p.locator('[aria-labelledby="usage-heading"] .ia-stats').count(), 0)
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
    await p.locator('[aria-labelledby="usage-heading"] .ia-stats').scrollIntoViewIfNeeded()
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
  console.log('IA e Consumo: calls/tokens/currencies/coverage, manual catalog tests/recording warning, responsive themes/contrast, filters/empty/missing/error, keyboard/admin guard OK')
} finally { await browser.close() }
