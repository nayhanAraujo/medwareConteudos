<template>
  <div>
    <DsPageHeader title="Banco de frases" subtitle="Banco de frases organizado por grupos" icon="chat-left-text">
      <template #actions>
        <DsButton variant="secondary" size="sm" to="/assistente">Voltar</DsButton>
        <DsButton v-if="selectedGroup" variant="secondary" size="sm" icon="file-earmark-word" :disabled="loadingPhrases || exportModal" @click="openExport">Exportar DOCX em ZIP</DsButton>
        <DsButton v-if="selectedGroup && canImportReferences" variant="secondary" size="sm" icon="database-down" :loading="loadingReferences" @click="openReferenceImport">Importar de Referências</DsButton>
        <DsButton v-if="auth.isAdmin" variant="success" size="sm" icon="folder-plus" @click="openGroupEditor()">Novo grupo</DsButton>
        <DsButton v-if="auth.isAdmin && selectedGroup" variant="success" size="sm" icon="plus-lg" @click="openPhraseEditor()">Nova frase</DsButton>
      </template>
    </DsPageHeader>

    <DsPageShell>
      <AssistenteNav />
      <DsAlert v-if="!auth.isAdmin" variant="info" class="mb-4">Consulta liberada. Alterações são exclusivas de administradores.</DsAlert>
      <DsAlert v-if="error" variant="error" class="mb-4">{{ error }}</DsAlert>

      <div class="grid gap-4 md:grid-cols-[320px_minmax(0,1fr)] 2xl:grid-cols-[360px_minmax(0,1fr)]">
        <section class="rounded-2xl border border-gray-200 bg-white">
          <div class="border-b border-gray-100 p-4">
            <div class="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 class="text-base font-semibold text-ds-text">Grupos</h2>
                <p class="text-sm text-gray-500">{{ groups.length }} grupo(s)</p>
              </div>
              <DsButton v-if="auth.isAdmin && selectedGroup" variant="secondary" size="sm" icon="pencil" @click="openGroupEditor(selectedGroup)">Editar</DsButton>
            </div>
            <DsSearchInput v-model="groupSearch" wrapper-class="mb-0" placeholder="Pesquisar grupos..." @enter="loadGroups" />
          </div>

          <div v-if="loadingGroups" class="py-10 text-center text-sm text-gray-500">Carregando grupos...</div>
          <div v-else-if="!groups.length" class="p-5 text-sm text-gray-500">Nenhum grupo encontrado.</div>
          <div v-else class="max-h-[calc(100vh-340px)] min-h-80 overflow-y-auto">
            <button
              v-for="group in groups"
              :key="group.id"
              type="button"
              class="flex w-full items-start justify-between gap-3 border-b border-gray-100 px-4 py-3 text-left transition-colors hover:bg-gray-50"
              :class="selectedGroup?.id === group.id ? 'bg-sky-50' : 'bg-white'"
              @click="selectGroup(group)"
            >
              <span class="min-w-0">
                <span class="block truncate text-sm font-semibold text-ds-text">{{ group.nome }}</span>
                <span class="mt-1 block text-xs text-gray-500">Código {{ group.id }}</span>
              </span>
              <DsBadge :variant="isActive(group) ? 'success' : 'neutral'">{{ isActive(group) ? 'Ativo' : 'Inativo' }}</DsBadge>
            </button>
          </div>
        </section>

        <section class="min-w-0">
          <div class="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 class="text-lg font-semibold text-ds-text">{{ selectedGroup?.nome || 'Selecione um grupo' }}</h2>
              <p class="text-sm text-gray-500">
                <template v-if="selectedGroup">{{ total }} frase(s) neste grupo</template>
                <template v-else>Escolha um grupo para visualizar as frases</template>
              </p>
            </div>
            <div v-if="selectedGroup" class="flex flex-wrap items-end gap-3">
              <DsSearchInput v-model="phraseSearch" wrapper-class="mb-0 min-w-72" placeholder="Pesquisar frases..." @enter="loadPhrases(1)" />
              <DsSelect v-model="pageSize" label="Itens por página" input-class="min-w-28" @update:model-value="loadPhrases(1)">
                <option :value="10">10</option>
                <option :value="20">20</option>
                <option :value="50">50</option>
              </DsSelect>
            </div>
          </div>

          <DsAlert v-if="!selectedGroup" variant="info">Selecione um grupo à esquerda para visualizar as frases.</DsAlert>
          <div v-else-if="loadingPhrases" class="py-12 text-center text-gray-500">Carregando frases...</div>
          <DsEmptyState v-else-if="!phrases.length" title="Nenhuma frase encontrada" description="Ajuste a pesquisa ou cadastre uma nova frase neste grupo." />
          <DsTable v-else>
            <template #head>
              <tr>
                <th>Código</th>
                <th>Título</th>
                <th>Código da frase</th>
                <th>Status</th>
                <th class="text-right">Ações</th>
              </tr>
            </template>
            <tr v-for="phrase in phrases" :key="phrase.id">
              <td>{{ phrase.id }}</td>
              <td><span class="font-semibold">{{ phrase.titulo }}</span></td>
              <td>{{ phrase.codigoFrase || '-' }}</td>
              <td><DsBadge :variant="isActive(phrase) ? 'success' : 'neutral'">{{ isActive(phrase) ? 'Ativo' : 'Inativo' }}</DsBadge></td>
              <td>
                <div class="flex justify-end gap-2">
                  <DsButton variant="secondary" size="sm" icon="diagram-3" @click="openLinks(phrase)">Vínculos</DsButton>
                  <template v-if="auth.isAdmin">
                    <DsButton variant="secondary" size="sm" @click="openPhraseEditor(phrase)">Editar</DsButton>
                    <DsButton variant="secondary" size="sm" @click="togglePhrase(phrase)">{{ isActive(phrase) ? 'Inativar' : 'Ativar' }}</DsButton>
                    <DsButton variant="danger" size="sm" @click="removePhrase(phrase)">Excluir</DsButton>
                  </template>
                </div>
              </td>
            </tr>
          </DsTable>

          <div v-if="selectedGroup && total > Number(pageSize)" class="mt-4 flex items-center justify-between gap-3 text-sm text-gray-600">
            <span>{{ total }} registros</span>
            <div class="flex gap-2">
              <DsButton variant="secondary" size="sm" :disabled="page <= 1" @click="loadPhrases(page - 1)">Anterior</DsButton>
              <span class="px-2 py-2">Página {{ page }} de {{ pages }}</span>
              <DsButton variant="secondary" size="sm" :disabled="page >= pages" @click="loadPhrases(page + 1)">Próxima</DsButton>
            </div>
          </div>
        </section>
      </div>
    </DsPageShell>

    <DsModal v-model="phraseModal" :title="phraseForm.id ? 'Editar frase' : 'Nova frase'" size="xl">
      <p class="mb-4 text-sm text-gray-600"><span class="font-semibold text-red-600">*</span> Campos obrigatórios</p>
      <div class="grid gap-4 md:grid-cols-2">
        <DsInput v-model="phraseForm.codigoFrase" label="Código da frase *" required />
        <DsInput v-model="phraseForm.titulo" label="Título *" required />
        <DsSelect v-model="phraseForm.codGrupo" label="Grupo *" required>
          <option value="">Selecione</option>
          <option v-for="group in groupOptions" :key="group.id" :value="group.id">{{ group.nome }}</option>
        </DsSelect>
        <DsSelect v-model="phraseForm.status" label="Status *" required>
          <option :value="-1">Ativo</option>
          <option :value="0">Inativo</option>
        </DsSelect>
        <div v-if="editingHtml" class="space-y-3 md:col-span-2">
          <DsTextarea v-model="phraseForm.frase" label="Conteúdo HTML" :rows="8" />
          <iframe class="w-full min-h-64 rounded-xl border border-gray-200 bg-white" sandbox :srcdoc="phraseForm.frase" title="Prévia da frase HTML" />
        </div>
        <AssistenteRtfEditor v-else v-model="phraseForm.frase" class="md:col-span-2" @ready="phraseEditorReady = $event" />
      </div>
      <template #footer>
        <DsButton variant="secondary" @click="phraseModal = false">Cancelar</DsButton>
        <DsButton :loading="saving" :disabled="!editingHtml && !phraseEditorReady" @click="savePhrase">Salvar</DsButton>
      </template>
    </DsModal>

    <DsModal v-model="exportModal" title="Exportar frases em DOCX" size="lg" :close-on-backdrop="!exporting">
      <p class="mb-3 text-sm text-gray-600">{{ exportGroup?.nome }}</p>
      <p v-if="loadingExport" role="status" class="text-sm text-gray-600">Carregando frases do grupo...</p>
      <DsAlert v-else-if="exportError && !exportPhrases.length" variant="error">{{ exportError }}</DsAlert>
      <p v-else-if="!exportPhrases.length" class="text-sm text-gray-600">Este grupo não possui frases.</p>
      <div v-else>
        <DsAlert v-if="exportError" variant="error" class="mb-3">{{ exportError }}</DsAlert>
        <fieldset :disabled="exporting">
          <label class="flex items-center gap-2 border-b border-gray-200 pb-3 text-sm font-semibold">
            <input type="checkbox" :checked="selectedExportIds.length === exportPhrases.length" :indeterminate="selectedExportIds.length > 0 && selectedExportIds.length < exportPhrases.length" @change="selectAllExport">
            Selecionar todas
          </label>
          <label v-for="phrase in exportPhrases" :key="phrase.id" class="flex items-center gap-2 border-b border-gray-100 py-2 text-sm">
            <input v-model="selectedExportIds" type="checkbox" :value="phrase.id">
            <span>{{ phrase.codigoFrase || phrase.id }} · {{ phrase.titulo || 'Frase sem título' }}</span>
          </label>
        </fieldset>
        <p role="status" class="mt-3 text-sm text-gray-600">{{ selectedExportIds.length }} de {{ exportPhrases.length }} selecionadas</p>
      </div>
      <template #footer>
        <DsButton variant="secondary" :disabled="exporting" @click="exportModal = false">Cancelar</DsButton>
        <DsButton :loading="exporting" :disabled="loadingExport || !selectedExportIds.length" @click="exportGroupDocx">Baixar ZIP</DsButton>
      </template>
    </DsModal>

    <DsModal v-model="referenceModal" title="Importar frases de Referências">
      <div class="space-y-4">
        <p>Grupo de destino no Assistente <strong>{{ referenceTarget?.nome }}</strong></p>
        <DsSelect v-model="referenceGroup" label="Grupo de origem em Referências">
          <option value="">Selecione</option>
          <option v-for="group in referenceGroups" :key="group.codGrupo" :value="group.codGrupo">{{ group.nome }} (#{{ group.codGrupo }})</option>
        </DsSelect>
        <p class="text-sm text-gray-600">As frases novas recebem os próximos códigos do grupo de destino. Frases com o mesmo título e conteúdo são reaproveitadas.</p>
      </div>
      <template #footer>
        <DsButton variant="secondary" :disabled="importingReferences" @click="referenceModal = false">Cancelar</DsButton>
        <DsButton :loading="importingReferences" :disabled="!referenceGroup" @click="importReferenceGroup">Importar frases</DsButton>
      </template>
    </DsModal>

    <DsModal v-model="groupModal" :title="groupForm.id ? 'Editar grupo' : 'Novo grupo'">
      <p class="mb-4 text-sm text-gray-600"><span class="font-semibold text-red-600">*</span> Campos obrigatórios</p>
      <div class="space-y-4">
        <DsInput v-model="groupForm.grupo" label="Nome do grupo *" required />
        <DsSelect v-model="groupForm.codGrupoPai" label="Grupo pai">
          <option value="">Sem grupo pai</option>
          <option v-for="group in parentGroupOptions" :key="group.id" :value="group.id">{{ group.nome }}</option>
        </DsSelect>
        <DsSelect v-model="groupForm.status" label="Status *" required>
          <option :value="-1">Ativo</option>
          <option :value="0">Inativo</option>
        </DsSelect>
      </div>
      <template #footer>
        <DsButton variant="secondary" @click="groupModal = false">Cancelar</DsButton>
        <DsButton :loading="saving" @click="saveGroup">Salvar</DsButton>
      </template>
    </DsModal>

    <DsModal v-model="linksOpen" title="Vínculos do registro" size="xl">
      <AssistenteVinculosPanel v-if="linkedId" domain="frases" :id="linkedId" @updated="loadPhrases()" />
    </DsModal>
  </div>
</template>

<script setup lang="ts">
import type { AssistenteEntity } from '~/composables/useAssistenteApi'

definePageMeta({ layout: 'default' })

type GroupRow = AssistenteEntity & { id: number; nome: string; grupo?: string; codGrupoPai?: number | null }
type PhraseRow = AssistenteEntity & { id: number; codigoFrase?: string; titulo?: string; frase?: string; codGrupo?: number | null }

const auth = useAuthStore()
const api = useAssistenteApi()
const webApi = useApi()
const swal = useSwal()

const groups = ref<GroupRow[]>([])
const groupOptions = ref<GroupRow[]>([])
const selectedGroup = ref<GroupRow | null>(null)
const phrases = ref<PhraseRow[]>([])
const groupSearch = ref('')
const phraseSearch = ref('')
const page = ref(1)
const pageSize = ref(20)
const total = ref(0)
const loadingGroups = ref(false)
const loadingPhrases = ref(false)
const saving = ref(false)
const exporting = ref(false)
const exportModal = ref(false)
const loadingExport = ref(false)
const exportError = ref('')
const exportGroup = ref<GroupRow | null>(null)
const exportPhrases = shallowRef<PhraseRow[]>([])
const selectedExportIds = ref<number[]>([])
let exportRequest = 0
const error = ref('')
const phraseModal = ref(false)
const groupModal = ref(false)
const linksOpen = ref(false)
const linkedId = ref<number | null>(null)
const phraseForm = reactive({ id: 0, codigoFrase: '', titulo: '', frase: '', codGrupo: '' as number | string, status: -1 })
const phraseEditorReady = ref(false)
const editingHtml = ref(false)
const canImportReferences = computed(() => auth.can('assistente', 'importar') && auth.can('conteudos', 'visualizar'))
const referenceModal = ref(false)
const loadingReferences = ref(false)
const importingReferences = ref(false)
const referenceGroups = ref<{ codGrupo: number; nome: string }[]>([])
const referenceTarget = ref<GroupRow | null>(null)
const referenceGroup = ref<number | string>('')
const groupForm = reactive({ id: 0, grupo: '', codGrupoPai: '' as number | string, status: -1 })
let groupSearchTimer: ReturnType<typeof setTimeout> | undefined
let phraseSearchTimer: ReturnType<typeof setTimeout> | undefined

const pages = computed(() => Math.max(1, Math.ceil(total.value / Number(pageSize.value))))

async function openReferenceImport() {
  if (!selectedGroup.value) return
  referenceTarget.value = selectedGroup.value
  referenceGroup.value = ''
  loadingReferences.value = true
  try {
    const { data } = await webApi.get<{ data: typeof referenceGroups.value }>('/api/web/conteudos/grupos-frases')
    referenceGroups.value = data
    if (!data.length) {
      await swal.toast('Importe os grupos no Banco de frases de Referências primeiro.', 'info')
      return
    }
    referenceModal.value = true
  } catch (reason) {
    await swal.toast(message(reason), 'error')
  } finally {
    loadingReferences.value = false
  }
}

async function importReferenceGroup() {
  if (!referenceGroup.value || !referenceTarget.value || importingReferences.value) return
  const target = referenceTarget.value.id
  importingReferences.value = true
  try {
    const { data } = await webApi.post<{ data: { frases: number; frasesNovas: number } }>('/api/web/assistente/frases/importacao-referencias', {
      grupoReferencia: Number(referenceGroup.value),
      grupoAssistente: target
    })
    referenceModal.value = false
    if (selectedGroup.value?.id === target) await loadPhrases(1)
    await swal.toast(`${data.frasesNovas} frase(s) importada(s) e ${data.frases - data.frasesNovas} já existente(s).`)
  } catch (reason) {
    await swal.toast(message(reason), 'error')
  } finally {
    importingReferences.value = false
  }
}

async function openExport() {
  if (!selectedGroup.value || exporting.value) return
  const group = selectedGroup.value
  const request = ++exportRequest
  exportGroup.value = group
  exportPhrases.value = []
  selectedExportIds.value = []
  exportError.value = ''
  loadingExport.value = true
  exportModal.value = true
  try {
    const all = new Map<number, PhraseRow>()
    for (let currentPage = 1; exportModal.value && request === exportRequest; currentPage++) {
      const result = await api.list<PhraseRow>('frases', currentPage, 100, '', { groupId: group.id })
      if (!exportModal.value || request !== exportRequest) return
      const previousSize = all.size
      for (const phrase of result.items) all.set(phrase.id, phrase)
      if (all.size === result.total) {
        exportPhrases.value = [...all.values()]
        return
      }
      if (all.size <= previousSize || all.size > result.total) throw new Error('A lista de frases mudou. Abra a seleção novamente.')
    }
  } catch (reason) {
    if (request === exportRequest) exportError.value = message(reason)
  } finally {
    if (request === exportRequest) loadingExport.value = false
  }
}

function selectAllExport(event: Event) {
  selectedExportIds.value = (event.target as HTMLInputElement).checked ? exportPhrases.value.map(phrase => phrase.id) : []
}

async function exportGroupDocx() {
  const group = exportGroup.value
  if (!group || exporting.value || !selectedExportIds.value.length) return
  const selected = new Set(selectedExportIds.value)
  const rows = exportPhrases.value.filter(phrase => selected.has(phrase.id))
  exporting.value = true
  exportError.value = ''
  try {
    const { exportPhraseDocxZip } = await import('~/utils/exportPhraseDocx')
    const blob = await exportPhraseDocxZip(rows)
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${group.nome.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'Frases'}.zip`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
    exportModal.value = false
    await swal.toast(`${rows.length} documento(s) DOCX exportado(s) em ZIP.`)
  } catch (reason) {
    exportError.value = message(reason)
    exportModal.value = true
  }
  finally { exporting.value = false }
}
const parentGroupOptions = computed(() => groupOptions.value.filter(group => group.id !== groupForm.id))

function message(reason: unknown) {
  return reason instanceof Error ? reason.message : 'Não foi possível concluir a operação.'
}

function isActive(row: AssistenteEntity) {
  return row.status === undefined || row.status === true || Number(row.status) === -1 || Number(row.status) === 1
}

async function loadGroups() {
  loadingGroups.value = true
  error.value = ''
  try {
    const result = await api.list<GroupRow>('grupos', 1, 200, groupSearch.value)
    groups.value = result.items || []
    await loadGroupOptions()
    if (selectedGroup.value) {
      selectedGroup.value = groups.value.find(group => group.id === selectedGroup.value?.id)
        || groupOptions.value.find(group => group.id === selectedGroup.value?.id)
        || null
    }
    if (!selectedGroup.value && groups.value.length) await selectGroup(groups.value[0])
    if (selectedGroup.value && !groups.value.some(group => group.id === selectedGroup.value?.id)) phrases.value = []
  } catch (reason) {
    error.value = message(reason)
    groups.value = []
  } finally {
    loadingGroups.value = false
  }
}

async function loadGroupOptions() {
  const result = await api.list<GroupRow>('grupos', 1, 200, '')
  groupOptions.value = result.items || []
}

async function selectGroup(group: GroupRow) {
  selectedGroup.value = group
  phraseSearch.value = ''
  await loadPhrases(1)
}

async function loadPhrases(target = page.value) {
  if (!selectedGroup.value) {
    phrases.value = []
    total.value = 0
    return
  }
  loadingPhrases.value = true
  try {
    const result = await api.list<PhraseRow>('frases', target, Number(pageSize.value), phraseSearch.value, { groupId: selectedGroup.value.id })
    phrases.value = result.items || []
    total.value = result.total ?? phrases.value.length
    page.value = result.page || target
  } catch (reason) {
    await swal.toast(message(reason), 'error')
    phrases.value = []
    total.value = 0
  } finally {
    loadingPhrases.value = false
  }
}

async function openPhraseEditor(row?: PhraseRow) {
  if (!selectedGroup.value && !row) return
  const detail = row?.id ? await api.get<PhraseRow>('frases', row.id).catch(() => row) : row
  phraseForm.id = detail?.id || 0
  phraseForm.codigoFrase = detail?.codigoFrase || ''
  phraseForm.titulo = detail?.titulo || ''
  phraseForm.frase = detail?.frase || ''
  editingHtml.value = phraseForm.frase.trimStart().startsWith('<')
  phraseForm.codGrupo = detail?.codGrupo || selectedGroup.value?.id || ''
  phraseForm.status = Number(detail?.status ?? -1)
  if (!groupOptions.value.length) await loadGroupOptions()
  phraseModal.value = true
}

async function savePhrase() {
  if (!editingHtml.value && !phraseEditorReady.value) return
  if (!phraseForm.codigoFrase.trim()) return void await swal.toast('Preencha Código da frase.', 'warning')
  if (!phraseForm.titulo.trim()) return void await swal.toast('Preencha Título.', 'warning')
  if (!phraseForm.codGrupo) return void await swal.toast('Selecione o grupo.', 'warning')
  saving.value = true
  try {
    const body = {
      codigo: phraseForm.codigoFrase,
      titulo: phraseForm.titulo,
      frase: phraseForm.frase,
      codGrupo: Number(phraseForm.codGrupo),
      status: Number(phraseForm.status)
    }
    if (phraseForm.id) await api.update('frases', phraseForm.id, body)
    else await api.create('frases', body)
    phraseModal.value = false
    const newGroupId = Number(phraseForm.codGrupo)
    selectedGroup.value = groupOptions.value.find(group => group.id === newGroupId) || selectedGroup.value
    await loadPhrases(phraseForm.id ? page.value : 1)
    await swal.toast('Frase salva com sucesso.')
  } catch (reason) {
    await swal.toast(message(reason), 'error')
  } finally {
    saving.value = false
  }
}

function openGroupEditor(row?: GroupRow) {
  groupForm.id = row?.id || 0
  groupForm.grupo = row?.grupo || row?.nome || ''
  groupForm.codGrupoPai = row?.codGrupoPai || ''
  groupForm.status = Number(row?.status ?? -1)
  groupModal.value = true
}

async function saveGroup() {
  if (!groupForm.grupo.trim()) return void await swal.toast('Preencha Nome do grupo.', 'warning')
  saving.value = true
  try {
    const body = {
      grupo: groupForm.grupo,
      codGrupoPai: groupForm.codGrupoPai ? Number(groupForm.codGrupoPai) : null,
      status: Number(groupForm.status)
    }
    if (groupForm.id) await api.update('grupos', groupForm.id, body)
    else await api.create('grupos', body)
    groupModal.value = false
    await loadGroups()
    await swal.toast('Grupo salvo com sucesso.')
  } catch (reason) {
    await swal.toast(message(reason), 'error')
  } finally {
    saving.value = false
  }
}

async function togglePhrase(row: PhraseRow) {
  try {
    await api.setStatus('frases', row.id, !isActive(row))
    await loadPhrases()
  } catch (reason) {
    await swal.toast(message(reason), 'error')
  }
}

async function removePhrase(row: PhraseRow) {
  const confirmation = await swal.confirm('Excluir frase', 'A exclusão será bloqueada caso existam vínculos. Deseja continuar?')
  if (!confirmation?.isConfirmed) return
  try {
    await api.remove('frases', row.id)
    await loadPhrases()
    await swal.toast('Frase excluída com sucesso.')
  } catch (reason) {
    await swal.toast(message(reason), 'error')
  }
}

function openLinks(row: PhraseRow) {
  linkedId.value = row.id
  linksOpen.value = true
}

onMounted(loadGroups)
watch(groupSearch, () => {
  clearTimeout(groupSearchTimer)
  groupSearchTimer = setTimeout(loadGroups, 350)
})
watch(phraseSearch, () => {
  clearTimeout(phraseSearchTimer)
  phraseSearchTimer = setTimeout(() => loadPhrases(1), 350)
})
onUnmounted(() => {
  clearTimeout(groupSearchTimer)
  clearTimeout(phraseSearchTimer)
})
</script>
