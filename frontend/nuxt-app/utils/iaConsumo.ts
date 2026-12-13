export interface IaIntegration { id: string; module: string; purpose: string; provider: string; model: string | null; status: string; history: string; note: string }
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
