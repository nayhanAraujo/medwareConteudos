<template>
  <div class="ia-page">
    <DsPageHeader title="IA e Consumo" subtitle="Integrações, chamadas registradas e histórico de análises de Orçamentos." icon="cpu" standard :show-user-info="false" />
    <template v-if="auth.isAdmin">
      <nav aria-label="Visões de IA" class="ia-presets views">
        <DsButton v-for="(name,i) in ['Consumo','Integrações e testes','Análises de Orçamentos']" :key="name" variant="secondary" :aria-pressed="tab === i" @click="tab = i">{{ name }}</DsButton>
      </nav>
      <section v-show="tab === 0" class="ia-panel" aria-labelledby="calls-heading" :aria-busy="callsLoading">
        <div class="ia-heading"><h2 id="calls-heading">Chamadas registradas</h2><span class="ia-note">Datas inclusivas em Brasília</span></div>
        <form class="ia-filters" @submit.prevent="loadCalls">
          <div class="ia-presets">
            <DsButton v-for="days in [7,30,90]" :key="days" type="button" variant="secondary" size="sm" :aria-pressed="callFilters.from === iaRange(days).from && callFilters.to === iaRange(days).to" @click="Object.assign(callFilters, iaRange(days))">{{ days }} dias</DsButton>
          </div>
          <DsInput id="ia-calls-from" v-model="callFilters.from" label="De" type="date" required />
          <DsInput id="ia-calls-to" v-model="callFilters.to" label="Até" type="date" required />
          <DsSelect id="ia-calls-module" v-model="callFilters.module" label="Módulo"><option value="">Todos</option><option v-for="value in ['orcamentos', 'studio', 'pesquisas']" :key="value" :value="value">{{ label(value) }}</option></DsSelect>
          <DsSelect id="ia-calls-provider" v-model="callFilters.provider" label="Provedor"><option value="">Todos</option><option v-for="value in ['cursor', 'xai', 'openai', 'azure_openai', 'navegador', 'mock']" :key="value" :value="value">{{ label(value) }}</option></DsSelect>
          <div class="ia-presets">
            <DsButton type="button" variant="secondary" icon="sliders" :aria-expanded="advanced" aria-controls="ia-extra" @click="advanced = !advanced">Mais filtros{{ extraCount ? ' (' + extraCount + ')' : '' }}</DsButton>
            <DsButton type="submit" icon="funnel" :loading="callsLoading">Aplicar</DsButton>
            <DsButton type="button" variant="secondary" :disabled="callsLoading" @click="clearCalls">Limpar</DsButton>
          </div>
          <div v-show="advanced" id="ia-extra">
          <DsInput id="ia-calls-model" v-model="callFilters.model" label="Modelo solicitado ou retornado" placeholder="Todos os modelos" />
          <DsInput id="ia-calls-operation" v-model="callFilters.operation" label="Operação" placeholder="Todas as operações" />
          <div class="ia-presets" role="group" aria-label="Filtros de voz do Studio">
            <DsButton v-for="operation in ['realtime-sessao', 'realtime-tts']" :key="operation" type="button" variant="secondary" size="sm"
              :aria-pressed="callFilters.operation === operation" @click="selectVoiceOperation(operation)">{{ label(operation) }}</DsButton>
          </div>
          <DsSelect id="ia-calls-tests" v-model="callFilters.tests" label="Tipo de uso"><option value="exclude">Uso dos módulos (excluir testes de conexão)</option><option value="include">Uso dos módulos e testes de conexão</option><option value="only">Somente testes de conexão</option></DsSelect>
          </div>
        </form>
        <DsAlert v-if="callsError" variant="error">{{ callsError }}</DsAlert>
        <p v-if="callsLoading" role="status">Consultando chamadas...</p>
        <template v-else-if="calls && !callsError">
          <p class="ia-note">Consulta: {{ dateOnly(calls.period.from) }} a {{ dateOnly(calls.period.to) }} · {{ callDescription }} · Atualizado em {{ dateTime(calls.queriedAtUtc) }}</p>
          <DsAlert v-if="calls.sourceStatus !== 'disponivel'" :variant="calls.sourceStatus === 'erro' ? 'error' : 'info'">{{ calls.message || 'Registro de chamadas não disponível.' }}</DsAlert>
          <DsAlert v-if="calls.recording.status !== 'disponivel' || calls.recording.pending || calls.recording.quarantined || calls.recording.detectedGaps" variant="warning">Cobertura de registro pode estar incompleta. Pendentes: {{ number(calls.recording.pending) }} · Em quarentena: {{ number(calls.recording.quarantined) }} · Lacunas detectadas: {{ number(calls.recording.detectedGaps) }}{{ calls.recording.gapCountComplete ? '' : ' (contagem parcial)' }}.</DsAlert>
          <template v-if="calls.sourceStatus === 'disponivel' && calls.summary">
            <div class="ia-stats ia-call-stats">
              <article><span>Tentativas registradas</span><strong>{{ number(calls.summary.attempts) }}</strong>
                <small>{{ number(calls.summary.succeeded) }} com sucesso · {{ number(calls.summary.cancelled) }} canceladas</small>
              </article>
              <article><span>Taxa de falhas</span><strong>{{ failureRate }}</strong>
                <small>{{ number(calls.summary.failed) }} falhas em {{ number(calls.summary.attempts) }} tentativas</small>
              </article>
              <article><span>Tokens totais</span><strong>{{ iaMetricText(calls.summary.totalTokens) }}</strong>
                <small>{{ coverage(calls.summary.totalTokens.samples, calls.summary.attempts) }}</small>
              </article>
              <article><span>Custo informado pelo provedor</span>
                <strong v-if="!calls.summary.costs.length">Não informado pelo provedor</strong>
                <div v-for="cost in calls.summary.costs" :key="cost.currency">
                  <strong>{{ iaCostText(cost) }}</strong><small>{{ coverage(cost.samples, calls.summary.attempts) }}</small>
                </div>
              </article>
            </div>
            <section v-if="voiceRows.length" aria-labelledby="ia-voice-heading">
              <div class="ia-heading"><h3 id="ia-voice-heading">Voz do Studio</h3></div>
              <p class="ia-note">As estimativas usam as tarifas públicas da xAI e ficam fora dos totais informados pelo provedor.</p>
              <div class="ia-scroll" tabindex="0" role="region" aria-label="Consumo de voz do Studio">
                <table>
                  <thead><tr><th scope="col">Operação</th><th scope="col">Uso registrado</th><th scope="col">Custo estimado</th><th scope="col">Custo informado</th></tr></thead>
                  <tbody>
                    <tr v-for="row in voiceRows" :key="row.operation">
                      <th scope="row">{{ label(row.operation) }}</th>
                      <td>{{ row.usage }}<small>{{ row.detail }}</small></td>
                      <td>{{ row.estimate ? iaCostText(row.estimate) : 'Sem dados para estimar' }}<small>{{ row.rate }}</small></td>
                      <td>
                        <span v-if="!row.costs.length">Não informado pelo provedor</span>
                        <div v-for="cost in row.costs" :key="cost.currency">{{ iaCostText(cost) }}</div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
            <p v-if="!calls.summary.attempts && !voiceRows.length" class="ia-empty" role="status">Nenhuma chamada registrada para esses filtros.</p>
            <template v-if="calls.summary.attempts">
              <details>
                <summary>Detalhamento de tokens</summary>
                <p>Valores informados pelo provedor. As categorias podem se sobrepor. Dados ausentes não entram nos totais de tokens e custos.</p>
                <div v-for="metric in tokenMetrics" :key="metric.key" class="metric">
                  <span>{{ metric.label }}</span><b>{{ iaMetricText(calls.summary[metric.key]) }}</b>
                  <small>Cobertura: {{ number(calls.summary[metric.key].samples) }} de {{ number(calls.summary.attempts) }}</small>
                </div>
              </details>
              <div class="ia-heading">
                <h3>Tentativas por dia</h3>
                <DsButton variant="secondary" size="sm" @click="dailyTable = !dailyTable">{{ dailyTable ? 'Ver gráfico' : 'Ver tabela' }}</DsButton>
              </div>
              <div v-if="dailyTable" class="ia-scroll ia-trend" tabindex="0" role="region" aria-label="Dados diários">
                <table><thead><tr><th>Dia</th><th>Sucesso</th><th>Falhas</th><th>Canceladas</th><th>Total</th></tr></thead>
                  <tbody><tr v-for="d in daily" :key="d.name"><th scope="row">{{ dateOnly(d.name) }}</th><td>{{ number(d.succeeded) }}</td><td>{{ number(d.failed) }}</td><td>{{ number(d.cancelled) }}</td><td>{{ number(d.attempts) }}</td></tr></tbody>
                </table>
              </div>
              <template v-else>
                <div class="legend"><span>Sucesso</span><span>Falhas</span><span>Canceladas</span></div>
                <div class="ia-trend" tabindex="0" role="region" aria-label="Dias com registros">
                  <div v-for="d in daily" :key="d.name" class="ia-day" :title="dayText(d)">
                    <time>{{ dateOnly(d.name) }}</time>
                    <div class="bars" role="img" :aria-label="dayText(d)">
                      <i v-for="(count,i) in [d.succeeded,d.failed,d.cancelled]" :key="i" :style="{width: count / peak * 100 + '%'}" />
                    </div>
                    <span>{{ number(d.attempts) }}</span>
                  </div>
                </div>
              </template>
              <p class="ia-note">Duração média de {{ duration(calls.summary.averageDurationSeconds) }} · {{ number(calls.summary.durationSamples) }} amostras</p>
              <div class="ia-heading">
                <h3>Comparação</h3>
                <DsSelect id="ia-dimension" v-model="dimension" label="Agrupar por">
                  <option value="module">Módulo</option><option value="provider">Provedor</option><option value="model">Modelo</option><option value="operation">Operação</option>
                </DsSelect>
              </div>
              <div class="ia-scroll" tabindex="0" role="region" aria-label="Comparação de consumo">
                <table><thead><tr><th>{{ comparisonLabels[dimension] }}</th><th>Tentativas</th><th>Falhas</th><th>Tokens totais</th><th>Custo informado</th></tr></thead>
                  <tbody><tr v-for="(row,index) in comparison" :key="index">
                    <th scope="row"><template v-if="dimension === 'model'">Solicitado: {{ row.requested || 'Não informado' }}<small>Retornado: {{ row.name || 'Não informado' }}</small></template><template v-else>{{ label(row.name) }}</template></th>
                    <td>{{ number(row.attempts) }}</td><td>{{ number(row.failed) }}</td>
                    <td>{{ iaMetricText(row.tokens) }}<small>{{ coverage(row.tokens.samples,row.attempts) }}</small></td>
                    <td><span v-if="!row.costs.size">Não informado pelo provedor</span>
                      <div v-for="cost in Array.from(row.costs.values())" :key="cost.currency">{{ iaCostText(cost) }}<small>{{ coverage(cost.samples,row.attempts) }}</small></div>
                    </td>
                  </tr></tbody>
                </table>
              </div>
            </template>
          </template>
        </template>
      </section>
      <section v-show="tab === 1" class="ia-panel" aria-labelledby="inventory-heading">
        <div class="ia-heading"><h2 id="inventory-heading">Provedores e modelos</h2><DsButton size="sm" variant="secondary" icon="arrow-clockwise" aria-label="Atualizar inventário" :disabled="inventoryLoading" @click="loadInventory">Atualizar inventário</DsButton></div>
        <details><summary>O que o teste verifica?</summary><p>Configuração local da API. As verificações são manuais, limitadas ao catálogo autenticado e não enviam prompts pagos nem comprovam geração, transcrição ou voz em tempo real.</p></details>
        <DsAlert v-if="inventoryError" variant="error">{{ inventoryError }}</DsAlert>
        <p v-if="inventoryLoading" role="status">Carregando integrações...</p>
        <div v-else-if="!inventoryError" class="ia-inventory">
          <article v-for="item in inventory" :key="item.id" class="ia-integration">
            <div class="ia-heading"><h3>{{ item.purpose }}</h3><DsBadge :variant="item.status === 'configurado' ? 'success' : 'neutral'">{{ label(item.status) }}</DsBadge></div>
            <p>{{ label(item.module) }} · {{ label(item.provider) }}</p>
            <dl><dt>{{ item.provider === 'azure_openai' ? 'Deployment' : 'Modelo' }}</dt><dd>{{ item.model || 'Não informado' }}</dd></dl>
            <DsButton size="sm" variant="secondary" icon="plug" :aria-label="`Testar conexão: ${item.purpose}`" :disabled="!item.canTest || !!activeTest" :loading="activeTest === item.id" :aria-busy="activeTest === item.id" @click="testIntegration(item)">{{ activeTest === item.id ? 'Verificando...' : 'Testar conexão' }}</DsButton>
            <details><summary>Sobre a integração</summary><p>{{ item.note }}</p><p class="ia-note">{{ item.testNote || (item.canTest ? 'Verificação de metadados, sem geração de conteúdo.' : 'Teste indisponível para esta integração.') }}</p></details>
            <div v-if="testResults[item.id]" class="ia-test-result" role="status" aria-live="polite">
              <strong>{{ iaTestLabels[testResults[item.id]!.status] }}</strong>
              <p>{{ testResults[item.id]!.message }}</p>
              <p class="ia-note">Escopo: {{ testResults[item.id]!.scope === 'catalogo_autenticado' ? 'Catálogo autenticado' : 'Verificação limitada' }} · {{ dateTime(testResults[item.id]!.checkedAtUtc) }} · {{ testResults[item.id]!.durationMs === null ? 'Duração não informada' : `${number(testResults[item.id]!.durationMs!)} ms` }}</p>
              <DsAlert v-if="testResults[item.id]!.recordingStatus && !['persisted', 'spooled'].includes(testResults[item.id]!.recordingStatus!)" variant="warning">Não foi possível assegurar o registro deste teste no consumo.</DsAlert>
              <p v-else-if="testResults[item.id]!.recordingStatus === 'spooled'" class="ia-note">Registro do teste aguardando persistência.</p>
            </div>
            <p class="ia-history">{{ item.usageHistory === 'chamadas' ? 'Chamadas registradas após a ativação da coleta' : 'Histórico de chamadas não disponível' }}</p>
            <p v-if="item.history === 'orcamentos'" class="ia-history">Histórico de análises disponível em Orçamentos</p>
          </article>
        </div>
      </section>
      <section v-show="tab === 2" class="ia-panel" aria-labelledby="usage-heading" :aria-busy="loading">
        <div class="ia-heading"><h2 id="usage-heading">Análises de Orçamentos</h2><span class="ia-note">Fuso: Brasília (America/Sao_Paulo)</span></div>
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
      <p v-show="tab === 2" class="ia-note">O histórico de análises de Orçamentos não registra tokens ou custos. As chamadas mostram apenas metadados agregados informados pelo provedor, sem execuções individuais.</p>
    </template>
    <DsAlert v-else variant="error">Disponível apenas para administradores.</DsAlert>
  </div>
</template>

<script setup lang="ts">
import { iaCompare, iaRange, iaFilterQuery, iaLabels, iaTestLabels, iaTestOutcome, iaCallFilterQuery, iaMetricText, iaCostText, iaVoiceOperationLabels, type IaCallFilters, type IaCallReport, type IaIntegrationTest, type IaIntegration, type IaUsage, type IaFilters } from '~/utils/iaConsumo'
definePageMeta({ layout: 'default', middleware: 'admin', compactWorkspace: true, themedContent: true })
useHead({ title: 'IA e Consumo' })
const auth = useAuthStore(), api = useApi()
const inventory = ref<IaIntegration[]>([]), inventoryError = ref(''), inventoryLoading = ref(false)
const calls = ref<IaCallReport | null>(null), callsError = ref(''), callsLoading = ref(false)
const callFilters = reactive<IaCallFilters>({ ...iaRange(), module: '', provider: '', model: '', operation: '', tests: 'exclude' })
const tab = ref(0)
const advanced = ref(false)
const dailyTable = ref(false)
const comparisonLabels = { module: 'Módulo', provider: 'Provedor', model: 'Modelo', operation: 'Operação' }
const dimension = ref<keyof typeof comparisonLabels>('module')
const extraCount = computed(() => [callFilters.model.trim(), callFilters.operation.trim(), callFilters.tests !== 'exclude'].filter(Boolean).length)
const comparison = computed(() => iaCompare(calls.value?.groups ?? [], dimension.value))
const daily = computed(() => iaCompare(calls.value?.groups ?? [], 'day'))
const peak = computed(() => Math.max(1, ...daily.value.map(d => d.attempts)))
const dayText = (d: ReturnType<typeof iaCompare>[number]) =>
  `${d.succeeded} com sucesso, ${d.failed} falhas, ${d.cancelled} canceladas`
const failureRate = computed(() => {
  const t = calls.value?.summary
  return t?.attempts ? (t.failed / t.attempts).toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 2 }) : 'Sem dados'
})
function coverage(samples: number, total: number) {
  return `Informado em ${number(samples)} de ${number(total)} chamadas`
}
function clearCalls() {
  Object.assign(callFilters, iaRange(), { module: '', provider: '', model: '', operation: '', tests: 'exclude' })
  advanced.value = false
  loadCalls()
}
function selectVoiceOperation(operation: string) {
  callFilters.module = 'studio'
  callFilters.provider = 'xai'
  callFilters.operation = operation
}
const appliedCalls = ref<IaCallFilters>({ ...callFilters })
const testFilterLabels = { exclude: 'Uso dos módulos (excluir testes de conexão)', include: 'Uso dos módulos e testes de conexão', only: 'Somente testes de conexão' }
const callDescription = computed(() => [appliedCalls.value.module ? label(appliedCalls.value.module) : 'Todos os módulos', appliedCalls.value.provider ? label(appliedCalls.value.provider) : 'Todos os provedores', appliedCalls.value.model || 'Todos os modelos', appliedCalls.value.operation ? label(appliedCalls.value.operation) : 'Todas as operações', testFilterLabels[appliedCalls.value.tests]].join(' · '))
const tokenMetrics = [
  { key: 'inputTokens', label: 'Tokens de entrada' }, { key: 'outputTokens', label: 'Tokens de saída' }, { key: 'totalTokens', label: 'Tokens totais' },
  { key: 'cachedInputTokens', label: 'Tokens de entrada em cache' }, { key: 'reasoningTokens', label: 'Tokens de raciocínio' },
  { key: 'audioInputTokens', label: 'Tokens de áudio de entrada' }, { key: 'audioOutputTokens', label: 'Tokens de áudio de saída' }
] as const
const activeTest = ref(''), testResults = reactive<Record<string, IaIntegrationTest>>({})
let testEpoch = 0
const usage = ref<IaUsage | null>(null), error = ref(''), loading = ref(false)
const filters = reactive<IaFilters>({ ...iaRange(), module: '', provider: '', model: '' })
const applied = ref<IaFilters>({ ...filters })
const states = ['pendente', 'executando', 'concluida', 'erro', 'cancelada', 'aplicada']
const label = (s: string) => iaLabels[s] || iaVoiceOperationLabels[s] || s
const number = (n: number) => n.toLocaleString('pt-BR')
const dateOnly = (s: string) => s.split('-').reverse().join('/')
const dateTime = (s: string | null) => s ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(s)) : '—'
const duration = (n: number | null) => n === null ? 'Sem amostra' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s`
function connectionDuration(seconds: number) {
  const rounded = Math.round(seconds)
  if (rounded < 60) return duration(seconds)
  const minutes = Math.floor(rounded / 60)
  return rounded % 60 ? `${number(minutes)} min ${rounded % 60} s` : `${number(minutes)} min`
}
const voiceRows = computed(() => {
  const report = calls.value
  const voice = report?.voice
  if (!report || !voice) return []
  const voiceGroups = report.groups.filter(group => group.module === 'studio' && group.provider === 'xai')
  const costsFor = (operations: string[]) => Array.from(iaCompare(voiceGroups.filter(
    group => operations.includes(group.operation)), 'provider')[0]?.costs.values() ?? [])
  const rows = []
  const realtimeCosts = costsFor(['realtime-conexao', 'realtime-resposta'])
  if (voice.sessions || voice.responses || voiceGroups.some(group => group.operation === 'realtime-conexao')) rows.push({
    operation: 'realtime-sessao',
    usage: voice.sessions ? `${number(voice.sessions)} ${voice.sessions === 1 ? 'sessão' : 'sessões'} · ${connectionDuration(voice.sessionSeconds)}` : 'Duração de sessão indisponível',
    detail: `${number(voice.responses)} respostas registradas`,
    estimate: voice.sessionEstimate,
    rate: 'US$ 0,08 por minuto de conexão',
    costs: realtimeCosts
  })
  if (voice.ttsAttempts) rows.push({
    operation: 'realtime-tts',
    usage: voice.ttsSamples ? `${number(voice.ttsCharacters)} caracteres` : 'Total de caracteres indisponível',
    detail: `${number(voice.ttsSamples)} de ${number(voice.ttsAttempts)} chamadas com caracteres usados na estimativa`,
    estimate: voice.ttsEstimate,
    rate: 'US$ 15 por milhão de caracteres',
    costs: costsFor(['realtime-tts'])
  })
  return rows
})
const maxDay = computed(() => Math.max(1, ...(usage.value?.days.map(d => d.total) || [])))
const modelOptions = computed(() => [...new Set([...(usage.value?.models || []), ...(filters.model ? [filters.model] : [])])])
const appliedDescription = computed(() => [applied.value.module ? label(applied.value.module) : 'Todos os módulos', applied.value.provider ? label(applied.value.provider) : 'Todos os provedores', applied.value.model || 'Todos os modelos'].join(' · '))
let usageEpoch = 0, inventoryEpoch = 0, callsEpoch = 0
async function loadCalls() {
  if (!auth.isAdmin) return
  let query: string
  try { query = iaCallFilterQuery(callFilters) } catch (e) { callsError.value = (e as Error).message; return }
  const snapshot = { ...callFilters }, epoch = ++callsEpoch
  callsLoading.value = true; callsError.value = ''; calls.value = null
  try {
    const response = await api.get<{ data: IaCallReport }>(`/api/web/ia/chamadas?${query}`)
    if (epoch === callsEpoch) { calls.value = response.data; appliedCalls.value = snapshot }
  } catch { if (epoch === callsEpoch) callsError.value = 'Não foi possível consultar as chamadas. Tente novamente.' }
  finally { if (epoch === callsEpoch) callsLoading.value = false }
}
async function testIntegration(item: IaIntegration) {
  if (!auth.isAdmin || !item.canTest || activeTest.value) return
  const epoch = ++testEpoch
  activeTest.value = item.id
  delete testResults[item.id]
  try {
    const response = await api.post<{ data: IaIntegrationTest }>(`/api/web/ia/integracoes/${encodeURIComponent(item.id)}/teste`, {})
    if (epoch === testEpoch) testResults[item.id] = iaTestOutcome(response.data)
  } catch {
    if (epoch === testEpoch) testResults[item.id] = { status: 'inconclusive', message: 'Não foi possível concluir a verificação. Tente novamente.', checkedAtUtc: null, durationMs: null, scope: 'Verificação de metadados' }
  } finally { if (epoch === testEpoch) activeTest.value = '' }
}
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
onMounted(() => { loadInventory(); loadUsage(); loadCalls() })
onBeforeUnmount(() => { usageEpoch++; inventoryEpoch++; testEpoch++; callsEpoch++ })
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
.ia-test-result { margin-block: 12px; padding: 12px; border: 1px solid var(--color-ds-border); border-radius: 8px; }
.ia-filters { display: grid; gap: 12px; padding-block: 16px; border-bottom: 1px solid var(--color-ds-border); margin-bottom: 16px; }
.ia-filter-actions { display: flex; align-items: end; } .ia-presets { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: .8125rem; }
.ia-stats { display: grid; gap: 12px; margin-block: 16px; } .ia-stats article { border: 1px solid var(--color-ds-border); border-radius: 8px; padding: 16px; } .ia-stats strong { overflow-wrap: anywhere; display: block; font-size: 1.25rem; margin-top: 8px; } small { display: block; margin-top: 4px; font-weight: 400; }
.ia-statuses { display: flex; flex-wrap: wrap; gap: 10px 20px; padding-block: 12px 20px; font-size: .875rem; } .ia-empty { padding: 32px 0; text-align: center; }
.ia-scroll { overflow-x: auto; max-width: 100%; margin-top: 12px; } table { width: 100%; font-size: .8125rem; text-align: left; border-collapse: collapse; } th, td { padding: 12px; border-bottom: 1px solid var(--color-ds-border); white-space: nowrap; } th { font-weight: 600; }
.ia-trend { max-height: 320px; overflow-y: auto; padding: 8px 4px; } .ia-day { display: grid; grid-template-columns: 80px minmax(20px, 1fr) 40px; align-items: center; gap: 10px; margin-bottom: 8px; font-size: .75rem; } .ia-day span { text-align: right; } .ia-track { height: 12px; border-radius: 4px; background: var(--dash-button, var(--color-ds-surface)); } .ia-track div { height: 100%; background: var(--color-ds-primary); border-radius: 4px; }
:is(.ia-scroll, .ia-trend):focus-visible { outline: 2px solid var(--color-ds-primary); outline-offset: 2px; }
@media(min-width:640px) { .ia-inventory, .ia-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } .ia-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media(min-width:1200px) { .ia-panel { padding: 24px; } .ia-inventory { grid-template-columns: repeat(3, minmax(0, 1fr)); } .ia-stats { grid-template-columns: repeat(4, minmax(0, 1fr)); } .ia-filters { grid-template-columns: repeat(3, minmax(0, 1fr)); } }

.views { margin-bottom: 16px; }
.ia-page :deep(button[aria-pressed=true]) { border-color: var(--color-ds-primary); box-shadow: inset 0 -3px var(--color-ds-primary); }
#ia-extra { display:grid; grid-column:1/-1; grid-template-columns: repeat(auto-fit,minmax(min(100%,220px),1fr)); gap:12px; }
details { border-block-start:1px solid var(--color-ds-border); margin:12px 0; }
summary { cursor:pointer; padding:12px 0; font-size:.875rem; font-weight:600; }
summary:focus-visible { outline:2px solid var(--color-ds-primary); }
.metric,.legend { display:flex; align-items:center; flex-wrap:wrap; gap:6px 16px; font-size:.8125rem; padding:6px 0; }
.metric { justify-content:space-between; }
.metric span { flex:1 1 180px; }
.bars { display:flex; height:14px; border-radius:3px; overflow:hidden; }
.legend span::before { content:''; display:inline-block; width:10px; height:10px; margin-right:6px; border-radius:2px; }
.bars i,.legend span::before { background:var(--color-ds-primary); }
.bars i:nth-child(2),.legend span:nth-child(2)::before { background:var(--color-ds-danger,#dc4848); }
.bars i:last-child,.legend span:last-child::before { background:var(--color-ds-text-secondary); }
.ia-note { overflow-wrap:anywhere; }
.ia-page { font-variant-numeric:tabular-nums; }
.ia-call-stats article { background:var(--color-ds-page); min-width:0; }
@media(min-width:1200px) { [aria-labelledby=calls-heading] .ia-filters { grid-template-columns:repeat(4,minmax(0,1fr)); } }
@media(max-width:639px) { .views :deep(button) { flex:1 1 100%; } .ia-filters { grid-template-columns:minmax(0,1fr); } }
</style>
