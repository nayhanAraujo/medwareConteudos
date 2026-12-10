<template>
  <div class="dashboard">
    <DsPageHeader standard title="Dashboard Principal" subtitle="Visão geral do MDW–SGC" icon="speedometer2" />
    <section class="inventory" :aria-busy="statsLoading">
      <h2 class="dash-section-title">Acervo atual</h2>
      <p v-if="statsLoading" class="sr-only" role="status">Carregando totais do acervo…</p>
      <div class="metric-grid">
        <DashboardMetricCard v-for="metric in dashboardMetrics" :key="metric.key" v-bind="metric"
          :value="stats?.unavailable?.includes(metric.key) ? null : stats?.[metric.key] ?? null" :loading="statsLoading" />
      </div>
      <div v-if="statsError || stats?.unavailable?.length" class="dash-state">
        <p role="alert">{{ statsError ? 'Não foi possível consultar o acervo.' : 'Alguns totais estão indisponíveis.' }}</p>
        <button type="button" class="dash-button" @click="loadStats">Tentar novamente</button>
      </div>
    </section>

    <div class="dashboard-analysis">
      <DashboardReferenciasChart :items="references" :loading="referencesLoading" :error="referencesError"
        @retry="loadReferences" />

      <section class="activity" aria-labelledby="dashboard-activity-title">
        <header class="activity-header">
          <div>
            <h2 id="dashboard-activity-title" class="dash-section-title">Atividade de scripts e painéis</h2>
            <p v-if="insights && !activityLoading" class="activity-total">
              <strong>{{ dashboardNumber.format(insights.total) }}</strong> {{ insights.total === 1 ? 'registro' : 'registros' }}
              <span v-if="variation !== null" :class="{ up: variation > 0, down: variation < 0 }">
                {{ variation > 0 ? '+' : '' }}{{ dashboardNumber.format(variation) }}% ante o período anterior
              </span>
            </p>
          </div>
          <div class="activity-filters">
            <DashboardDateRange v-model="period" />
            <select v-model="responsible" class="dash-button responsible" aria-label="Responsável"
              :disabled="activityLoading || !responsibles.length">
              <option value="">Todos os responsáveis</option>
              <option v-for="user in responsibles" :key="user.value" :value="user.value">{{ user.label }}</option>
            </select>
          </div>
        </header>
        <div v-if="activityLoading" class="dash-panel dash-state" role="status">Carregando atividades…</div>
        <div v-else-if="activityError" class="dash-panel dash-state">
          <p role="alert">Não foi possível consultar as atividades.</p>
          <button type="button" class="dash-button" @click="loadActivity">Tentar novamente</button>
        </div>
        <p v-else-if="insights && !insights.total" class="dash-panel dash-state" role="status">Nenhum registro no período selecionado.</p>
        <div v-else-if="insights" class="activity-grid">
          <div class="activity-charts">
            <section class="dash-panel dash-chart-panel">
              <h3 class="dash-chart-title">Registros por período</h3>
              <div class="activity-legend">
                <span v-for="item in trendDatasets" :key="item.label"><i :style="{ background: `var(${item.color})` }" />{{ item.label }}</span>
              </div>
              <div class="trend-chart"><DashboardChart kind="line" label="Registros de scripts e painéis ao longo do período"
                :labels="trendLabels" :datasets="trendDatasets" /></div>
              <details class="trend-data">
                <summary>Ver dados</summary>
                <div>
                  <table>
                    <thead><tr><th scope="col">Intervalo</th><th scope="col">Scripts</th><th scope="col">Painéis</th></tr></thead>
                    <tbody><tr v-for="point in insights.series" :key="point.label">
                      <th scope="row">{{ point.label }}</th><td>{{ dashboardNumber.format(point.scripts) }}</td><td>{{ dashboardNumber.format(point.paineis) }}</td>
                    </tr></tbody>
                  </table>
                </div>
              </details>
            </section>
            <section class="dash-panel dash-chart-panel">
              <h3 class="dash-chart-title">Registros por tipo</h3>
              <div class="distribution">
                <div class="donut-chart"><DashboardChart kind="doughnut" label="Distribuição de registros por tipo"
                  :labels="distributionLabels" :datasets="distributionDatasets" /></div>
                <ul class="distribution-legend">
                  <li v-for="item in activityTypes" :key="item.key">
                    <i :style="{ background: `var(${item.color})` }" /><span>{{ item.label }}</span>
                    <strong>{{ dashboardNumber.format(insights.distribution[item.key]) }}</strong>
                  </li>
                </ul>
              </div>
            </section>
          </div>
          <DashboardActivityFeed :items="insights.recent" />
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  activityTypes, dashboardMetrics, dashboardNumber, type DashboardActivityInsights,
  type DashboardPeriod, type DashboardReferenciasAnoItem, type DashboardStats
} from '~/composables/useDashboardInsights'

definePageMeta({ layout: 'default', dashboardWorkspace: true })

const api = useApi()
const base = '/api/web/dashboard'
const stats = ref<DashboardStats>()
const statsLoading = ref(true)
const statsError = ref(false)
const references = ref<DashboardReferenciasAnoItem[]>([])
const referencesLoading = ref(true)
const referencesError = ref(false)
const period = ref<DashboardPeriod>('30d')
const responsible = ref('')
const responsibles = ref<DashboardActivityInsights['responsaveis']>([])
const insights = ref<DashboardActivityInsights>()
const activityLoading = ref(true)
const activityError = ref(false)
let activityRequest: AbortController | undefined
let applyingResponse = false

const variation = computed(() => {
  const data = insights.value
  if (!data?.previousTotal) return null
  return Math.round(100 * (data.total - data.previousTotal) / data.previousTotal)
})
const trendLabels = computed(() => insights.value?.series.map(point => point.label) ?? [])
const trendDatasets = computed(() => [
  { label: 'Scripts', color: '--dash-blue', data: insights.value?.series.map(point => point.scripts) ?? [] },
  { label: 'Painéis', color: '--dash-teal', data: insights.value?.series.map(point => point.paineis) ?? [] }
])
const distributionLabels = activityTypes.map(item => item.label)
const distributionDatasets = computed(() => [{
  label: 'Registros',
  color: activityTypes.map(item => item.color),
  data: activityTypes.map(item => insights.value?.distribution[item.key] ?? 0)
}])

async function loadStats() {
  statsLoading.value = true
  statsError.value = false
  try {
    stats.value = (await api.get<{ data: DashboardStats }>(`${base}/stats`)).data
  }
  catch {
    stats.value = undefined
    statsError.value = true
  }
  finally {
    statsLoading.value = false
  }
}

async function loadReferences() {
  referencesLoading.value = true
  referencesError.value = false
  try {
    references.value = (await api.get<{ data: DashboardReferenciasAnoItem[] }>(`${base}/referencias-por-ano`)).data
  }
  catch {
    referencesError.value = true
  }
  finally {
    referencesLoading.value = false
  }
}

async function loadActivity() {
  activityRequest?.abort()
  const request = new AbortController()
  activityRequest = request
  activityLoading.value = true
  activityError.value = false
  const query = new URLSearchParams({ period: period.value })
  if (responsible.value) query.set('responsavel', responsible.value)
  try {
    const { data } = await api.request<{ data: DashboardActivityInsights }>(`${base}/activity-insights?${query}`, { signal: request.signal })
    if (request.signal.aborted) return
    insights.value = data
    responsibles.value = data.responsaveis
    applyingResponse = true
    responsible.value = data.responsavel ?? ''
    applyingResponse = false
  }
  catch {
    if (!request.signal.aborted) {
      insights.value = undefined
      activityError.value = true
    }
  }
  finally {
    if (!request.signal.aborted) activityLoading.value = false
  }
}

watch([period, responsible], () => {
  if (!applyingResponse) void loadActivity()
}, { flush: 'sync' })
onMounted(() => {
  void loadStats()
  void loadReferences()
  void loadActivity()
})
onBeforeUnmount(() => activityRequest?.abort())
</script>

<style scoped>
.dashboard { min-width: 0; }
.inventory, .dashboard-analysis { max-width: 104rem; margin-inline: auto; }
.activity-header, .activity-filters { display: flex; align-items: center; gap: .7rem; min-width: 0; }
.inventory, .dashboard-analysis { margin-top: 1rem; }
.dash-section-title { font-size: .96rem; font-weight: 700; margin: 0 0 .55rem; }
.metric-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: .6rem; }
.dashboard-analysis, .activity-grid, .activity-charts { display: grid; min-width: 0; gap: .7rem; }
.dashboard-analysis { align-items: start; }
.activity { min-width: 0; }
.activity-header { justify-content: space-between; align-items: start; flex-wrap: wrap; margin-bottom: .65rem; }
.activity-header h2 { margin: 0; }
.activity-filters { flex-wrap: wrap; }
.activity-total { margin: .2rem 0 0; color: var(--dash-muted); font-size: .78rem; }
.activity-total strong { color: var(--dash-text); }
.activity-total span { display: inline-block; margin-left: .35rem; }
.activity-total .up { color: var(--dash-positive); }
.activity-total .down { color: var(--dash-negative); }
.responsible { max-width: 12.5rem; }
.activity-legend, .distribution-legend { font-size: .72rem; color: var(--dash-muted); }
.activity-legend { display: flex; gap: .65rem; margin-top: .35rem; }
.activity-legend span, .distribution-legend li { display: flex; gap: .35rem; align-items: center; }
.activity-legend i, .distribution-legend i { display: inline-block; flex: 0 0 .52rem; width: .52rem; height: .52rem; border-radius: 50%; }
.trend-chart { height: 8.2rem; }
.trend-data { color: var(--dash-muted); font-size: .72rem; }
.trend-data summary { cursor: pointer; align-content: center; width: fit-content; min-width: 44px; min-height: 44px; }
.trend-data > div { max-height: 9rem; overflow: auto; }
.trend-data table { width: 100%; margin-top: .25rem; }
.trend-data td, .trend-data th { border-top: 1px solid var(--dash-border); padding: .18rem; text-align: left; }
.distribution { display: grid; grid-template-columns: minmax(0, 1fr); align-items: center; gap: .45rem; }
.donut-chart { height: 6rem; }
.distribution-legend { display: grid; list-style: none; margin: 0; padding: 0; gap: .28rem; }
.distribution-legend strong { margin-left: auto; color: var(--dash-text); }
@media (min-width: 360px) { .metric-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (min-width: 411px) { .distribution { grid-template-columns: minmax(3.75rem, .72fr) minmax(0, 1fr); } }
@media (min-width: 660px) { .metric-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } .activity-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
@media (min-width: 1000px) { .metric-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
@media (min-width: 1280px) {
  .dashboard-analysis { grid-template-columns: minmax(0, .93fr) minmax(0, 1.07fr); }
  .dashboard-analysis:has(.activity-grid) > .references { grid-area: 2 / 1; align-self: stretch; }
  .activity:has(.activity-grid) { display: grid; grid-area: 1 / 2 / span 2; grid-template-rows: subgrid; }
  .activity:has(.activity-grid) .activity-header { margin-bottom: 0; }
  .activity-grid { grid-template-columns: minmax(0, .95fr) minmax(0, 1.05fr); }
  .activity-charts:not(:has(details[open])) { grid-auto-rows: 1fr; }
  .activity-charts > section { display: flex; flex-direction: column; }
  .distribution { flex: 1; }
  .donut-chart { height: 8.2rem; }
}
</style>
