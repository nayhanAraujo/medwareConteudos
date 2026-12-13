<template>
  <div class="ia-page">
    <DsPageHeader title="IA e Consumo" subtitle="Integrações configuradas e histórico agregado de Orçamentos." icon="cpu" standard :show-user-info="false" />
    <template v-if="auth.isAdmin">
      <section class="ia-panel" aria-labelledby="inventory-heading">
        <div class="ia-heading"><h2 id="inventory-heading">Provedores e modelos</h2><DsButton size="sm" variant="secondary" icon="arrow-clockwise" aria-label="Atualizar inventário" :disabled="inventoryLoading" @click="loadInventory">Atualizar inventário</DsButton></div>
        <p>Configuração local da API. Credenciais e conectividade não são testadas nos provedores.</p>
        <DsAlert v-if="inventoryError" variant="error">{{ inventoryError }}</DsAlert>
        <p v-if="inventoryLoading" role="status">Carregando integrações...</p>
        <div v-else-if="!inventoryError" class="ia-inventory">
          <article v-for="item in inventory" :key="item.id" class="ia-integration">
            <div class="ia-heading"><h3>{{ item.purpose }}</h3><DsBadge :variant="item.status === 'configurado' ? 'success' : 'neutral'">{{ label(item.status) }}</DsBadge></div>
            <p>{{ label(item.module) }} · {{ label(item.provider) }}</p>
            <dl><dt>{{ item.provider === 'azure_openai' ? 'Deployment' : 'Modelo' }}</dt><dd>{{ item.model || 'Não informado' }}</dd></dl>
            <p class="ia-note">{{ item.note }}</p>
            <p class="ia-history">{{ item.history === 'orcamentos' ? 'Histórico agregado disponível em Orçamentos' : 'Histórico não disponível' }}</p>
          </article>
        </div>
      </section>
      <section class="ia-panel" aria-labelledby="usage-heading" :aria-busy="loading">
        <div class="ia-heading"><h2 id="usage-heading">Histórico agregado</h2><span class="ia-note">Fuso: Brasília (America/Sao_Paulo)</span></div>
        <p>Somente análises persistidas de Orçamentos. Os totais representam registros de análise, não requisições faturadas. Demais módulos: Histórico não disponível.</p>
        <form class="ia-filters" @submit.prevent="loadUsage">
          <DsInput id="ia-from" v-model="filters.from" label="De (inclusive)" type="date" required />
          <DsInput id="ia-to" v-model="filters.to" label="Até (inclusive)" type="date" required />
          <DsSelect id="ia-module" v-model="filters.module" label="Módulo"><option value="">Todos</option><option v-for="value in ['orcamentos', 'studio', 'pesquisas']" :key="value" :value="value">{{ label(value) }}</option></DsSelect>
          <DsSelect id="ia-provider" v-model="filters.provider" label="Provedor"><option value="">Todos</option><option v-for="value in ['cursor', 'xai', 'openai', 'azure_openai', 'navegador', 'mock']" :key="value" :value="value">{{ label(value) }}</option></DsSelect>
          <DsSelect id="ia-model" v-model="filters.model" label="Modelo histórico"><option value="">Todos</option><option v-for="model in modelOptions" :key="model" :value="model">{{ model }}</option></DsSelect>
          <div class="ia-filter-actions"><DsButton type="submit" icon="funnel" aria-label="Aplicar filtros" :loading="loading">Aplicar filtros</DsButton></div>
          <div class="ia-presets"><span>Período:</span><DsButton v-for="days in [7, 30, 90]" :key="days" size="sm" variant="secondary" :disabled="loading" @click="preset(days)">{{ days }} dias</DsButton></div>
        </form>
        <DsAlert v-if="error" variant="error" class="my-4">{{ error }}</DsAlert>
        <p v-if="loading" role="status" aria-live="polite">Consultando histórico...</p>
        <template v-else-if="usage && !error">
          <p class="ia-note">Consulta: {{ dateOnly(usage.period.from) }} a {{ dateOnly(usage.period.to) }} · {{ appliedDescription }} · Atualizado em {{ dateTime(usage.queriedAtUtc) }}</p>
          <DsAlert v-if="usage.sourceStatus !== 'disponivel'" :variant="usage.sourceStatus === 'erro' ? 'error' : 'info'">{{ usage.message || 'Histórico não disponível' }}</DsAlert>
          <template v-else-if="usage.summary">
            <div class="ia-stats">
              <article><span>Análises registradas</span><strong>{{ number(usage.summary.total) }}</strong></article>
              <article><span>Tempo médio de processamento</span><strong>{{ duration(usage.summary.averageProcessingSeconds) }}</strong><small>{{ number(usage.summary.timedAnalyses) }} concluídas/aplicadas com duração válida</small></article>
              <article><span>Tokens</span><strong>Não registrados</strong></article>
              <article><span>Custos</span><strong>Não registrados</strong></article>
            </div>
            <p class="ia-note">Última criação no período: {{ dateTime(usage.summary.lastCreatedAtUtc) }}. Duração não inclui espera na fila nem representa cobrança.</p>
            <div class="ia-statuses"><span v-for="(count, state) in usage.summary.statuses" :key="state">{{ label(String(state)) }}: <b>{{ number(count) }}</b></span></div>
            <p v-if="!usage.summary.total" class="ia-empty" role="status">Nenhuma análise registrada para esses filtros.</p>
            <template v-else>
              <h3>Por modelo e etapa · Cursor / Orçamentos</h3>
              <div class="ia-scroll" tabindex="0" role="region" aria-label="Resumo por modelo e etapa">
                <table><caption class="sr-only">Contagens no status atual e tempo médio por modelo e etapa</caption><thead><tr><th scope="col">Modelo / etapa</th><th scope="col">Total</th><th v-for="state in states" :key="state" scope="col">{{ label(state) }}</th><th scope="col">Tempo médio</th></tr></thead>
                  <tbody><tr v-for="group in usage.groups" :key="`${group.model}-${group.phase}`"><th scope="row">{{ group.model }}<small>{{ label(group.phase) }}</small></th><td>{{ number(group.totals.total) }}</td><td v-for="state in states" :key="state">{{ number(group.totals.statuses[state] || 0) }}</td><td>{{ duration(group.totals.averageProcessingSeconds) }}<small>Amostra: {{ group.totals.timedAnalyses }}</small></td></tr></tbody>
                </table>
              </div>
              <h3 class="mt-5">Análises criadas por dia</h3>
              <p class="ia-note">Situação atual dos registros, agrupados pela data de criação; não é um histórico de transições de status.</p>
              <div class="ia-trend" tabindex="0" role="region" aria-label="Evolução diária das análises">
                <div v-for="day in usage.days" :key="day.day" class="ia-day"><time :datetime="day.day">{{ dateOnly(day.day) }}</time><div class="ia-track" aria-hidden="true"><div :style="{ width: `${day.total / maxDay * 100}%` }" /></div><span>{{ number(day.total) }}</span></div>
              </div>
            </template>
          </template>
        </template>
      </section>
      <p class="ia-note">Tokens e custos não são registrados nas integrações atuais. Este painel não produz estimativas e não exibe execuções individuais.</p>
    </template>
    <DsAlert v-else variant="error">Disponível apenas para administradores.</DsAlert>
  </div>
</template>

<script setup lang="ts">
import { iaRange, iaFilterQuery, iaLabels, type IaIntegration, type IaUsage, type IaFilters } from '~/utils/iaConsumo'
definePageMeta({ layout: 'default', middleware: 'admin', compactWorkspace: true, themedContent: true })
useHead({ title: 'IA e Consumo' })
const auth = useAuthStore(), api = useApi()
const inventory = ref<IaIntegration[]>([]), inventoryError = ref(''), inventoryLoading = ref(false)
const usage = ref<IaUsage | null>(null), error = ref(''), loading = ref(false)
const filters = reactive<IaFilters>({ ...iaRange(), module: '', provider: '', model: '' })
const applied = ref<IaFilters>({ ...filters })
const states = ['pendente', 'executando', 'concluida', 'erro', 'cancelada', 'aplicada']
const label = (s: string) => iaLabels[s] || s
const number = (n: number) => n.toLocaleString('pt-BR')
const dateOnly = (s: string) => s.split('-').reverse().join('/')
const dateTime = (s: string | null) => s ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(s)) : '—'
const duration = (n: number | null) => n === null ? 'Sem amostra' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s`
const maxDay = computed(() => Math.max(1, ...(usage.value?.days.map(d => d.total) || [])))
const modelOptions = computed(() => [...new Set([...(usage.value?.models || []), ...(filters.model ? [filters.model] : [])])])
const appliedDescription = computed(() => [applied.value.module ? label(applied.value.module) : 'Todos os módulos', applied.value.provider ? label(applied.value.provider) : 'Todos os provedores', applied.value.model || 'Todos os modelos'].join(' · '))
let usageEpoch = 0, inventoryEpoch = 0
async function loadInventory() {
  if (!auth.isAdmin) return
  const epoch = ++inventoryEpoch; inventoryLoading.value = true; inventoryError.value = ''
  try { const response = await api.get<{ data: IaIntegration[] }>('/api/web/ia/integracoes'); if (epoch === inventoryEpoch) inventory.value = response.data }
  catch { if (epoch === inventoryEpoch) inventoryError.value = 'Não foi possível carregar o inventário. Tente atualizar novamente.' }
  finally { if (epoch === inventoryEpoch) inventoryLoading.value = false }
}
async function loadUsage() {
  if (!auth.isAdmin) return
  let query: string
  try { query = iaFilterQuery(filters) } catch (e) { error.value = (e as Error).message; return }
  const snapshot = { ...filters }, epoch = ++usageEpoch; loading.value = true; error.value = ''; usage.value = null
  try { const response = await api.get<{ data: IaUsage }>(`/api/web/ia/consumo?${query}`); if (epoch === usageEpoch) { usage.value = response.data; applied.value = snapshot } }
  catch { if (epoch === usageEpoch) error.value = 'Não foi possível consultar o histórico. Tente aplicar os filtros novamente.' }
  finally { if (epoch === usageEpoch) loading.value = false }
}
function preset(days: number) { Object.assign(filters, iaRange(days)); loadUsage() }
onMounted(() => { loadInventory(); loadUsage() })
onBeforeUnmount(() => { usageEpoch++; inventoryEpoch++ })
</script>

<style scoped>
.ia-page { color: var(--color-ds-text); min-width: 0; }
/* Important utilities in Bootstrap's base layer take precedence over unlayered rules. */
@layer base {
.ia-page :deep(input), .ia-page :deep(select) { background-color: var(--color-ds-surface) !important; color: var(--color-ds-text) !important; }
.ia-page :deep(button) { background-color: var(--dash-button, var(--color-ds-surface)) !important; color: var(--color-ds-text) !important; }
.ia-page :deep(button[type="submit"]) { background-color: var(--color-ds-primary) !important; color: var(--color-ds-page) !important; }
}
.ia-page :deep(input), .ia-page :deep(select) { border-color: var(--color-ds-border); border-radius: 8px; min-height: 44px; }
.ia-page :deep(button) { border-radius: 8px; min-height: 44px; box-shadow: none; border: 1px solid var(--color-ds-border); }
.ia-page :deep(button:focus-visible), .ia-page :deep(input:focus-visible), .ia-page :deep(select:focus-visible) { outline: 2px solid var(--color-ds-primary); outline-offset: 2px; }
.ia-panel { background: var(--color-ds-surface); border: 1px solid var(--color-ds-border); border-radius: 8px; padding: 16px; margin-bottom: 20px; min-width: 0; }
.ia-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
h2 { font-size: 1.125rem; margin: 0; font-weight: 600; } h3 { font-size: 1rem; font-weight: 600; margin: 0; }
p { font-size: .875rem; margin-bottom: 12px; } .ia-note, .ia-history, dt, .ia-stats span, small { color: var(--color-ds-text-secondary); font-size: .8125rem; }
.ia-inventory { display: grid; gap: 12px; } .ia-integration { padding: 16px; border: 1px solid var(--color-ds-border); border-radius: 8px; overflow-wrap: anywhere; }
.ia-integration .ia-heading { align-items: start; } dl { margin-bottom: 12px; } dd { margin: 0; font-size: .875rem; font-weight: 600; } .ia-history { margin-bottom: 0; }
.ia-filters { display: grid; gap: 12px; padding-block: 16px; border-bottom: 1px solid var(--color-ds-border); margin-bottom: 16px; }
.ia-filter-actions { display: flex; align-items: end; } .ia-presets { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: .8125rem; }
.ia-stats { display: grid; gap: 12px; margin-block: 16px; } .ia-stats article { border: 1px solid var(--color-ds-border); border-radius: 8px; padding: 16px; } .ia-stats strong { display: block; font-size: 1.25rem; margin-top: 8px; } small { display: block; margin-top: 4px; font-weight: 400; }
.ia-statuses { display: flex; flex-wrap: wrap; gap: 10px 20px; padding-block: 12px 20px; font-size: .875rem; } .ia-empty { padding: 32px 0; text-align: center; }
.ia-scroll { overflow-x: auto; max-width: 100%; margin-top: 12px; } table { width: 100%; font-size: .8125rem; text-align: left; border-collapse: collapse; } th, td { padding: 12px; border-bottom: 1px solid var(--color-ds-border); white-space: nowrap; } th { font-weight: 600; }
.ia-trend { max-height: 320px; overflow-y: auto; padding: 8px 4px; } .ia-day { display: grid; grid-template-columns: 80px minmax(20px, 1fr) 40px; align-items: center; gap: 10px; margin-bottom: 8px; font-size: .75rem; } .ia-day span { text-align: right; } .ia-track { height: 12px; border-radius: 4px; background: var(--dash-button, var(--color-ds-surface)); } .ia-track div { height: 100%; background: var(--color-ds-primary); border-radius: 4px; }
:is(.ia-scroll, .ia-trend):focus-visible { outline: 2px solid var(--color-ds-primary); outline-offset: 2px; }
@media(min-width:640px) { .ia-inventory, .ia-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } .ia-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media(min-width:1200px) { .ia-panel { padding: 24px; } .ia-inventory { grid-template-columns: repeat(3, minmax(0, 1fr)); } .ia-stats { grid-template-columns: repeat(4, minmax(0, 1fr)); } .ia-filters { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
</style>
