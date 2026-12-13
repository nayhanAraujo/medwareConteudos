<script setup lang="ts">
import StudioMrdEntry from '~/components/studio/MrdEntry.vue'
import { flexMrdSource } from '~/utils/mrdSources'
import { flexCopyName, readFlex, writeFlex, type FlexModel } from '~/utils/laudosFlex'
import { flexVisualVariableNames, readFlexVisual, writeFlexVisual, type FlexGuide } from '~/utils/laudosFlexVisual'
import { flexRecordControlVariables, readFlexRecords, writeFlexRecords, type FlexRecords } from '~/utils/laudosFlexRecords'
import { saveFlexBackup, type FlexFolder } from '~/utils/laudosFlexBackup'
import { prepareFlexSplit } from '~/utils/laudosFlexSplit'
import { prepareFlexOptionalDecimals, writeFlexOptionalDecimals } from '~/utils/laudosFlexDecimalFormats'
import { readFlexFieldProperties, writeFlexFieldProperties, type FlexFieldPatch } from '~/utils/laudosFlexFieldProperties'
import { stageFlexSplitChanges, type FlexSplitChange } from '~/utils/laudosFlexSplitRepair'

definePageMeta({ layout: 'studio', studioAction: 'converter' })
const { confirm, alert } = useStudioSwal()
const { rules, loadRules } = useLaudosFlexRules()
const catalogOpen = ref(false)
const catalogLoading = ref(false)
const catalogError = ref('')

async function toggleCatalog() {
  catalogOpen.value = !catalogOpen.value
  if (!catalogOpen.value) return
  catalogLoading.value = true
  catalogError.value = ''
  try {
    await loadRules()
  } catch {
    catalogError.value = 'Não foi possível consultar o catálogo de regras.'
  } finally {
    catalogLoading.value = false
  }
}

const areas = [
  ['visual', 'Formulário'], ['functions', 'Funções'], ['normals', 'Valores normais'],
  ['options', 'Listas de opções'], ['print', 'Texto de impressão']
] as const
const model = shallowRef<FlexModel>()
const guides = shallowRef<FlexGuide[]>([])
const originalRecords = shallowRef<FlexRecords>()
const records = shallowRef<FlexRecords>()
const fileVersion = ref(0)
const workspace = ref<typeof areas[number][0]>('visual')
const layoutChanged = ref(false)
const optionalDecimals = shallowRef<ReadonlySet<number>>(new Set())
const fieldPatches = shallowRef<readonly FlexFieldPatch[]>([])
const reservedVariables = shallowRef<string[]>([])
const originalControlVariables = shallowRef<string[]>([])
const folder = shallowRef<FlexFolder>()
const files = shallowRef<FileSystemFileHandle[]>([])
const chosenFile = ref('')
const backupName = ref('')
const filename = ref('')
const edits = reactive(new Map<number, string>())
const selected = ref<number>()
const search = ref('')
const compare = ref(false)
const busy = ref(false)
const dirty = ref(false)
const unapplied = reactive({ normals: false, options: false, print: false })
const hasChanges = computed(() => dirty.value || Object.values(unapplied).some(Boolean))
const opening = ref(false)
let backupController: AbortController | undefined
const error = ref('')
const splitPlan = shallowRef<ReturnType<typeof prepareFlexSplit>>()
const splitResources = shallowRef<Map<string, string>>()
const splitUndo = shallowRef<ReturnType<typeof stageFlexSplitChanges>['batch'][]>([])
let splitRevision: Uint8Array | undefined
const status = ref('')
const visualEditor = ref<{ openClickById: (id: number) => Promise<void> }>()
const controlVariables = computed(() => [...new Set([...originalControlVariables.value, ...guides.value.flatMap(g => g.objects.map(o => o.variable)).filter(Boolean)])]
  .sort((a, b) => a.localeCompare(b, 'pt-BR')))
const printVariables = computed(() => [...new Set([...reservedVariables.value, ...controlVariables.value,
  ...records.value?.normals.map(item => item.variable) ?? []])].filter(name => /^VR_/i.test(name)).sort())
const printVariableGroups = computed(() => {
  const modelVariable = /^VR_/i
  const groups = guides.value.map(guide => ({
    id: guide.id,
    label: guide.title.replaceAll('!!', ' / '),
    names: [...new Set(guide.objects.map(object => object.variable).filter(name => modelVariable.test(name)))].sort(),
  })).filter(group => group.names.length)
  const grouped = new Set(groups.flatMap(group => group.names.map(name => name.toUpperCase())))
  const other = printVariables.value.filter(name => !grouped.has(name.toUpperCase()))
  if (other.length) groups.push({ id: -1, label: 'Outras variáveis do modelo', names: other })
  return groups
})
const normalize = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const clickRecords = computed(() => new Map(guides.value.flatMap(guide =>
  guide.objects.filter(field => field.clickEditable).map(field => [field.id, field] as const))))
const functions = computed(() => model.value?.functions ?? [])
const matches = computed(() => functions.value.filter(fn =>
  normalize(fn.variable + ' ' + fn.title).includes(normalize(search.value.trim()))
))
const current = computed(() => functions.value.find(fn => fn.start === selected.value) ?? functions.value[0])
const currentClick = computed(() => current.value?.recordId === undefined ? undefined : clickRecords.value.get(current.value.recordId))
const body = computed({
  get: () => current.value ? edits.get(current.value.start) ?? current.value.body : '',
  set(value: string) {
    const fn = current.value
    if (!fn || currentClick.value) return
    if (value === fn.body) edits.delete(fn.start)
    else edits.set(fn.start, value)
    dirty.value = true
    error.value = status.value = ''
  }
})

async function editClickFromFunctions() {
  const id = currentClick.value?.id
  if (id === undefined) return
  workspace.value = 'visual'
  await nextTick()
  await visualEditor.value?.openClickById(id)
}

let pendingLeave: Promise<boolean> | undefined
async function confirmDiscard(action: 'Sair' | 'Trocar') {
  if (!hasChanges.value) return true
  const decision = await confirm('Alterações pendentes no modelo', 'As últimas alterações serão descartadas.', {
    confirm: `${action} sem salvar`,
    cancel: 'Continuar editando'
  })
  return decision.isConfirmed
}

onBeforeRouteLeave(() => {
  if (busy.value) return false
  pendingLeave ??= confirmDiscard('Sair').finally(() => { pendingLeave = undefined })
  return pendingLeave
})
function beforeUnload(event: BeforeUnloadEvent) {
  if (!hasChanges.value) return
  event.preventDefault()
  event.returnValue = ''
}
onMounted(() => window.addEventListener('beforeunload', beforeUnload))
onUnmounted(() => window.removeEventListener('beforeunload', beforeUnload))

function closeFolder() {
  folder.value = undefined
  files.value = []
  chosenFile.value = ''
}

function cancelOpening() {
  if (opening.value) backupController?.abort()
  else closeFolder()
}

async function chooseFolder() {
  if (busy.value || pendingLeave) return
  const browser = window as Window & { showDirectoryPicker?: (options: { id: string, mode: 'readwrite' }) => Promise<FlexFolder> }
  error.value = ''
  if (!window.isSecureContext || typeof browser.showDirectoryPicker !== 'function') {
    error.value = 'A abertura exige acesso de gravação à pasta para criar o backup. Use um navegador com seleção de pastas, como Chrome ou Edge no computador, e acesse o Studio por HTTPS.'
    return
  }
  busy.value = true
  try {
    const selectedFolder = await browser.showDirectoryPicker({ id: 'laudos-flex', mode: 'readwrite' })
    const candidates: FileSystemFileHandle[] = []
    for await (const entry of selectedFolder.values()) {
      if (entry.kind === 'file' && /\.dll$/i.test(entry.name)) candidates.push(entry as FileSystemFileHandle)
    }
    candidates.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }))
    folder.value = selectedFolder
    files.value = candidates
    chosenFile.value = candidates.length === 1 ? candidates[0]!.name : ''
  } catch {
    error.value = 'A seleção da pasta foi cancelada ou o acesso foi negado. Para tentar novamente, selecione a pasta de origem e permita a gravação.'
  } finally {
    busy.value = false
  }
}

async function chooseDll() {
  const sourceFolder = folder.value
  if (!sourceFolder || busy.value || pendingLeave) return
  const browser = window as Window & { showOpenFilePicker?: (options: {
    startIn: FileSystemDirectoryHandle
    multiple: false
  }) => Promise<FileSystemFileHandle[]> }
  if (typeof browser.showOpenFilePicker !== 'function') {
    error.value = 'Este navegador não oferece seleção direta de arquivos. Abra o Studio no Chrome ou Edge atualizado para escolher a DLL.'
    return
  }
  busy.value = true
  error.value = ''
  try {
    const [file] = await browser.showOpenFilePicker({ startIn: sourceFolder, multiple: false })
    if (!file) return
    if (!/\.dll$/i.test(file.name)) throw new Error('Selecione um modelo Laudos Flex com extensão .DLL.')
    const path = await sourceFolder.resolve(file)
    if (path?.length !== 1) {
      throw new Error('Selecione uma DLL diretamente na pasta de origem escolhida. Para abrir outra pasta, use “Escolher outra pasta”.')
    }
    if (!files.value.some(entry => entry.name === file.name)) files.value = [...files.value, file]
    chosenFile.value = file.name
  } catch (cause) {
    if (!(cause instanceof DOMException && cause.name === 'AbortError')) {
      error.value = cause instanceof Error ? cause.message : 'Não foi possível selecionar a DLL.'
    }
  } finally {
    busy.value = false
  }
}

async function openFile() {
  const sourceFolder = folder.value
  const handle = files.value.find(file => file.name === chosenFile.value)
  if (!sourceFolder || !handle || busy.value || pendingLeave) return
  busy.value = true
  error.value = ''
  let savingBackup = false
  try {
    if (!await confirmDiscard('Trocar')) {
      closeFolder()
      return
    }
    const file = await handle.getFile()
    const bytes = new Uint8Array(await file.arrayBuffer())
    const parsed = readFlex(bytes, { allowEmpty: true })
    const parsedGuides = readFlexVisual(bytes)
    const parsedRecords = readFlexRecords(bytes)
    if (!parsedGuides.length && !parsed.functions.length && !parsedRecords.normals.length && !parsedRecords.options.length && parsedRecords.print === null) {
      throw new Error('O modelo não contém conteúdo reconhecido.')
    }
    const variables = flexVisualVariableNames(bytes)
    const controls = flexRecordControlVariables(bytes)

    savingBackup = opening.value = true
    backupController = new AbortController()
    const saved = await saveFlexBackup(sourceFolder, file.name, bytes, { signal: backupController.signal })

    model.value = parsed
    records.value = originalRecords.value = parsedRecords
    reservedVariables.value = variables
    originalControlVariables.value = controls
    guides.value = parsedGuides
    fileVersion.value++
    workspace.value = parsedGuides.length ? 'visual' : parsed.functions.length ? 'functions'
      : parsedRecords.normals.length ? 'normals' : parsedRecords.options.length ? 'options' : 'print'
    layoutChanged.value = false
    optionalDecimals.value = new Set()
    fieldPatches.value = []
    filename.value = file.name
    selected.value = parsed.functions[0]?.start
    edits.clear()
    splitResources.value = undefined
    splitUndo.value = []
    splitRevision = undefined
    dirty.value = compare.value = false
    unapplied.normals = unapplied.options = unapplied.print = false
    search.value = ''
    status.value = ''
    backupName.value = saved
    closeFolder()
    alert('Backup salvo na pasta de origem', saved, 'success')
  } catch (e) {
    if (backupController?.signal.aborted) {
      closeFolder()
      status.value = 'Abertura cancelada.'
    } else {
      error.value = savingBackup
        ? 'Não foi possível concluir a gravação do backup. Escolha novamente a pasta de origem e confira a permissão de gravação e o espaço disponível.'
        : e instanceof Error ? e.message : 'Não foi possível abrir o modelo selecionado.'
    }
  } finally {
    backupController = undefined
    opening.value = false
    busy.value = false
  }
}

function updateLayout(next: FlexGuide[]) {
  guides.value = next
  layoutChanged.value = true
  dirty.value = true
  error.value = status.value = ''
}

function combined(next = records.value, nextGuides = guides.value, nextEdits: ReadonlyMap<number, string> = edits, patches = fieldPatches.value, decimals = optionalDecimals.value) {
  if (!model.value) throw new Error('Abra um modelo antes de editar.')
  const count = next?.options.length ?? 0
  const configured = writeFlexFieldProperties(writeFlex(model.value, nextEdits), patches, count)
  const functions = writeFlexOptionalDecimals(configured, decimals)
  const visual = layoutChanged.value || nextGuides !== guides.value ? writeFlexVisual(functions, nextGuides) : functions
  const withNewFields = writeFlexFieldProperties(visual, patches, count, true)
  return next && next !== originalRecords.value ? writeFlexRecords(withNewFields, next, originalRecords.value) : withNewFields
}

function prepareDecimals(target: Parameters<typeof prepareFlexOptionalDecimals>[2], selection: ReadonlySet<number>, choices: ReadonlyMap<string, number>) {
  if (!model.value) throw new Error('Abra um modelo antes de editar.')
  const configured = writeFlexFieldProperties(model.value.original, fieldPatches.value, records.value?.options.length ?? 0)
  const prepared = prepareFlexOptionalDecimals(configured, optionalDecimals.value, target, guides.value, selection, choices)
  combined(records.value, guides.value, edits, fieldPatches.value, prepared.next)
  return prepared
}

function updateDecimals(next: ReadonlySet<number>) {
  optionalDecimals.value = next
  dirty.value = true
  error.value = status.value = ''
}

function readProperties(id: number, variable: string) {
  if (!model.value) throw new Error('Abra um modelo antes de editar.')
  const base = writeFlexFieldProperties(model.value.original, fieldPatches.value, records.value?.options.length ?? 0)
  const effective = readFlexFieldProperties(writeFlexOptionalDecimals(base, optionalDecimals.value))
  const displayed = id < 0 ? readFlexFieldProperties(combined()) : effective
  const field = id < 0
    ? displayed.fields.find(item => item.variable.toUpperCase() === variable.toUpperCase())
    : displayed.fields[id]
  if (!field) throw new Error('Campo indisponível.')
  const linked = field.variable ? effective.fields.filter(item =>
    item.type === 'FC' && item.variable.toUpperCase() === field.variable.toUpperCase()) : []
  return { field, linked, units: displayed.units, formats: displayed.formats, options: records.value?.options ?? [] }
}

function validateProperties(patches: readonly FlexFieldPatch[], decimals: ReadonlySet<number>) {
  combined(records.value, guides.value, edits, patches, decimals)
}

function updateProperties(patches: readonly FlexFieldPatch[], decimals: ReadonlySet<number>) {
  fieldPatches.value = patches
  updateDecimals(decimals)
}

function validateRecords(next: FlexRecords) {
  combined(next)
}

function validateLayout(next: FlexGuide[]) {
  if (model.value) combined(records.value, next)
}

function updateRecords(next: FlexRecords) {
  records.value = next
  dirty.value = true
}

function validatePrint(print: string) {
  if (records.value) validateRecords({ ...records.value, print })
}

function updatePrint(print: string) {
  if (records.value) updateRecords({ ...records.value, print })
}

function openSplit() {
  if (busy.value || folder.value) return
  error.value = ''
  if (Object.values(unapplied).some(Boolean)) {
    error.value = 'Aplique ou descarte as edições pendentes em Valores normais, Listas de opções ou Texto de impressão antes de desmembrar.'
    return
  }
  try {
    revalidateSplit()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Não foi possível desmembrar as abas.'
  }
}

async function loadSplitResources(files: File[]) {
  const opened = model.value
  const plan = splitPlan.value
  const resources = new Map<string, string>()
  for (const file of files) {
    const name = file.name.replace(/\.mrd$/i, '').toUpperCase()
    if (!/\.mrd$/i.test(file.name) || !file.size || file.size > 10 * 1024 * 1024 || resources.has(name)) {
      throw new Error('Escolha arquivos MRD distintos e válidos de até 10 MB.')
    }
    resources.set(name, new TextDecoder('windows-1252').decode(await file.arrayBuffer()))
  }
  if (opened !== model.value || plan !== splitPlan.value) throw new Error('A prévia mudou. Abra novamente o desmembramento.')
  const next = resources.size ? resources : undefined
  const bytes = combined()
  splitPlan.value = prepareFlexSplit(bytes, filename.value, next)
  splitRevision = bytes
  splitResources.value = next
}

function applySplitChange(changes: FlexSplitChange[]) {
  const plan = splitPlan.value
  const current = combined()
  if (!plan || !splitRevision || splitRevision.length !== current.length
    || current.some((byte, index) => byte !== splitRevision?.[index])) {
    throw new Error('O rascunho mudou. Revalide a prévia e revise os vínculos novamente.')
  }
  const { staged, batch } = stageFlexSplitChanges(changes, plan, functions.value, edits)
  const bytes = combined(records.value, guides.value, staged)
  const validated = prepareFlexSplit(bytes, filename.value, splitResources.value)
  for (const { issue } of changes) {
    if (validated.entries.some(entry => entry.issues.some(item => item.message === issue.message))) {
      throw new Error(`A função ainda usa ${issue.reference}. Revise a função antes de aplicar.`)
    }
  }
  for (const edit of batch) edits.set(edit.start, edit.after)
  splitUndo.value = [...splitUndo.value, batch]
  dirty.value = true
  splitRevision = bytes
  splitPlan.value = validated
}

function undoSplitChange() {
  const last = splitUndo.value.at(-1)
  if (!last || last.some(edit => edits.get(edit.start) !== edit.after)) {
    throw new Error('Uma das funções mudou depois do ajuste. Confira as edições atuais.')
  }
  const staged = new Map(edits)
  const restore = (target: Map<number, string>) => {
    for (const edit of last) {
      if (edit.before === undefined) target.delete(edit.start)
      else target.set(edit.start, edit.before)
    }
  }
  restore(staged)
  const bytes = combined(records.value, guides.value, staged)
  const validated = prepareFlexSplit(bytes, filename.value, splitResources.value)
  restore(edits)
  splitUndo.value = splitUndo.value.slice(0, -1)
  splitRevision = bytes
  splitPlan.value = validated
  dirty.value = true
}

function revalidateSplit() {
  const bytes = combined()
  splitPlan.value = prepareFlexSplit(bytes, filename.value, splitResources.value)
  splitRevision = bytes
}

interface CopyHandle {
  name: string
  createWritable(): Promise<{ write(blob: Blob): Promise<void>, close(): Promise<void> }>
}
async function download() {
  if (!model.value || busy.value) return
  busy.value = true
  error.value = status.value = ''
  try {
    const bytes = combined()
    const blob = new Blob([bytes], { type: 'application/octet-stream' })
    const name = flexCopyName(filename.value)
    const browser = window as Window & { showSaveFilePicker?: (opts: { suggestedName: string }) => Promise<CopyHandle> }
    if (window.isSecureContext && browser.showSaveFilePicker) {
      const handle = await browser.showSaveFilePicker({ suggestedName: name })
      if (handle.name.toLowerCase() === filename.value.toLowerCase()) {
        throw new Error('Escolha um nome diferente do arquivo original para salvar a cópia.')
      }
      const stream = await handle.createWritable()
      await stream.write(blob)
      await stream.close()
      status.value = 'Cópia salva.'
    } else {
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 60000)
      status.value = 'Download da cópia iniciado.'
    }
    dirty.value = false
  } catch (e) {
    if (!(e instanceof DOMException && e.name === 'AbortError')) {
      error.value = e instanceof Error ? e.message : 'Falha ao baixar a cópia.'
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div>
    <StudioDsPageHeader v-if="!model" title="Laudos Flex (VBScript)" subtitle="Edite o formulário e as funções de um modelo local." icon="bi-file-earmark-code" />
    <h1 v-else class="sr-only">Laudos Flex (VBScript)</h1>
    <div class="flex-workspace">
      <div class="file-toolbar">
        <StudioDsButton class="file-picker" variant="secondary" icon="bi-folder2-open" :disabled="busy" @click="chooseFolder">
          {{ model ? 'Trocar modelo' : 'Abrir modelo Laudos Flex (.DLL)' }}
        </StudioDsButton>
        <StudioDsButton variant="secondary" icon="bi-journal-text" :aria-expanded="catalogOpen"
          aria-controls="flex-rule-catalog" @click="toggleCatalog">Catálogo de regras</StudioDsButton>
        <p v-if="model" class="file-name" :title="filename">
          <strong>{{ filename }}</strong>
          <small>{{ model.functions.length }} funções · {{ edits.size }} alteradas</small>
          <small v-if="backupName" class="break-all">Backup na pasta de origem: {{ backupName }}</small>
        </p>
        <div v-if="model" class="workspace-actions" role="group" aria-label="Área de edição">
          <StudioDsButton v-for="[id, label] in areas" :key="id" :variant="workspace === id ? 'primary' : 'secondary'"
            :aria-pressed="workspace === id" :disabled="busy || !!folder" @click="workspace = id">{{ label }}</StudioDsButton>
          <StudioMrdEntry v-if="model" :key="'mrd'+fileVersion" :disabled="busy || !!folder || Object.values(unapplied).some(Boolean)"
            :load="() => flexMrdSource(filename,combined())" />
          <StudioFlexConversion v-if="model" :key="fileVersion" :bytes="combined" :filename="filename" :disabled="busy || !!folder" />
          <StudioDsButton icon="bi-download" :disabled="busy || !!folder" @click="download">Baixar cópia</StudioDsButton>
          <StudioDsButton variant="secondary" icon="bi-layout-split" :disabled="busy || !!folder || guides.length < 2"
            @click="openSplit">Desmembrar abas</StudioDsButton>
        </div>
      </div>
      <p role="alert" class="text-ds-danger workspace-message">{{ error }}</p>
      <p role="status" class="workspace-message">{{ status }}</p>
      <StudioLaudosFlexSplitDialog v-if="splitPlan" :plan="splitPlan" :source-name="filename" :can-undo="!!splitUndo.length"
        :resource-count="splitResources?.size ?? 0" :apply-change="applySplitChange" :undo-change="undoSplitChange"
        :revalidate="revalidateSplit" :load-resources="loadSplitResources" @close="splitPlan = undefined" />
      <StudioDsCard v-if="catalogOpen" id="flex-rule-catalog" class="mt-2" title="Regras do Laudos Flex">
        <p v-if="catalogLoading" role="status">Carregando regras…</p>
        <p v-if="catalogError" role="alert" class="text-ds-danger">{{ catalogError }}</p>
        <details v-for="rule in rules" :key="rule.id + '-' + rule.versao" class="mb-2 rounded-lg border p-3">
          <summary>{{ rule.titulo }} · versão {{ rule.versao }}</summary>
          <p class="mt-2 text-sm">{{ rule.codigo }} · {{ rule.homologacao }} · {{ rule.aplicacao }}</p>
          <dl class="mt-2 space-y-2 text-sm">
            <div><dt class="font-semibold">Fontes</dt><dd>{{ rule.fontes.join(' · ') }}</dd></div>
            <div><dt class="font-semibold">Dependências</dt><dd>{{ rule.dependencias.join(' · ') }}</dd></div>
            <div><dt class="font-semibold">Efeitos</dt><dd>{{ rule.efeitos.join(' · ') }}</dd></div>
          </dl>
        </details>
      </StudioDsCard>
      <StudioDsCard v-if="folder" class="mt-2" title="Selecionar modelo da pasta de origem">
        <p class="break-all text-sm">Pasta: {{ folder.name }}</p>
        <form class="folder-picker mt-2" @submit.prevent="openFile">
          <label v-if="files.length" class="grid gap-1">
            Arquivo Laudos Flex (.DLL)
            <select v-model="chosenFile" class="control" :disabled="busy">
              <option value="" disabled>Escolher arquivo</option>
              <option v-for="file in files" :key="file.name" :value="file.name">{{ file.name }}</option>
            </select>
          </label>
          <p v-else>A listagem automática pode ocultar arquivos .DLL no Windows. Use <strong>Selecionar DLL diretamente</strong>.</p>
          <p class="text-sm">O Studio grava uma cópia de segurança nesta pasta antes de abrir o modelo.</p>
          <div class="workspace-actions">
            <StudioDsButton type="submit" :disabled="!chosenFile || busy" :loading="opening">Abrir e fazer backup</StudioDsButton>
            <StudioDsButton variant="secondary" icon="bi-file-earmark" :disabled="busy" @click="chooseDll">Selecionar DLL diretamente</StudioDsButton>
            <StudioDsButton variant="secondary" :disabled="busy" @click="chooseFolder">Escolher outra pasta</StudioDsButton>
            <StudioDsButton variant="ghost" :disabled="busy && !opening" @click="cancelOpening">{{ opening ? 'Cancelar abertura' : 'Cancelar' }}</StudioDsButton>
          </div>
        </form>
      </StudioDsCard>
      <div :inert="busy || !!folder">
      <StudioLaudosFlexVisualEditor
        ref="visualEditor"
        v-if="model"
        v-show="workspace === 'visual'"
        :key="fileVersion"
        class="mt-2"
        :guides="guides"
        :active="workspace === 'visual'"
        :reserved-variables="[...reservedVariables, ...records?.normals.map(item => item.variable) ?? []]"
        :disabled="busy"
        :validate-addition="validateLayout"
        :optional-decimals="optionalDecimals"
        :prepare-decimals="prepareDecimals"
        :field-patches="fieldPatches"
        :read-properties="readProperties"
        :validate-properties="validateProperties"
        @update:properties="updateProperties"
        :print="records?.print"
        :signature-function-count="functions.filter(fn => fn.recordType === 'FC' && fn.variable.toUpperCase() === 'VR_ASSINATURA').length"
        :validate-print="validatePrint"
        :load-rules="loadRules"
        @update:guides="updateLayout"
        @update:optional-decimals="updateDecimals"
        @update:print="updatePrint"
      />
      <StudioLaudosFlexRecordsEditor v-if="records" v-show="workspace === 'normals'" :key="'normals' + fileVersion"
        class="mt-2" mode="normals" :records="records" :variables="controlVariables" :validate="validateRecords" @update="updateRecords" @pending="unapplied.normals = $event" />
      <StudioLaudosFlexRecordsEditor v-if="records" v-show="workspace === 'options'" :key="'options' + fileVersion"
        class="mt-2" mode="options" :records="records" :variables="controlVariables" :validate="validateRecords" @update="updateRecords" @pending="unapplied.options = $event" />
      <StudioLaudosFlexPrintEditor v-if="records?.print != null" v-show="workspace === 'print'" :key="'print' + fileVersion"
        class="mt-2" :value="records.print" :variable-groups="printVariableGroups" :validate="validatePrint" @update="updatePrint" @pending="unapplied.print = $event" />
      <StudioDsCard v-else-if="model && workspace === 'print'" class="mt-2">
        <p>O modelo não contém um bloco de texto de impressão.</p>
      </StudioDsCard>
      <div v-if="model && workspace === 'functions'" class="mt-4 grid items-start gap-4 lg:grid-cols-[minmax(15rem,1fr)_3fr]">
        <StudioDsCard title="Funções do modelo">
          <label class="grid gap-1">Buscar por variável ou título
            <input v-model="search" type="search" class="control">
          </label>
          <ul class="mt-3 max-h-96 overflow-y-auto">
            <li v-for="fn in matches" :key="fn.start">
              <button type="button" class="function-option" :aria-pressed="fn.start === selected" @click="selected = fn.start">
                <strong>{{ fn.title || fn.variable || 'Função sem título' }}</strong>
                <small>{{ fn.variable }} {{ fn.recordId !== undefined && clickRecords.has(fn.recordId) ? '· Evento Click' : edits.has(fn.start) ? '· Alterada' : '' }}</small>
              </button>
            </li>
          </ul>
          <p v-if="!matches.length">Nenhuma função encontrada.</p>
        </StudioDsCard>
        <StudioDsCard v-if="current" :title="current.title || current.variable || 'Função sem título'">
          <p class="mb-3 break-all">{{ current.variable }}</p>
          <div v-if="currentClick">
            <StudioDsButton class="mb-3" variant="secondary" icon="bi-code-slash" :disabled="busy" @click="editClickFromFunctions">Editar evento Click</StudioDsButton>
            <label class="grid gap-1">Código atual do botão
              <textarea :value="currentClick.clickScript ?? current.body" readonly class="control script" wrap="off" spellcheck="false" />
            </label>
          </div>
          <template v-else>
          <label><input v-model="compare" type="checkbox"> Comparar com o original</label>
          <div class="mt-3 grid gap-3" :class="{ 'xl:grid-cols-2': compare }">
            <label v-if="compare" class="grid gap-1">Corpo original
              <textarea :value="current.body" readonly class="control script" wrap="off" spellcheck="false" />
            </label>
            <label class="grid min-w-0 gap-1">Corpo editável
              <textarea v-model="body" :disabled="busy" class="control script" wrap="off" spellcheck="false" />
            </label>
          </div>
          </template>
        </StudioDsCard>
      </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.flex-workspace { padding: .65rem clamp(.65rem, 1.4vw, 1.5rem); }
.file-toolbar, .workspace-actions { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
.file-toolbar { padding: .5rem .65rem; border: 1px solid var(--ds-divider); border-radius: .5rem; }
.file-picker { flex: none; }
.file-picker:focus-visible { outline: 2px solid var(--ds-primary, Highlight); outline-offset: 2px; }
.file-name { flex: 1 1 14rem; min-width: 0; margin: 0; }
.file-name strong { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.file-name small { display: block; }
.workspace-message { margin: 0; }
.workspace-message:not(:empty) { margin-top: .4rem; }
.folder-picker { display: grid; gap: .6rem; }
.folder-picker select { max-width: min(100%, 44rem); color: inherit; background: var(--ds-surface, Canvas); }

.control, .function-option { border: 1px solid var(--ds-divider, #87929c); border-radius: .4rem; padding: .6rem; background: transparent; color: inherit; }
.script { width: 100%; min-height: 22rem; font-family: monospace; line-height: 1.55; resize: vertical; }
.function-option { display: grid; gap: .2rem; width: 100%; text-align: left; overflow-wrap: anywhere; margin-bottom: .25rem; }
.function-option[aria-pressed="true"] { border-color: currentColor; border-inline-start-width: .3rem; }
</style>
