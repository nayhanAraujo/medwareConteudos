export interface IaIntegration { id: string; module: string; purpose: string; provider: string; model: string | null; status: string; history: string; note: string; canTest?: boolean; testNote?: string; usageHistory?: string }
export interface IaTotals { total: number; statuses: Record<string, number>; averageProcessingSeconds: number | null; timedAnalyses: number; lastCreatedAtUtc: string | null }
export interface IaUsage { sourceStatus: string; message: string | null; period: { from: string; to: string }; models: string[]; summary: IaTotals | null; groups: { model: string; phase: string; totals: IaTotals }[]; days: { day: string; total: number }[]; queriedAtUtc: string }
export interface IaFilters { from: string; to: string; module: string; provider: string; model: string }
export const iaLabels: Record<string, string> = { studio: 'Studio', orcamentos: 'Orçamentos', pesquisas: 'Pesquisas', cursor: 'Cursor', xai: 'xAI', openai: 'OpenAI', azure_openai: 'Azure OpenAI', navegador: 'Navegador', mock: 'Simulado', configurado: 'Configurado', incompleto: 'Configuração incompleta', desabilitado: 'Desabilitado', nao_implementado: 'Não implementado', legado: 'Legado', pendente: 'Pendentes', executando: 'Em execução', concluida: 'Concluídas', erro: 'Com erro', cancelada: 'Canceladas', aplicada: 'Aplicadas', classificacao: 'Classificação', analise: 'Análise' }
export function iaRange(days = 30, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const part = (name: string) => parts.find(p => p.type === name)!.value
  const to = `${part('year')}-${part('month')}-${part('day')}`
  const date = new Date(`${to}T12:00:00Z`); date.setUTCDate(date.getUTCDate() - days + 1)
  return { from: date.toISOString().slice(0, 10), to }
}
export function iaFilterQuery(filters: IaFilters) {
  const valid = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s
  const days = (Date.parse(filters.to) - Date.parse(filters.from)) / 86400000 + 1
  if (!valid(filters.from) || !valid(filters.to) || days < 1 || days > 366) throw new Error('Informe um período válido entre 1 e 366 dias.')
  return new URLSearchParams(Object.entries(filters).filter(([, value]) => !!value)).toString()
}

export const iaTestLabels: Record<string, string> = {
  validated: 'Verificação limitada validada', credential_rejected: 'Credencial rejeitada',
  model_denied: 'Acesso ao modelo negado', rate_limited: 'Limite de requisições',
  unavailable: 'Indisponível', inconclusive: 'Inconclusivo', not_configured: 'Não configurado', unsupported: 'Não suportado'
}
export interface IaIntegrationTest { status: string; message: string; checkedAtUtc: string | null; durationMs: number | null; scope: string; recordingStatus?: string }
// Display only known outcomes; never propagate raw provider/network errors into the page.
export function iaTestOutcome(value: IaIntegrationTest): IaIntegrationTest {
  const status = Object.hasOwn(iaTestLabels, value?.status) ? value.status : 'inconclusive'
  return { status, message: value?.message || 'Verificação sem mensagem disponível.',
    checkedAtUtc: value?.checkedAtUtc && Number.isFinite(Date.parse(value.checkedAtUtc)) ? value.checkedAtUtc : null,
    durationMs: typeof value?.durationMs === 'number' && Number.isFinite(value.durationMs) && value.durationMs >= 0 ? value.durationMs : null,
    scope: value?.scope || 'catalogo_autenticado', recordingStatus: value?.recordingStatus }
}

export interface IaCallFilters extends IaFilters { operation: string; tests: 'exclude' | 'include' | 'only' }
export interface IaMetric { total: number | null; samples: number }
export interface IaCurrency { currency: string; total: string | number; samples: number }
export interface IaCallTotals {
  attempts: number; succeeded: number; failed: number; cancelled: number
  inputTokens: IaMetric; outputTokens: IaMetric; totalTokens: IaMetric; cachedInputTokens: IaMetric
  reasoningTokens: IaMetric; audioInputTokens: IaMetric; audioOutputTokens: IaMetric
  averageDurationSeconds: number | null; durationSamples: number; costs: IaCurrency[]
}
export const iaVoiceOperationLabels: Record<string, string> = {
  'realtime-sessao': 'Conversação contínua',
  'realtime-resposta': 'Conversação contínua · Resposta',
  'realtime-conexao': 'Conversação contínua · Conexão',
  'realtime-tts': 'Responder por voz'
}
export interface IaVoiceConsumption {
  sessions: number; sessionSeconds: number; responses: number
  ttsAttempts: number; ttsSamples: number; ttsCharacters: number
  sessionEstimate: IaCurrency | null; ttsEstimate: IaCurrency | null
}
export interface IaCallReport {
  sourceStatus: string; message: string | null; period: { from: string; to: string }; timeZone: string; tests: string
  summary: IaCallTotals | null
  voice?: IaVoiceConsumption | null
  groups: { module: string; provider: string; model: string | null; requestedModel?: string | null; operation: string; isTest: boolean; day: string; totals: IaCallTotals }[]
  recording: { status: string; pending: number; quarantined: number; detectedGaps: number; gapCountComplete: boolean }
  queriedAtUtc: string
}
export function iaCallFilterQuery(filters: IaCallFilters) {
  if (!['exclude', 'include', 'only'].includes(filters.tests)) throw new Error('Selecione um filtro de testes válido.')
  return iaFilterQuery(filters)
}
export function iaMetricText(metric: IaMetric) {
  return metric.total === null || metric.samples === 0 ? 'Não informado pelo provedor' : metric.total.toLocaleString('pt-BR')
}
export function iaCostText(cost: IaCurrency) {
  // Preserve decimal precision from the API. Never convert decimal strings to Number.
  const value = String(cost.total)
  const match = /^(-?)(\d+)(?:\.(\d{1,12}))?$/.exec(value)
  if (!match) return `${cost.currency} ${value}`
  const integer = match[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const fraction = (match[3] || '').replace(/0+$/, '')
  return `${cost.currency} ${match[1]}${integer}${fraction ? ',' + fraction : ''}`
}

export type IaDimension = 'module' | 'provider' | 'model' | 'operation' | 'day'

// The API uses DECIMAL(28,12). Add integer units before formatting for display.
function costUnits(value: IaCurrency['total']) {
  const [whole, fraction = ''] = (typeof value === 'number' ? value.toFixed(12) : value).split('.')
  return BigInt(whole + fraction.padEnd(12, '0'))
}

export function iaCompare(groups: IaCallReport['groups'], dimension: IaDimension) {
  function createRow(name: string, requested: string | null) {
    return { name, requested, attempts: 0, succeeded: 0, failed: 0, cancelled: 0,
      tokens: { total: null, samples: 0 } as IaMetric, costs: new Map<string, IaCurrency>() }
  }
  const rows = new Map<string, ReturnType<typeof createRow>>()
  for (const group of groups) {
    const requested = dimension === 'model' ? group.requestedModel ?? null : null
    const name = group[dimension] ?? ''
    const key = JSON.stringify([name, requested])
    const row = rows.get(key) ?? createRow(name, requested)
    rows.set(key, row)
    const t = group.totals
    for (const field of ['attempts', 'succeeded', 'failed', 'cancelled'] as const) row[field] += t[field]
    if (dimension === 'day') continue
    if (t.totalTokens.samples && t.totalTokens.total !== null) {
      row.tokens.total = (row.tokens.total ?? 0) + t.totalTokens.total
      row.tokens.samples += t.totalTokens.samples
    }
    for (const cost of t.costs) {
      if (!cost.samples) continue
      const prior = row.costs.get(cost.currency)
      const units = costUnits(prior?.total ?? '0') + costUnits(cost.total)
      const digits = String(units).replace('-', '').padStart(13, '0')
      const total = (units < 0 ? '-' : '') + digits.slice(0, -12) + '.' + digits.slice(-12)
      row.costs.set(cost.currency, { currency: cost.currency, total, samples: (prior?.samples ?? 0) + cost.samples })
    }
  }
  return [...rows.values()].sort((a, b) => dimension === 'day' ? a.name.localeCompare(b.name) : b.attempts - a.attempts)
}
