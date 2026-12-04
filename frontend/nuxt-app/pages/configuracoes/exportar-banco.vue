<template>
  <div>
    <DsPageHeader
      title="Exportar banco de dados"
      icon="database-down"
    >
      <template #actions>
        <DsButton variant="secondary" size="sm" icon="arrow-left" to="/biblioteca">Voltar</DsButton>
      </template>
    </DsPageHeader>

    <DsPageShell>
      <DsAlert v-if="!canAccess" variant="error">
        Você não possui permissão para exportar banco de dados.
      </DsAlert>

      <div v-else class="space-y-6">
        <DsAlert v-if="error" variant="error">{{ error }}</DsAlert>

        <section class="rounded-2xl border border-gray-200 bg-white/80 p-5 space-y-4">
          <h2 class="font-semibold text-lg">Conexão Firebird</h2>

          <div class="grid gap-4 md:grid-cols-2">
            <label class="grid gap-1 text-sm font-medium">
              Modo
              <select v-model="modo" :disabled="busy || exportando" class="rounded-lg border p-2">
                <option value="conector">Conector Windows</option>
                <option value="direto">Conexão direta (localhost da API)</option>
              </select>
            </label>
            <label v-if="modo === 'conector'" class="grid gap-1 text-sm font-medium">
              Conector
              <select v-model="fonteId" :disabled="busy || exportando" class="rounded-lg border p-2">
                <option :value="null">Selecione um conector vinculado</option>
                <option v-for="fonte in fontes" :key="fonte.id" :value="fonte.id">{{ fonte.nome }} · Cliente {{ fonte.cliente }}</option>
              </select>
            </label>
            <label v-else class="grid gap-1 text-sm font-medium">
              Fonte local
              <select v-model="fonteDireta" :disabled="busy || exportando" class="rounded-lg border p-2">
                <option :value="null">Selecione uma fonte localhost</option>
                <option v-for="(fonte, index) in fontesDiretas" :key="index" :value="fonte">{{ fonte.nome }} · {{ fonte.host }}:{{ fonte.port }}</option>
              </select>
            </label>
          </div>

          <DsAlert v-if="modo === 'conector' && fontesCarregadas && !fontes.length" variant="info">
            {{ conectorHabilitado ? 'Nenhum conector ativado foi vinculado à sua conta.' : 'O conector Windows está desabilitado neste ambiente.' }}
          </DsAlert>
          <DsAlert v-if="modo === 'direto' && fontesCarregadas && !fontesDiretas.length" variant="info">
            Nenhuma fonte localhost foi habilitada na configuração da API.
          </DsAlert>
          <ExportacaoConectoresAdmin v-if="auth.isAdmin && conectorHabilitado" @alterado="carregarFontes" />
          <div class="flex flex-wrap gap-2">
            <DsButton :disabled="busy || exportando || (modo === 'conector' ? !fonteId : !fonteDireta)" icon="plug" @click="carregarCatalogo">
              {{ busy ? 'Conectando...' : 'Conectar e listar tabelas' }}
            </DsButton>
          </div>

          <DsAlert v-if="summary" variant="success">
            Conectado: {{ summary }}
          </DsAlert>
        </section>

        <section class="rounded-2xl border border-gray-200 bg-white/80 p-5 space-y-4">
          <h2 class="font-semibold text-lg">Escopo da exportação</h2>

          <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <p class="block text-sm font-medium text-ds-text mb-1.5">Escopo</p>
              <div class="flex flex-col gap-2">
                <label class="inline-flex items-center gap-2 text-sm">
                  <input v-model="escopo" type="radio" value="geral" class="accent-black">
                  Geral (Tabelas Padrões)
                </label>
                <label class="inline-flex items-center gap-2 text-sm">
                  <input
                    v-model="escopo"
                    type="radio"
                    value="medico"
                    class="accent-black"
                    :disabled="catalogoCarregado && !medicoDisponivel"
                  >
                  Por Médico (Tabelas Padrões por Médico)
                </label>
              </div>
            </div>

            <div>
              <p class="block text-sm font-medium text-ds-text mb-1.5">Tipo de exportação</p>
              <div class="flex flex-col gap-2">
                <label class="inline-flex items-center gap-2 text-sm">
                  <input v-model="formatoExportacao" type="radio" value="csv" class="accent-black">
                  CSV
                </label>
                <label class="inline-flex items-center gap-2 text-sm">
                  <input v-model="formatoExportacao" type="radio" value="json" class="accent-black">
                  JSON
                </label>
              </div>
            </div>

            <div>
              <p class="block text-sm font-medium text-ds-text mb-1.5">PDF</p>
              <label class="inline-flex items-center gap-2 text-sm text-gray-500">
                <input v-model="gerarPdfLaudos" type="checkbox" class="accent-black rounded" disabled>
                Gerar PDF dos laudos (próxima etapa)
              </label>
            </div>
          </div>

          <DsAlert v-if="catalogoCarregado && !medicoDisponivel" variant="warning">
            Este banco não possui a tabela <code>MEDICO</code> com os campos esperados. Use o escopo Geral (Tabelas Padrões).
          </DsAlert>

          <div
            v-if="escopo === 'medico'"
            class="relative"
            @focusout="fecharMedicoSeSaiu"
          >
            <label class="block text-sm font-medium text-ds-text mb-1.5" for="exportar-banco-medico">
              Médico
            </label>
            <div class="relative">
              <i class="bi bi-search absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" aria-hidden="true" />
              <input
                id="exportar-banco-medico"
                type="text"
                class="w-full rounded-2xl border border-gray-200 bg-white py-3 pl-10 pr-3 text-sm outline-none focus:border-gray-400 disabled:bg-gray-50 disabled:text-gray-400"
                role="combobox"
                autocomplete="off"
                :disabled="!medicos.length"
                :value="medicoAberto ? medicoQuery : medicoSelecionadoLabel"
                :placeholder="medicos.length ? 'Digite o nome do médico' : 'Conecte ao banco para carregar os médicos'"
                :aria-expanded="medicoAberto"
                aria-autocomplete="list"
                aria-controls="exportar-banco-medico-list"
                :aria-activedescendant="medicoAberto && medicosFiltrados[medicoHighlight] ? `exportar-banco-medico-${medicosFiltrados[medicoHighlight]!.codigo}` : undefined"
                @focus="abrirMedico"
                @input="onMedicoInput"
                @keydown.down.prevent="moverMedico(1)"
                @keydown.up.prevent="moverMedico(-1)"
                @keydown.enter.prevent="escolherMedicoDestacado"
                @keydown.esc.stop="medicoAberto = false"
              >
            </div>
            <ul
              v-if="medicoAberto && medicos.length"
              id="exportar-banco-medico-list"
              role="listbox"
              aria-label="Médicos"
              class="absolute z-40 mt-1 max-h-72 w-full overflow-auto rounded-2xl border border-gray-200 bg-white p-1 shadow-lg"
            >
              <li
                v-for="(medico, index) in medicosFiltrados"
                :id="`exportar-banco-medico-${medico.codigo}`"
                :key="medico.codigo"
                role="option"
                class="cursor-pointer rounded-xl px-3 py-2 text-sm"
                :class="medicoHighlight === index || String(medico.codigo) === codMedico ? 'bg-gray-100' : 'hover:bg-gray-50'"
                :aria-selected="String(medico.codigo) === codMedico"
                @mousedown.prevent="escolherMedico(medico)"
                @mousemove="medicoHighlight = index"
              >
                <span class="font-medium">{{ medico.nome || `Médico #${medico.codigo}` }}</span>
                <span class="ml-2 text-xs text-gray-500">{{ medico.codigo }}</span>
              </li>
              <li v-if="!medicosFiltrados.length" class="px-3 py-2 text-sm text-gray-500" role="presentation">
                Nenhum médico encontrado
              </li>
            </ul>
          </div>
        </section>

        <section class="rounded-2xl border border-gray-200 bg-white/80 p-5 space-y-4">
          <div>
            <h2 class="font-semibold text-lg">Tabelas</h2>
            <p v-if="tabelasDisponiveis.length" class="text-sm text-gray-500">
              {{ selecionadas.length }}/{{ tabelasDisponiveis.length }} selecionada(s)
              <span v-if="escopo === 'medico'"> · somente tabelas padrão</span>
            </p>
          </div>

          <DsSearchInput
            v-if="tabelasDisponiveis.length"
            v-model="filtroTabela"
            placeholder="Filtrar tabelas"
          />

          <div
            v-if="tabelasDisponiveis.length"
            class="rounded-2xl border border-blue-100 bg-blue-50/50 p-4"
          >
            <div class="flex flex-wrap items-center justify-between gap-3">
              <label class="inline-flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  class="rounded accent-black"
                  :checked="todasSelecionadas"
                  :disabled="!tabelasFiltradas.length"
                  @change="alternarTodasFiltradas"
                >
                Selecionar todos
              </label>
              <DsButton
                v-if="escopo === 'geral'"
                size="sm"
                variant="secondary"
                :disabled="!tabelasDisponiveis.length"
                @click="selecionarPadroes"
              >
                Marcar padrões
              </DsButton>
            </div>
          </div>

          <DsAlert v-if="catalogoCarregado && !tabelas.length" variant="warning">
            Nenhuma tabela de usuário encontrada neste banco.
          </DsAlert>
          <DsAlert v-else-if="catalogoCarregado && !tabelasFiltradas.length" variant="info">
            Nenhuma tabela corresponde ao filtro informado.
          </DsAlert>

          <div
            v-else-if="tabelasFiltradas.length"
            class="max-h-[28rem] overflow-auto rounded-2xl border border-gray-200 divide-y divide-gray-100"
          >
            <label
              v-for="tabela in tabelasFiltradas"
              :key="tabela.nome"
              class="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-gray-50 cursor-pointer"
            >
              <input
                v-model="selecionadas"
                type="checkbox"
                class="accent-black"
                :value="tabela.nome"
                :disabled="exportando"
              >
              <span class="font-mono">{{ tabela.nome }}</span>
            </label>
          </div>

          <div v-if="catalogoCarregado" class="flex flex-wrap items-center gap-2 pt-2">
            <DsButton
              icon="download"
              :disabled="busy || exportando || !selecionadas.length"
              @click="onExportarClick"
            >
              {{ exportando ? 'Exportando...' : 'Exportar' }}
            </DsButton>
            <DsButton
              v-if="exportando"
              variant="secondary"
              @click="cancelarExportacao"
            >
              Cancelar
            </DsButton>
          </div>

          <DsAlert v-if="erroExportacao" variant="error">
            {{ erroExportacao }}
          </DsAlert>
          <DsAlert v-if="progressoExportacao" variant="info">
            {{ progressoExportacao }}
          </DsAlert>
          <DsAlert v-if="resumoExportacao" variant="success">
            {{ resumoExportacao }}
          </DsAlert>
        </section>
      </div>
    </DsPageShell>
  </div>
</template>

<script setup lang="ts">
definePageMeta({ layout: 'default' })

interface TableItem { nome: string }
interface MedicoItem { codigo: number; nome: string }
interface CatalogoResult {
  summary: string
  tabelas: TableItem[]
  medicoDisponivel: boolean
  medicos: MedicoItem[]
}
interface ApiEnvelope<T> { success: boolean; data: T }

const TABELAS_PADRAO = [
  'AGENDA',
  'AGENDAMENTO',
  'MEDICO',
  'LAUDO',
  'HISTORICOLAUDO',
  'OPERADORA',
  'PLANOOPERADORA',
  'PACIENTE',
  'PROCEDIMENTO',
  'STATUSAGENDAMENTO'
] as const
const TABELAS_MEDICO = TABELAS_PADRAO.filter(tabela => tabela !== 'AGENDA')

const auth = useAuthStore()
const api = useApi()
const canAccess = computed(() => auth.isAdmin || auth.can('configuracoes', 'exportar_banco'))

const busy = ref(false)
const exportando = ref(false)
const error = ref('')
const summary = ref('')
const catalogoCarregado = ref(false)
const tabelas = ref<TableItem[]>([])
const medicos = ref<MedicoItem[]>([])
const medicoDisponivel = ref(false)
const selecionadas = ref<string[]>([])
const filtroTabela = ref('')
const escopo = ref<'geral' | 'medico'>('geral')
const formatoExportacao = ref<'csv' | 'json'>('csv')
const gerarPdfLaudos = ref(false)
const codMedico = ref('')
const progressoExportacao = ref('')
const resumoExportacao = ref('')
const erroExportacao = ref('')
let exportAbort: AbortController | null = null
let catalogoAbort: AbortController | null = null

const medicoAberto = ref(false)
const medicoQuery = ref('')
const medicoHighlight = ref(0)

interface FonteConector { id: number; nome: string; cliente: number }
interface FonteDireta { nome: string; host: string; port: number; database: string }
interface EstadoPedido {
  id: number
  estado: string
  tabelasConcluidas: number
  erro?: string
  catalogo?: CatalogoResult
}
const baseExportacao = '/api/web/exportar-banco'
const baseConector = baseExportacao + '/conector'
const modo = ref<'conector' | 'direto'>('conector')
const fonteId = ref<number | null>(null)
const fonteDireta = ref<FonteDireta | null>(null)
const fontes = ref<FonteConector[]>([])
const fontesDiretas = ref<FonteDireta[]>([])
const fontesCarregadas = ref(false)
const conectorHabilitado = ref(false)
const ordemPadrao = new Map<string, number>(TABELAS_PADRAO.map((nome, index) => [nome, index]))
const errosPedido: Record<string, string> = {
  conexao: 'O conector não conseguiu acessar o Firebird. Confira a configuração local.',
  validacao: 'O conector recusou as tabelas ou o escopo escolhido.',
  limite: 'O pedido ultrapassou 100 MiB. Selecione menos tabelas.',
  upload: 'O portal rejeitou o arquivo recebido.',
  conector_interrompido: 'O conector ficou indisponível durante a exportação.'
}

async function carregarFontes() {
  try {
    const [remoto, direto] = await Promise.all([
      api.get<ApiEnvelope<{ habilitado: boolean; fontes: FonteConector[] }>>(baseConector + '/fontes'),
      api.get<ApiEnvelope<FonteDireta[]>>(baseExportacao + '/direto/fontes')
    ])
    fontes.value = remoto.data.fontes
    fontesDiretas.value = direto.data
    conectorHabilitado.value = remoto.data.habilitado
    if (!fonteId.value || !fontes.value.some(fonte => fonte.id === fonteId.value))
      fonteId.value = fontes.value[0]?.id ?? null
    if (!fonteDireta.value)
      fonteDireta.value = fontesDiretas.value[0] ?? null
    if (!fontesCarregadas.value && !fontes.value.length && fontesDiretas.value.length)
      modo.value = 'direto'
    fontesCarregadas.value = true
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : 'Não foi possível listar as fontes.'
  }
}

onMounted(() => { if (canAccess.value) void carregarFontes() })
onBeforeUnmount(() => { exportAbort?.abort(); catalogoAbort?.abort() })

watch([modo, fonteId, fonteDireta], () => {
  catalogoAbort?.abort()
  exportAbort?.abort()
  summary.value = ''
  catalogoCarregado.value = false
  tabelas.value = []
  selecionadas.value = []
  medicos.value = []
  medicoDisponivel.value = false
  codMedico.value = ''
  medicoQuery.value = ''
})

async function pedirAoConector(payload: object, abort: AbortController, progresso?: (estado: EstadoPedido) => void) {
  const fonte = fonteId.value
  if (fonte === null) throw new Error('Selecione um conector.')
  const criado = await api.post<ApiEnvelope<{ id: number }>>(baseConector + '/fontes/' + fonte + '/pedidos', payload)
  const path = baseConector + '/pedidos/' + criado.data.id
  try {
    while (true) {
      if (abort.signal.aborted) throw new DOMException('Cancelado', 'AbortError')
      const { data } = await api.request<ApiEnvelope<EstadoPedido>>(path, { signal: abort.signal })
      progresso?.(data)
      if (data.estado === 'concluido') return data
      if (data.estado === 'falha') throw new Error(errosPedido[data.erro ?? ''] ?? 'Não foi possível concluir o pedido.')
      if (data.estado === 'cancelado') throw new DOMException('Cancelado', 'AbortError')
      if (data.estado === 'expirado') throw new Error('O pedido expirou. Confira se o conector está online.')
      await aguardar(1500)
    }
  } catch (caught) {
    if (abort.signal.aborted) {
      try { await api.del(path) } catch { /* O pedido pode já ter terminado. */ }
    }
    throw caught
  }
}
const norm = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

const tabelasDisponiveis = computed(() => {
  if (escopo.value !== 'medico')
    return tabelas.value
  const nomes = new Set(nomesTabelasPadraoDisponiveis().map(nome => nome.toUpperCase()))
  return tabelas.value.filter(item => nomes.has(item.nome.toUpperCase()))
})

const tabelasFiltradas = computed(() => {
  const termo = filtroTabela.value.trim().toLowerCase()
  const selecionadasSet = new Set(selecionadas.value.map(nome => nome.toUpperCase()))
  const base = tabelasDisponiveis.value
  const filtradas = termo
    ? base.filter(item => item.nome.toLowerCase().includes(termo))
    : [...base]

  return filtradas.sort((a, b) => {
    const aSel = selecionadasSet.has(a.nome.toUpperCase())
    const bSel = selecionadasSet.has(b.nome.toUpperCase())
    if (aSel !== bSel) return aSel ? -1 : 1

    const aPadrao = ordemPadrao.get(a.nome.toUpperCase())
    const bPadrao = ordemPadrao.get(b.nome.toUpperCase())
    if (aPadrao !== undefined || bPadrao !== undefined) {
      if (aPadrao === undefined) return 1
      if (bPadrao === undefined) return -1
      return aPadrao - bPadrao
    }

    return a.nome.localeCompare(b.nome, 'pt-BR')
  })
})

const medicosFiltrados = computed(() => {
  const termo = norm(medicoQuery.value)
  if (!termo) return medicos.value
  return medicos.value.filter(item =>
    norm(`${item.nome} ${item.codigo}`).includes(termo))
})

const medicoSelecionadoLabel = computed(() => {
  const medico = medicos.value.find(item => String(item.codigo) === codMedico.value)
  if (!medico) return ''
  return `${medico.nome || `Médico #${medico.codigo}`} (${medico.codigo})`
})

const todasSelecionadas = computed(() =>
  tabelasFiltradas.value.length > 0
  && tabelasFiltradas.value.every(item => selecionadas.value.includes(item.nome)))

watch(escopo, value => {
  if (value === 'geral') {
    codMedico.value = ''
    medicoQuery.value = ''
    medicoAberto.value = false
    garantirTabelasPadraoMarcadas()
    return
  }

  // Por médico: lista e seleção restritas às tabelas padrão.
  filtroTabela.value = ''
  selecionarPadroes()
})

function abrirMedico() {
  medicoAberto.value = true
  medicoQuery.value = ''
  medicoHighlight.value = 0
}

function onMedicoInput(event: Event) {
  medicoQuery.value = (event.target as HTMLInputElement).value
  medicoAberto.value = true
  medicoHighlight.value = 0
  if (codMedico.value) codMedico.value = ''
}

function moverMedico(delta: number) {
  if (!medicoAberto.value) {
    abrirMedico()
    return
  }
  const max = Math.max(0, medicosFiltrados.value.length - 1)
  medicoHighlight.value = Math.max(0, Math.min(max, medicoHighlight.value + delta))
  nextTick(() => {
    const item = medicosFiltrados.value[medicoHighlight.value]
    if (!item) return
    document.getElementById(`exportar-banco-medico-${item.codigo}`)?.scrollIntoView({ block: 'nearest' })
  })
}

function escolherMedico(medico: MedicoItem) {
  codMedico.value = String(medico.codigo)
  medicoQuery.value = ''
  medicoAberto.value = false
}

function escolherMedicoDestacado() {
  const medico = medicosFiltrados.value[medicoHighlight.value]
  if (medicoAberto.value && medico) escolherMedico(medico)
}

function fecharMedicoSeSaiu(event: FocusEvent) {
  const root = event.currentTarget as HTMLElement
  if (!root.contains(event.relatedTarget as Node)) medicoAberto.value = false
}

async function carregarCatalogo() {
  error.value = ''
  summary.value = ''
  busy.value = true
  const abort = new AbortController()
  catalogoAbort = abort
  try {
    const data = modo.value === 'conector'
      ? (await pedirAoConector({ tipo: 'catalogo' }, abort)).catalogo
      : (await api.request<ApiEnvelope<CatalogoResult>>(baseExportacao + '/catalogo', {
          method: 'POST', body: JSON.stringify(fonteDireta.value), signal: abort.signal
        })).data
    if (!data || abort.signal.aborted) return
    summary.value = modo.value === 'conector' ? 'Conector Windows' : data.summary
    tabelas.value = data.tabelas || []
    medicos.value = data.medicos || []
    medicoDisponivel.value = !!data.medicoDisponivel
    const existentes = new Set(tabelas.value.map(item => item.nome.toUpperCase()))
    selecionadas.value = (escopo.value === 'medico' ? TABELAS_MEDICO : TABELAS_PADRAO).filter(nome => existentes.has(nome))
      .map(nome => tabelas.value.find(item => item.nome.toUpperCase() === nome)!.nome)
    filtroTabela.value = ''
    catalogoCarregado.value = true
    if (!medicoDisponivel.value && escopo.value === 'medico') escopo.value = 'geral'
    if (codMedico.value && !medicos.value.some(item => String(item.codigo) === codMedico.value))
      codMedico.value = ''
  } catch (caught) {
    catalogoCarregado.value = false
    tabelas.value = []
    medicos.value = []
    medicoDisponivel.value = false
    selecionadas.value = []
    if (!abort.signal.aborted)
      error.value = caught instanceof Error ? caught.message : 'Não foi possível listar o catálogo.'
  } finally {
    catalogoAbort = null
    busy.value = false
  }
}
function alternarTodasFiltradas(event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  const nomes = tabelasFiltradas.value.map(item => item.nome)
  if (checked) {
    selecionadas.value = [...new Set([...selecionadas.value, ...nomes])]
    return
  }
  const remover = new Set(nomes)
  selecionadas.value = selecionadas.value.filter(nome => !remover.has(nome))
}

function nomesTabelasPadraoDisponiveis() {
  const existentes = new Set(tabelas.value.map(item => item.nome.toUpperCase()))
  return (escopo.value === 'medico' ? TABELAS_MEDICO : TABELAS_PADRAO)
    .filter(nome => existentes.has(nome))
    .map(nome => tabelas.value.find(item => item.nome.toUpperCase() === nome)!.nome)
}

function selecionarPadroes() {
  selecionadas.value = nomesTabelasPadraoDisponiveis()
}

function garantirTabelasPadraoMarcadas() {
  const padroes = nomesTabelasPadraoDisponiveis()
  if (!padroes.length) return
  const marcadas = new Set(selecionadas.value.map(nome => nome.toUpperCase()))
  const faltando = padroes.filter(nome => !marcadas.has(nome.toUpperCase()))
  if (faltando.length)
    selecionadas.value = [...selecionadas.value, ...faltando]
}

function cancelarExportacao() {
  exportAbort?.abort()
}

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>
}

function dataHoraArquivo(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
    String(date.getHours()).padStart(2, '0'),
    String(date.getMinutes()).padStart(2, '0'),
    String(date.getSeconds()).padStart(2, '0')
  ].join('')
}

function nomeArquivoExportacao(tabela: string, formato: 'csv' | 'json', dataHora: string) {
  const extensao = formato === 'json' ? 'json' : 'csv'
  return `${tabela.toUpperCase()}_${dataHora}.${extensao}`
}

function podeEscolherPastaLocal(): boolean {
  const w = window as DirectoryPickerWindow
  return typeof w.showDirectoryPicker === 'function' && window.isSecureContext
}

async function escolherPastaDestino(): Promise<FileSystemDirectoryHandle | null> {
  const w = window as DirectoryPickerWindow
  if (!podeEscolherPastaLocal() || typeof w.showDirectoryPicker !== 'function')
    return null
  return w.showDirectoryPicker({ mode: 'readwrite' })
}

async function gravarRespostaNaPasta(
  pasta: FileSystemDirectoryHandle,
  fileName: string,
  response: Response
) {
  if (!response.body)
    throw new Error('Resposta sem conteúdo para gravar.')

  const handle = await pasta.getFileHandle(fileName, { create: true })
  const writable = await handle.createWritable()
  try {
    await response.body.pipeTo(writable)
  } catch (caught) {
    try { await writable.abort() } catch { /* ignore */ }
    throw caught
  }
}

function baixarBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

function aguardar(ms: number) {
  return new Promise<void>(resolve => window.setTimeout(resolve, ms))
}

/** Primeira await: tenta pasta local; se o navegador não permitir (ex.: HTTP na LAN), usa download na máquina do usuário. */
async function onExportarClick() {
  erroExportacao.value = ''
  error.value = ''
  resumoExportacao.value = ''
  progressoExportacao.value = ''

  if (!selecionadas.value.length) {
    erroExportacao.value = 'Selecione ao menos uma tabela para exportar.'
    return
  }

  if (modo.value === 'conector' && selecionadas.value.length > 128) {
    erroExportacao.value = 'Selecione até 128 tabelas por pedido.'
    return
  }
  if (escopo.value === 'medico') {
    if (!medicoDisponivel.value) {
      erroExportacao.value = 'Este banco não permite exportação por médico.'
      return
    }
    if (!codMedico.value) {
      erroExportacao.value = 'Selecione o médico para exportar.'
      return
    }
  }

  let pasta: FileSystemDirectoryHandle | null = null
  try {
    pasta = await escolherPastaDestino()
  } catch (caught) {
    if (caught instanceof DOMException && caught.name === 'AbortError')
      return
    // SecurityError / contexto inseguro / etc.: segue com download no PC do usuário.
    pasta = null
  }

  if (modo.value === 'conector') await executarConector(pasta)
  else if (fonteDireta.value) await executarExportacao(fonteDireta.value, pasta)
}

async function executarConector(pasta: FileSystemDirectoryHandle | null) {
  exportando.value = true
  const abort = new AbortController()
  exportAbort = abort
  progressoExportacao.value = 'Aguardando o conector...'
  try {
    const resultado = await pedirAoConector({
      tipo: 'exportacao',
      tabelas: [...selecionadas.value],
      formato: formatoExportacao.value,
      escopo: escopo.value,
      codMedico: escopo.value === 'medico' ? Number(codMedico.value) : null
    }, abort, estado => {
      if (estado.estado === 'executando')
        progressoExportacao.value = `Gerando arquivos: ${estado.tabelasConcluidas}/${selecionadas.value.length} tabelas.`
    })
    progressoExportacao.value = 'Baixando o pacote...'
    const response = await api.getStream(baseConector + '/pedidos/' + resultado.id + '/arquivo', { signal: abort.signal })
    const fileName = `exportacao-${resultado.id}.zip`
    if (pasta) await gravarRespostaNaPasta(pasta, fileName, response)
    else baixarBlob(await response.blob(), fileName)
    resumoExportacao.value = pasta ? 'Pacote salvo na pasta escolhida.' : 'Download do pacote iniciado.'
  } catch (caught) {
    if (abort.signal.aborted || (caught instanceof DOMException && caught.name === 'AbortError'))
      resumoExportacao.value = 'Exportação cancelada.'
    else erroExportacao.value = caught instanceof Error ? caught.message : 'Falha na exportação.'
  } finally {
    exportando.value = false
    exportAbort = null
    progressoExportacao.value = ''
  }
}

async function executarExportacao(
  connection: FonteDireta,
  pasta: FileSystemDirectoryHandle | null
) {
  const formato = formatoExportacao.value
  const lista = [...selecionadas.value]
  const dataHora = dataHoraArquivo()
  const ok: string[] = []
  const falhas: string[] = []
  const modoPasta = !!pasta
  const payloadEscopo = {
    escopo: escopo.value,
    codMedico: escopo.value === 'medico' && codMedico.value
      ? Number(codMedico.value)
      : null
  }

  exportando.value = true
  exportAbort = new AbortController()
  if (!modoPasta) {
    progressoExportacao.value = 'Preparando downloads no computador local...'
  }

  try {
    for (let index = 0; index < lista.length; index++) {
      const tabela = lista[index]!
      const fileName = nomeArquivoExportacao(tabela, formato, dataHora)
      progressoExportacao.value = `Exportando ${index + 1}/${lista.length}: ${tabela} → ${fileName}`
      try {
        const response = await api.postStream(
          '/api/web/exportar-banco/tabela',
          {
            ...connection,
            ...payloadEscopo,
            tabela,
            formato
          },
          { signal: exportAbort.signal }
        )
        if (pasta) {
          await gravarRespostaNaPasta(pasta, fileName, response)
        } else {
          const blob = await response.blob()
          baixarBlob(blob, fileName)
          if (index < lista.length - 1)
            await aguardar(400)
        }
        ok.push(tabela)
      } catch (caught) {
        if (exportAbort.signal.aborted || (caught instanceof DOMException && caught.name === 'AbortError')) {
          progressoExportacao.value = `Exportação cancelada em ${tabela}.`
          break
        }
        const message = caught instanceof Error ? caught.message : 'Falha na exportação.'
        falhas.push(`${tabela}: ${message}`)
      }
    }

    const destino = modoPasta ? 'na pasta escolhida neste computador' : 'nos Downloads deste computador'
    if (exportAbort.signal.aborted) {
      resumoExportacao.value = `Cancelado. ${ok.length} arquivo(s) salvos ${destino}${falhas.length ? `; ${falhas.length} falha(s)` : ''}.`
    } else if (falhas.length) {
      erroExportacao.value = falhas.join(' | ')
      resumoExportacao.value = `Concluído com falhas: ${ok.length} ok, ${falhas.length} erro(s) (${destino}).`
    } else {
      resumoExportacao.value = `Exportação concluída: ${ok.length} arquivo(s) ${destino} (${formato.toUpperCase()}, ${dataHora}).`
      progressoExportacao.value = ''
    }
  } finally {
    exportando.value = false
    exportAbort = null
  }
}
</script>
