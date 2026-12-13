<script setup lang="ts">
import { applyHtmlCommand, inspectStudioHtml, resolveHtmlName, studioHtmlPlacementTargets, validateStudioHtml, canDownloadLegacyHtml, newStudioHtmlErrors, type HtmlDraft, type HtmlOperation, type HtmlPlacementTarget } from '~/utils/studioHtmlDraft'
import { openHtmlDraft, persistHtmlCommand, readHtmlDraft } from '~/utils/studioHtmlDraftStorage'
import type { ValidationResponse } from '~/types/conversion'
import type { StudioVariable } from '~/types/studioDraft'

const props = defineProps<{ conversion: string }>()
const auth = useAuthStore()
const api = useApi()
const { validateContent } = useConversionApi()
const checkHtml = (source: string) => validateStudioHtml(source, html => validateContent('html', html))
const { downloadHtml } = useHtmlPreview()
const { confirm } = useStudioSwal()
const { isSupported, isListening, transcript, start, stop, error: speechError } = useSpeechRecognition()
const canUseVoice = computed(() => auth.can('studio', 'voz'))
const owner = computed(() => auth.user?.codusuario ?? 0)
const draft = shallowRef<HtmlDraft>()
const tab = ref<'visual' | 'code'>('visual')
const inspectorVisible = ref(true)
const code = ref('')
const fileInput = ref<HTMLInputElement>()
const busy = ref(false)
const error = ref('')
const status = ref('')
const validation = shallowRef<ValidationResponse>()
const validationError = ref('')
const validating = ref(false)
let validationRequest = 0
const activeSource = computed(() => tab.value === 'code' ? code.value : draft.value?.source ?? '')
const selectedSection = ref('')
const selectedField = ref('')
const anchor = ref('')
const title = ref('')
const catalog = shallowRef<StudioVariable[]>([])
const query = ref('')
const measure = ref<number>()
const proposal = shallowRef<{ operation: HtmlOperation, draftId: string, revision: number, label: string }>()
const structure = computed(() => inspectStudioHtml(draft.value?.source ?? ''))
const sections = computed(() => structure.value.sections.filter(item => item.editable))
function sectionLabel(group: (typeof structure.value.sections)[number]) {
  const sameName = structure.value.sections.filter(item => item.name === group.name)
  return sameName.length > 1 ? `${group.name} · ${group.id}` : group.name
}
const section = computed(() => structure.value.sections.find(item => item.id === selectedSection.value))
const field = computed(() => section.value?.fields.find(item => item.id === selectedField.value))
const canReview = computed(() => !!draft.value && !busy.value && code.value === draft.value.source)
type MeasureOperation = Extract<HtmlOperation, { type: 'add-field' | 'move-field' }>
const placement = shallowRef<{ operation: MeasureOperation, name: string, trigger: HTMLElement, targets: HtmlPlacementTarget[] }>()
const position = ref(-1)
const positionInput = ref<HTMLSelectElement>()
const targets = computed(() => placement.value?.targets ?? [])
const target = computed(() => targets.value[position.value])
const targetSection = computed(() => sections.value.find(group => group.id === target.value?.section))
const matches = computed(() => {
  const search = normalize(query.value)
  return search ? catalog.value.filter(item => normalize(item.nome + ' ' + item.sigla).includes(search)).slice(0, 30) : []
})

function normalize(value: string) { return value.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase() }

function draftIdentifier() {
  return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('')
}

function accept(result: HtmlDraft | undefined) {
  if (result && result.owner !== owner.value) return
  draft.value = result
  code.value = result?.source ?? ''
  proposal.value = undefined
  cancelPlacement(false)
  validation.value = undefined
}

async function perform(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = status.value = ''
  try { await action() }
  catch (cause) { error.value = cause instanceof Error ? cause.message : 'Não foi possível concluir a ação.' }
  finally { busy.value = false }
}

async function refresh() {
  const user = owner.value
  if (!user) { accept(undefined); return }
  await perform(async () => {
    const result = await readHtmlDraft(user)
    if (user === owner.value) accept(result)
  })
}

onMounted(async () => {
  await refresh()
  if (!draft.value && props.conversion && owner.value && !error.value) await openSource(props.conversion)
})
onBeforeUnmount(stop)
watch(owner, () => { stop(); accept(undefined); catalog.value = []; void refresh() })
watch(transcript, () => { proposal.value = undefined })
watch(tab, () => cancelPlacement(false))
watch([tab, activeSource, draft], () => {
  validationRequest++
  validating.value = false
  validation.value = undefined
  validationError.value = ''
}, { flush: 'sync' })

async function openSource(source: string) {
  const expected = draft.value
  if (expected) {
    const decision = await confirm('Trocar rascunho HTML?', 'O rascunho atual será substituído neste navegador.', {
      confirm: 'Trocar rascunho', cancel: 'Cancelar'
    })
    if (!decision.isConfirmed) return
  }
  await perform(async () => {
    if (!source.trim() || source.length > 2 * 1024 * 1024) throw new Error('Selecione um arquivo HTML UTF-8 de até 2 MiB.')
    const user = owner.value
    const result = await openHtmlDraft(user, {
      id: draftIdentifier(), owner: user, source, original: source, revision: 0, past: [], future: [], history: []
    }, expected)
    accept(result)
    selectedSection.value = selectedField.value = anchor.value = ''
  })
}

async function importFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('Selecione um arquivo HTML UTF-8 de até 2 MiB.')
    await openSource(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer()))
  } catch (cause) {
    error.value = cause instanceof Error && cause.name !== 'TypeError' ? cause.message : 'O arquivo precisa usar codificação UTF-8.'
  }
}

async function submit(operation: HtmlOperation, expected = draft.value) {
  const snapshot = expected
  if (!snapshot) return
  await perform(async () => {
    if (snapshot.id !== draft.value?.id || snapshot.revision !== draft.value?.revision) throw new Error('A revisão mudou. Confira a alteração novamente.')
    const command = { ...operation, commandId: draftIdentifier(), baseRevision: snapshot.revision }
    const candidate = applyHtmlCommand(snapshot, command)
    if (candidate.source.length > 2 * 1024 * 1024) throw new Error('O HTML excedeu 2 MiB.')
    if (candidate.source !== snapshot.source && !['undo', 'redo'].includes(command.type)) {
      const [before, after] = await Promise.all([checkHtml(snapshot.source), checkHtml(candidate.source)])
      const regression = newStudioHtmlErrors(before.errors, after.errors)[0]
      if (regression) { validation.value = after; throw new Error(regression) }
    }
    if (owner.value !== snapshot.owner) throw new Error('Sua sessão mudou. Abra o rascunho novamente.')
    accept(await persistHtmlCommand(snapshot.owner, snapshot.id, command))
    if (selectedField.value) {
      const id = selectedField.value
      const group = structure.value.sections.find(item => item.fields.some(field => field.id === id))
      if (group) choose(group.id, id)
      else choose(selectedSection.value)
    }
    status.value = 'Alteração aplicada ao rascunho.'
  })
}

async function validate() {
  if (!draft.value || busy.value || validating.value) return
  const request = ++validationRequest
  const source = activeSource.value
  validating.value = true
  validation.value = undefined
  validationError.value = ''
  try {
    const result = await checkHtml(source)
    if (request === validationRequest) validation.value = result
  } catch (cause) {
    if (request === validationRequest) validationError.value =
      cause instanceof Error ? cause.message : 'Não foi possível validar o HTML.'
  } finally {
    if (request === validationRequest) validating.value = false
  }
}

async function download() {
  const current = draft.value
  if (!current || !canReview.value || validating.value) return
  await perform(async () => {
    if (current.source !== current.original) {
      const result = await checkHtml(current.source)
      if (draft.value !== current || owner.value !== current.owner) return
      validation.value = result
      if (!result.isValid) {
        const baseline = await checkHtml(current.original)
        if (!canDownloadLegacyHtml(current, baseline.errors, result.errors)) {
          throw new Error('Corrija os erros de validação antes de baixar a revisão editada.')
        }
        if (draft.value !== current || owner.value !== current.owner) return
        const decision = await confirm('Baixar cópia do modelo legado?',
          `A revisão mantém ${result.errors.length} diagnóstico(s) já presentes no arquivo original. A edição de posição não introduziu novos erros.`,
          { confirm: 'Baixar cópia', cancel: 'Voltar' })
        if (!decision.isConfirmed) return
      }
    }
    if (draft.value === current && owner.value === current.owner) downloadHtml(current.source, 'laudo-editado.html')
  })
}

function choose(id: string, item = '') {
  if (placement.value) return
  selectedSection.value = id
  selectedField.value = item
  anchor.value = ''
  title.value = structure.value.sections.find(group => group.id === id)?.name ?? ''
  proposal.value = undefined
}

async function loadCatalog() {
  if (catalog.value.length || busy.value) return
  await perform(async () => {
    const user = owner.value
    const result = await api.get<{ data: StudioVariable[] }>('/api/web/modelos/variaveis')
    if (user === owner.value) catalog.value = result.data
  })
}

function addMeasure(item: StudioVariable, target: string): Extract<MeasureOperation, { type: 'add-field' }> {
  if (item.formula?.trim() || item.dependencias?.length)
    throw new Error('A medida calculada precisa de um mapeamento HTML verificado. Revise pelo código.')
  const sigla = item.sigla.trim().toUpperCase()
  if (!/^(?:VR_)?[A-Z0-9_]+$/.test(sigla)) throw new Error('A variável cadastrada não tem um identificador HTML compatível.')
  return { type: 'add-field', section: target, id: sigla.startsWith('VR_') ? sigla : 'VR_' + sigla, label: item.nome, unit: item.unidade ?? '' }
}

function sectionOperation(label: string, beside: string): HtmlOperation {
  const suffix = label.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, ' ').trim()
    .split(' ').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join('')
  return { type: 'add-section', beside, id: 'Collapse' + suffix, label }
}

function review(operation: HtmlOperation, label: string) {
  if (!draft.value || !canReview.value) return
  try {
    applyHtmlCommand(draft.value, { ...operation, commandId: draftIdentifier(), baseRevision: draft.value.revision })
    proposal.value = { operation, label, draftId: draft.value.id, revision: draft.value.revision }
    error.value = ''
  } catch (cause) { error.value = cause instanceof Error ? cause.message : 'Não foi possível preparar a alteração.' }
}

function reviewInstruction() {
  proposal.value = undefined
  status.value = error.value = ''
  const phrase = transcript.value.trim().replace(/[.!?]+$/, '')
  const fields = sections.value.flatMap(item => item.fields.filter(measure => measure.editable))
  const identifyField = (name: string) => /^(esta|essa) medida$/i.test(name) && field.value ? field.value : resolveHtmlName(name, fields)
  const identifySection = (name: string) => /^(esta|essa) se[çc][ãa]o$/i.test(name) && section.value ? section.value : resolveHtmlName(name, sections.value)
  try {
    if (/^(desfaça|desfazer)$/i.test(phrase)) return review({ type: 'undo' }, 'Desfazer a última alteração')
    if (/^(refaça|refazer)$/i.test(phrase)) return review({ type: 'redo' }, 'Refazer a última alteração')
    const renameSection = /^(?:renomeie|renomear) (?:a seção )?(.+?) para (.+)$/i.exec(phrase)
    if (renameSection) {
      const group = identifySection(renameSection[1]!)
      return review({ type: 'rename-section', id: group.id, label: renameSection[2]! }, `Renomear ${group.name} para ${renameSection[2]}`)
    }
    const moveSection = /^(?:mova|mover) (?:a )?seção (.+?) antes d[ae] (?:seção )?(.+)$/i.exec(phrase)
    if (moveSection) {
      const group = identifySection(moveSection[1]!)
      const position = identifySection(moveSection[2]!)
      return review({ type: 'move-section', id: group.id, before: position.id }, `Mover ${group.name} antes de ${position.name}`)
    }
    const addSection = /^(?:crie|criar) (?:uma |a )?seção (.+?) (?:ao lado d[ae]|após) (?:seção )?(.+)$/i.exec(phrase)
    if (addSection) {
      const group = identifySection(addSection[2]!)
      return review(sectionOperation(addSection[1]!, group.id), `Criar ${addSection[1]} ao lado de ${group.name}`)
    }
    const move = /^(?:mova|mover) (?:a medida )?(.+?) para (?:(?:a|à)\s+)?(?:se[çc][ãa]o\s+)?(.+)$/i.exec(phrase)
    if (move) {
      const item = identifyField(move[1]!)
      const target = identifySection(move[2]!)
      return review({ type: 'move-field', id: item.id, section: target.id }, `Mover ${item.name} para ${target.name}`)
    }
    const remove = /^(?:remova|remover) (?:a medida )?(.+)$/i.exec(phrase)
    if (remove) {
      const item = identifyField(remove[1]!)
      return review({ type: 'remove-field', id: item.id }, `Remover ${item.name}`)
    }
    const add = /^(?:adicione|adicionar) (?:a medida )?(.+?) (?:na|em) (?:seção )?(.+)$/i.exec(phrase)
    if (add) {
      if (!catalog.value.length) throw new Error('Abra o banco de medidas antes de incluir uma medida por voz.')
      const target = identifySection(add[2]!)
      const item = resolveHtmlName(add[1]!, catalog.value.map(item => ({ ...item, id: item.sigla, name: item.nome })))
      return review(addMeasure(item, target.id), `Adicionar ${item.nome} em ${target.name}`)
    }
    throw new Error('Diga “Mova esta medida para a seção Aorta”, “Adicione Peso na seção Dados do paciente”, “Remova esta medida”, “Desfazer” ou “Refazer”.')
  } catch (cause) { error.value = cause instanceof Error ? cause.message : 'Não foi possível interpretar a instrução.' }
}

function startPlacement(operation: MeasureOperation, name: string, event: MouseEvent) {
  if (!canReview.value || !sections.value.length) return
  const positions = studioHtmlPlacementTargets(structure.value, operation.type === 'move-field' ? operation.id : undefined)
  if (!positions.length) {
    error.value = 'Não há outra posição compatível para esta medida.'
    return
  }
  position.value = -1
  error.value = status.value = ''
  proposal.value = undefined
  placement.value = { operation, name, trigger: event.currentTarget as HTMLElement, targets: positions }
  void nextTick(() => positionInput.value?.focus())
}

function cancelPlacement(restoreFocus = true) {
  const previous = placement.value
  placement.value = undefined
  position.value = -1
  if (previous && restoreFocus) void nextTick(() => previous.trigger.focus())
}

function escapePlacement(event: KeyboardEvent) {
  if (!placement.value || busy.value) return
  event.preventDefault()
  event.stopPropagation()
  cancelPlacement()
}

function startAdd(event: MouseEvent) {
  const item = catalog.value.find(item => item.codVariavel === measure.value)
  if (!item) return
  try { startPlacement(addMeasure(item, ''), item.nome, event) }
  catch (cause) { error.value = cause instanceof Error ? cause.message : 'Medida indisponível.' }
}

async function applyPlacement() {
  const pending = placement.value
  const selected = target.value
  if (!pending || !selected || !canReview.value) return
  const { section, before, atStart } = selected
  await submit({ ...pending.operation, section, before, atStart })
  if (!placement.value) {
    choose(section, pending.operation.id)
    await nextTick()
    if (pending.trigger.isConnected) pending.trigger.focus()
  }
}

async function applyProposal() {
  const current = draft.value
  const next = proposal.value
  if (!current || !next || next.draftId !== current.id || next.revision !== current.revision) {
    error.value = 'A revisão mudou. Confira a instrução novamente.'
    return
  }
  await submit(next.operation, current)
}
</script>

<template>
  <div class="grid gap-4" @keydown.esc="escapePlacement">
    <div class="flex flex-wrap gap-2">
      <input ref="fileInput" type="file" accept=".html,.htm,text/html" hidden @change="importFile">
      <StudioDsButton icon="bi-folder2-open" :disabled="busy || !owner" @click="fileInput?.click()">Abrir HTML local</StudioDsButton>
      <StudioDsButton v-if="conversion && conversion !== draft?.original" variant="secondary" :disabled="busy" @click="openSource(conversion)">Abrir conversão atual</StudioDsButton>
      <StudioDsButton v-if="draft" variant="secondary" :disabled="busy" @click="refresh">Recarregar rascunho</StudioDsButton>
      <StudioDsButton v-if="draft" variant="secondary" :disabled="busy" :loading="validating" @click="validate">{{ validating ? 'Validando…' : 'Validar' }}</StudioDsButton>
      <StudioDsButton v-if="draft" variant="secondary" icon="bi-download" :disabled="!canReview || validating" @click="download">Baixar HTML</StudioDsButton>
    </div>
    <div class="flex flex-wrap items-baseline gap-x-3 text-sm" aria-live="polite">
      <span v-if="validating">Validando {{ tab === 'code' ? 'o código aberto' : 'a revisão salva' }}…</span>
      <span v-else-if="validationError" class="text-ds-danger">{{ validationError }}</span>
      <template v-else-if="validation">
        <span>{{ validation.isValid ? 'HTML válido' : 'HTML com erros' }} · {{ validation.errors.length }} erro(s) · {{ validation.warnings.length }} aviso(s)</span>
        <a href="#studio-html-validation" class="underline">Ver detalhes da validação</a>
      </template>
    </div>
    <p v-if="error" role="alert" class="text-sm text-ds-danger">{{ error }}</p>
    <p v-if="status" role="status" class="text-sm">{{ status }}</p>
    <p v-if="!draft">Abra um modelo HTML para editar seus campos e seções.</p>
    <template v-else>
      <div class="flex flex-wrap items-center gap-2">
        <StudioDsButton :variant="tab === 'visual' ? 'primary' : 'secondary'" :aria-pressed="tab === 'visual'" @click="tab = 'visual'">Edição visual</StudioDsButton>
        <StudioDsButton :variant="tab === 'code' ? 'primary' : 'secondary'" :aria-pressed="tab === 'code'" @click="tab = 'code'">Código</StudioDsButton>
        <StudioDsButton variant="ghost" :disabled="!canReview || !draft.past.length" @click="submit({ type: 'undo' })">Desfazer</StudioDsButton>
        <StudioDsButton variant="ghost" :disabled="!canReview || !draft.future.length" @click="submit({ type: 'redo' })">Refazer</StudioDsButton>
        <p class="text-sm text-ds-muted">Rascunho neste navegador · Revisão {{ draft.revision }}</p>
      </div>
      <StudioDsCard v-if="tab === 'code'" title="Código HTML">
        <textarea v-model="code" aria-label="Código HTML" class="studio-html-control min-h-96 w-full font-mono text-xs" spellcheck="false" />
        <StudioDsButton :disabled="busy || code === draft.source" @click="submit({ type: 'source', source: code })">Aplicar código</StudioDsButton>
      </StudioDsCard>
      <template v-else>
        <StudioDsCard v-if="canUseVoice" title="Editar por voz ou texto" :inert="!!placement">
          <div class="grid gap-2">
            <label>Instrução<textarea v-model="transcript" class="studio-html-control w-full" placeholder="Mova esta medida para a seção Aorta" /></label>
            <p v-if="speechError" role="alert" class="text-sm text-ds-danger">Não foi possível captar a fala. Você pode digitar a instrução.</p>
            <div class="flex flex-wrap gap-2">
              <StudioDsButton v-if="isSupported" variant="secondary" icon="bi-mic" :disabled="busy" @click="isListening ? stop() : start()">{{ isListening ? 'Parar ditado' : 'Ditar instrução' }}</StudioDsButton>
              <StudioDsButton :disabled="!canReview || !transcript.trim() || isListening" @click="reviewInstruction">Conferir instrução</StudioDsButton>
            </div>
          </div>
        </StudioDsCard>
        <StudioDsCard v-if="proposal" title="Conferir alteração">
          <p class="mb-2">{{ proposal.label }}</p>
          <div class="flex flex-wrap gap-2">
            <StudioDsButton variant="secondary" @click="proposal = undefined">Cancelar</StudioDsButton>
            <StudioDsButton :disabled="!canReview" @click="applyProposal">Aplicar alteração</StudioDsButton>
          </div>
        </StudioDsCard>
        <p v-if="code !== draft.source" role="status" class="text-sm">Aplique as alterações da aba Código para editar no painel visual.</p>
        <p v-if="!sections.length || structure.unclassified.length" class="text-sm">
          Seções ambíguas e campos sem seção reconhecida podem ser editados na aba Código.
        </p>
        <div class="flex justify-end">
          <StudioDsButton variant="secondary" icon="bi-layout-sidebar-reverse" aria-controls="studio-html-inspector" :disabled="!!placement"
            :aria-expanded="inspectorVisible" @click="inspectorVisible = !inspectorVisible">
            {{ inspectorVisible ? 'Recolher painel de edição' : 'Mostrar painel de edição' }}
          </StudioDsButton>
        </div>
        <div class="grid min-w-0 items-start gap-4"
          :class="inspectorVisible ? 'min-[1600px]:grid-cols-[minmax(0,1fr)_16rem]' : ''">
          <StudioDsCard title="Prévia estática" class="min-w-0">
            <div v-if="placement" class="mb-3 grid gap-2">
              <p class="font-semibold">{{ placement.operation.type === 'add-field' ? 'Adicionar' : 'Mover' }} {{ placement.name }}</p>
              <div>
                <label for="studio-html-position">Posição no laudo</label>
                <select id="studio-html-position" ref="positionInput" v-model="position" class="studio-html-control w-full" :disabled="busy">
                  <option :value="-1">Selecione aqui ou na prévia</option>
                  <optgroup v-for="group in sections" :key="group.id" :label="sectionLabel(group)">
                    <template v-for="(option, index) in targets" :key="index">
                      <option v-if="option.section === group.id" :value="index">{{ option.label }}</option>
                    </template>
                  </optgroup>
                </select>
              </div>
              <p v-if="target && targetSection" aria-live="polite" class="text-sm">
                {{ sectionLabel(targetSection) }} · {{ target.label }}
              </p>
              <div class="flex flex-wrap gap-2">
                <StudioDsButton variant="secondary" :disabled="busy" @click="cancelPlacement()">Cancelar</StudioDsButton>
                <StudioDsButton :disabled="!target || !canReview" :loading="busy" @click="applyPlacement">Aplicar</StudioDsButton>
              </div>
            </div>
            <StudioHtmlDraftPreview :source="draft.source" :structure="structure"
              :section="selectedSection" :field="selectedField" :positions="targets" :position="position"
              @select="choose" @place="!busy && (position = $event)" @cancel="!busy && cancelPlacement()" />
          </StudioDsCard>
          <div v-show="inspectorVisible" id="studio-html-inspector" class="grid min-w-0 content-start gap-4" :inert="!!placement">
          <StudioDsCard>
            <details>
              <summary class="cursor-pointer font-semibold">Seções e campos</summary>
            <ul class="space-y-2">
              <li v-for="group in structure.sections" :key="group.id + group.node.sourceCodeLocation?.startOffset">
                <button type="button" class="studio-html-choice font-semibold" :aria-pressed="section?.id === group.id" @click="choose(group.id)">{{ sectionLabel(group) }}</button>
                <ul class="pl-3">
                  <li v-for="(item, index) in group.fields" :key="item.id + index">
                    <button type="button" class="studio-html-choice text-sm" :aria-pressed="field?.id === item.id" @click="choose(group.id, item.id)">{{ item.name }}</button>
                  </li>
                </ul>
              </li>
              <li v-for="(id, index) in structure.unclassified" :key="id + index" class="break-all text-sm">{{ id }} · Código</li>
            </ul>
            </details>
          </StudioDsCard>
          <StudioDsCard title="Propriedades">
            <div v-if="section" class="grid gap-2">
              <p class="font-semibold">{{ field?.name || section.name }}</p>
              <p class="break-all text-sm">{{ field?.id || section.id }}</p>
              <p v-if="field" class="text-sm">{{ field.unit || 'Sem unidade identificada' }} · {{ field.readOnly ? 'Somente leitura' : 'Preenchimento manual' }} · {{ field.inputType }}</p>
              <p v-if="!section.editable || (field && !field.editable)" class="text-sm">{{ field?.reason || section.reason }} Edite pela aba Código.</p>
              <template v-else-if="field">
                <StudioDsButton variant="secondary" :disabled="!canReview" @click="startPlacement({ type: 'move-field', id: field.id, section: section.id }, field.name, $event)">Mover campo</StudioDsButton>
                <StudioDsButton variant="danger" :disabled="!canReview" @click="review({ type: 'remove-field', id: field.id }, 'Remover ' + field.name)">Propor remoção</StudioDsButton>
              </template>
              <template v-else>
                <label>Título<input v-model="title" class="studio-html-control w-full"></label>
                <StudioDsButton variant="secondary" :disabled="!canReview || !title.trim()" @click="submit({ type: 'rename-section', id: section.id, label: title })">Renomear seção</StudioDsButton>
                <StudioDsButton variant="secondary" :disabled="!canReview || !title.trim()" @click="submit(sectionOperation(title, section.id))">Criar seção ao lado</StudioDsButton>
                <label>Mover antes de<select v-model="anchor" class="studio-html-control w-full">
                  <option value="">Selecione uma seção</option>
                  <option v-for="group in sections.filter(item => item.id !== section?.id)" :key="group.id" :value="group.id">{{ sectionLabel(group) }}</option>
                </select></label>
                <StudioDsButton variant="secondary" :disabled="!canReview || !anchor" @click="submit({ type: 'move-section', id: section.id, before: anchor })">Mover seção</StudioDsButton>
              </template>
            </div>
            <p v-else>Selecione uma seção ou medida na prévia.</p>
          </StudioDsCard>
          <StudioDsCard v-if="sections.length" title="Banco de medidas">
            <div class="grid gap-2">
              <StudioDsButton v-if="!catalog.length" variant="secondary" :disabled="busy" @click="loadCatalog">Abrir banco de medidas</StudioDsButton>
              <template v-else>
                <label>Buscar medida<input v-model="query" class="studio-html-control w-full" @input="measure = undefined"></label>
                <div>
                  <label for="studio-html-catalog-measure">Medida</label>
                  <select id="studio-html-catalog-measure" v-model="measure" class="studio-html-control w-full">
                    <option :value="undefined">Selecione uma medida</option>
                    <option v-for="item in matches" :key="item.codVariavel" :value="item.codVariavel">{{ item.nome }} · {{ item.sigla }}</option>
                  </select>
                </div>
                <StudioDsButton variant="secondary" :disabled="!canReview || !measure" @click="startAdd">Adicionar medida</StudioDsButton>
              </template>
            </div>
          </StudioDsCard>
        </div>
        </div>
      </template>
      <StudioDsCard v-if="validation" id="studio-html-validation" title="Validação">
        <StudioValidationPanel :validation="validation" format="html" />
      </StudioDsCard>
    </template>
  </div>
</template>

<style scoped>
.studio-html-control, .studio-html-choice {
  min-height: 44px;
  border: 1px solid var(--ds-divider);
  border-radius: .5rem;
  background: var(--ds-surface);
  color: var(--ds-text);
  padding: .5rem;
  overflow-wrap: anywhere;
}
.studio-html-choice { display: block; width: 100%; text-align: start; }
.studio-html-choice[aria-pressed="true"] { border-color: var(--ds-primary); background: var(--ds-surface-elevated); }
.studio-html-control:focus-visible, .studio-html-choice:focus-visible { outline: 2px solid var(--ds-primary); outline-offset: 2px; }
</style>
