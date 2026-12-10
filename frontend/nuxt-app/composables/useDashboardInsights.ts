export type DashboardPeriod = 'hoje' | 'ontem' | '7d' | '30d'

export const dashboardMetrics = [
  { key: 'variaveis', label: 'Variáveis', icon: 'braces-asterisk', color: '--dash-blue' },
  { key: 'referencias', label: 'Referências', icon: 'journal-medical', color: '--dash-cyan' },
  { key: 'formulas', label: 'Fórmulas', icon: 'calculator', color: '--dash-green' },
  { key: 'scripts', label: 'Scripts', icon: 'code-square', color: '--dash-indigo' },
  { key: 'pacotes', label: 'Pacotes de conteúdo', icon: 'box-seam', color: '--dash-plum' },
  { key: 'relatorios', label: 'Relatórios', icon: 'file-earmark-bar-graph', color: '--dash-orange' },
  { key: 'paineis', label: 'Painéis', icon: 'bar-chart', color: '--dash-violet' },
  { key: 'modelosMensagens', label: 'Modelos de mensagens', icon: 'chat-square-heart', color: '--dash-rose' },
  { key: 'impressos', label: 'Impressos', icon: 'printer', color: '--dash-slate' },
  { key: 'usuarios', label: 'Usuários', icon: 'people', color: '--dash-teal' }
] as const

type MetricKey = (typeof dashboardMetrics)[number]['key']
export type DashboardStats = Record<MetricKey, number> & { unavailable?: MetricKey[] }

export const activityTypes = [
  { key: 'versoesScripts', label: 'Novas versões de scripts', icon: 'layers', color: '--dash-blue' },
  { key: 'alteracoesScripts', label: 'Alterações de scripts', icon: 'code-square', color: '--dash-violet' },
  { key: 'alteracoesPaineis', label: 'Alterações de painéis', icon: 'bar-chart', color: '--dash-teal' }
] as const

type ActivityKind = (typeof activityTypes)[number]['key']
export interface DashboardActivityItem {
  at: string
  user: string
  entity: string
  action: string
  kind: ActivityKind
}

export interface DashboardActivityInsights {
  responsaveis: { value: string; label: string }[]
  responsavel: string | null
  series: { label: string; scripts: number; paineis: number }[]
  distribution: Record<ActivityKind, number>
  total: number
  previousTotal: number
  recent: DashboardActivityItem[]
}

export interface DashboardReferenciasAnoItem {
  year: string
  total: number
}

export const dashboardNumber = new Intl.NumberFormat('pt-BR')
