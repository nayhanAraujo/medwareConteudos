<script setup lang="ts">
import { flexPreviewText } from '~/utils/laudosFlexPreview'
import { flexPrintInputRange, flexPrintMarkerAtDeleteEdge, isFlexRtf, searchFlexPrintVariableGroups, updateFlexPrint, type FlexPrintVariableGroup, type PrintAction } from '~/utils/laudosFlexPrint'
import { flexSignatureSelection } from '~/utils/laudosFlexSignature'
import { searchNativeFlexPrintVariables } from '~/utils/laudosFlexNativeVariables'
import { isDesktopFlexVariable } from '~/utils/laudosFlexSplitDependencies'

const props = defineProps<{ value: string, variableGroups: FlexPrintVariableGroup[], validate: (value: string) => void }>()
const emit = defineEmits<{ update: [string], pending: [boolean] }>()
type PrintSelection = { start: number, end: number, direction: HTMLTextAreaElement['selectionDirection'] }
type PrintSnapshot = { raw: string, selection: PrintSelection }
const history = shallowRef<PrintSnapshot[]>([])
const raw = ref(props.value)
let draftBase = props.value
const updatedOutsideEditor = ref(false)
watch(() => props.value, next => {
  if (raw.value === draftBase || raw.value === next) {
    if (next !== draftBase) history.value = []
    raw.value = next
    draftBase = next
    updatedOutsideEditor.value = false
    return
  }
  updatedOutsideEditor.value = next !== draftBase
})
watch(() => raw.value !== props.value, pending => emit('pending', pending))
const display = computed(() => flexPreviewText(raw.value, true).replace(/\r\n|\r/g, '\n'))
const signature = computed(() => flexSignatureSelection(display.value))
const preview = ref<HTMLTextAreaElement>()
const origin = ref<HTMLDialogElement>()
const originSource = ref<HTMLTextAreaElement>()
const copyStatus = ref('')
const variable = ref('')
const modelQuery = ref('')
const modelMatches = computed(() => searchFlexPrintVariableGroups(props.variableGroups, modelQuery.value))
watch(modelMatches, groups => {
  if (!groups.some(group => group.names.includes(variable.value))) variable.value = ''
})
const nativeVariable = ref('')
const nativeQuery = ref('')
const nativeMatches = computed(() => searchNativeFlexPrintVariables(nativeQuery.value))
watch(nativeMatches, matches => {
  if (!matches.some(name => name === nativeVariable.value)) nativeVariable.value = ''
})
const error = ref('')
const notice = ref('')
const buttons = [
  ['b', 'Negrito'], ['i', 'Itálico'], ['ul', 'Sublinhado'],
  ['ql', 'Esquerda'], ['qc', 'Centralizar'], ['qr', 'Direita'], ['qj', 'Justificar']
] as const
const unknown = computed(() => {
  const known = new Set(props.variableGroups.flatMap(group => group.names.map(name => name.toUpperCase())))
  return [...new Set([...display.value.matchAll(/<<\s*(VR_[\p{L}\d_]+)\s*>>/giu)]
    .map(match => match[1]!).filter(name => !known.has(name.toUpperCase()) && !isDesktopFlexVariable(name)))]
})

function showSignature() {
  const field = preview.value
  const target = signature.value
  if (!field || !target) return
  field.focus()
  field.setSelectionRange(target.start, target.end)
  const lineHeight = parseFloat(getComputedStyle(field).lineHeight)
  field.scrollTop = Math.max(0, target.line * lineHeight - field.clientHeight / 3)
}

function showOrigin() {
  copyStatus.value = ''
  origin.value?.showModal()
}

async function copyOrigin() {
  try {
    await navigator.clipboard.writeText(raw.value)
    copyStatus.value = 'Origem copiada.'
  } catch {
    originSource.value?.focus()
    originSource.value?.select()
    copyStatus.value = 'Origem selecionada. Use Ctrl+C ou o comando Copiar.'
  }
}

function resetDraft() {
  history.value = []
  raw.value = props.value
  draftBase = props.value
  updatedOutsideEditor.value = false
  error.value = notice.value = ''
}

function selectionOf(field: HTMLTextAreaElement): PrintSelection {
  return { start: field.selectionStart, end: field.selectionEnd, direction: field.selectionDirection }
}

function applyEdit(next: string, selection: PrintSelection) {
  if (next === raw.value) return
  history.value = [...history.value.slice(-99), { raw: raw.value, selection }]
  raw.value = next
}

async function undoEdit() {
  const field = preview.value
  const snapshot = history.value.at(-1)
  previewSelection = undefined
  if (!field || !snapshot) {
    if (field && field.value !== display.value) field.value = display.value
    return
  }
  history.value = history.value.slice(0, -1)
  raw.value = snapshot.raw
  error.value = ''
  notice.value = 'Edição desfeita.'
  await nextTick()
  if (field.value !== display.value) field.value = display.value
  field.focus({ preventScroll: true })
  const { start, end, direction } = snapshot.selection
  field.setSelectionRange(start, end, direction)
}

async function edit(action: PrintAction, value?: string) {
  const field = preview.value
  if (!field) return
  const { selectionStart, selectionEnd, selectionDirection } = field
  error.value = notice.value = ''
  try {
    applyEdit(updateFlexPrint(raw.value, display.value, selectionStart, selectionEnd, action, value),
      { start: selectionStart, end: selectionEnd, direction: selectionDirection })
    await nextTick()
    field.focus({ preventScroll: true })
    if (action === 'insert') {
      const caret = selectionEnd + (value?.length ?? 0)
      field.setSelectionRange(caret, caret)
      notice.value = 'Variável inserida. Use Aplicar texto para incluir no modelo.'
    } else {
      field.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
      notice.value = 'Formatação atualizada. Use Aplicar texto para incluir no modelo.'
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Falha ao aplicar a alteração.'
  }
}

let previewSelection: PrintSelection | undefined
let composing = false

function rememberPreviewSelection(event: Event) {
  if (composing) return
  previewSelection = selectionOf(event.target as HTMLTextAreaElement)
}

function beforePreviewInput(event: InputEvent) {
  if (composing) return
  if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
    if (!event.cancelable) return
    event.preventDefault()
    if (event.inputType === 'historyUndo') void undoEdit()
    return
  }
  rememberPreviewSelection(event)
  const field = event.target as HTMLTextAreaElement
  const selection = previewSelection!
  if (selection.start !== selection.end || !event.cancelable) return
  const backward = event.inputType === 'deleteContentBackward'
  if (!backward && event.inputType !== 'deleteContentForward') return
  const marker = flexPrintMarkerAtDeleteEdge(display.value, selection.start, backward)
  if (!marker) return
  event.preventDefault()
  previewSelection = undefined
  error.value = notice.value = ''
  try {
    applyEdit(updateFlexPrint(raw.value, display.value, marker.start, marker.end, 'replace'), selection)
    void nextTick(() => field.setSelectionRange(marker.start, marker.start))
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Falha ao remover a variável.'
  }
}

function onEditorKeydown(event: KeyboardEvent) {
  if (composing || event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey
    || event.key.toLowerCase() !== 'z') return
  event.preventDefault()
  event.stopPropagation()
  void undoEdit()
}

function editPreview(event: Event) {
  if (composing) return
  const field = event.target as HTMLTextAreaElement
  const inputType = (event as InputEvent).inputType
  if (inputType === 'historyUndo') {
    void undoEdit()
    return
  }
  if (inputType === 'historyRedo') {
    field.value = display.value
    return
  }
  const previous = display.value
  const selection = previewSelection
  previewSelection = undefined
  if (field.value === previous) return
  error.value = notice.value = ''
  const change = flexPrintInputRange(previous, field.value, selection?.start ?? field.selectionStart, field.selectionEnd)
  try {
    applyEdit(updateFlexPrint(raw.value, previous, change.start, change.end, 'replace', change.value),
      selection ?? { start: change.start, end: change.end, direction: 'none' })
  } catch (cause) {
    field.value = previous
    field.setSelectionRange(selection?.start ?? change.start, selection?.end ?? change.end, selection?.direction)
    error.value = cause instanceof Error ? cause.message : 'Falha ao editar a prévia.'
  }
}

function startPreviewComposition(event: CompositionEvent) {
  rememberPreviewSelection(event)
  composing = true
}

function endPreviewComposition(event: CompositionEvent) {
  composing = false
  editPreview(event)
}

function save() {
  if (updatedOutsideEditor.value) return
  try {
    props.validate(raw.value)
    emit('update', raw.value)
    history.value = []
    error.value = ''
    notice.value = 'Texto de impressão aplicado ao modelo.'
  } catch (cause) {
    notice.value = ''
    error.value = cause instanceof Error ? cause.message : 'Falha ao aplicar o texto.'
  }
}
</script>

<template>
  <StudioDsCard title="Texto de impressão">
    <div v-if="signature" class="signature-status mb-3 flex flex-wrap items-center justify-between gap-2">
      <p role="status">Bloco de assinatura presente no texto de impressão do modelo.</p>
      <StudioDsButton variant="secondary" icon="bi-arrow-down-circle" @click="showSignature">
        Localizar assinatura
      </StudioDsButton>
    </div>
    <p v-if="updatedOutsideEditor" role="alert" class="mb-3 text-sm text-ds-danger">
      O texto do modelo mudou enquanto esta aba tinha uma edição pendente. Seu texto foi preservado. Copie o trecho que deseja manter e descarte a edição para carregar o texto atualizado.
    </p>
    <p id="flex-print-preview-help" class="mb-3 text-sm">Selecione uma variável inteira para apagá-la. Use Ctrl+Z para desfazer uma edição do rascunho e Aplicar texto para confirmar.</p>
    <label class="print-field">Edição do texto
      <textarea ref="preview" :value="display" rows="14" wrap="off" aria-describedby="flex-print-preview-help"
        @keydown="onEditorKeydown" @beforeinput="beforePreviewInput" @input="editPreview"
        @compositionstart="startPreviewComposition" @compositionend="endPreviewComposition" />
    </label>
    <div class="print-controls">
      <StudioDsButton variant="secondary" icon="bi-arrow-counterclockwise" :disabled="!history.length" @click="undoEdit">Desfazer</StudioDsButton>
      <StudioDsButton v-for="[action, label] in buttons" :key="action" variant="secondary" :disabled="!isFlexRtf(raw)" @click="edit(action)">{{ label }}</StudioDsButton>
    </div>
    <div class="print-controls">
      <label class="print-field variable-filter-field">Buscar variável do modelo
        <input v-model="modelQuery" type="search" placeholder="Ex.: peso ou altura"
          aria-controls="flex-model-print-variable" autocomplete="off" />
      </label>
      <label class="print-field variable-filter-field">Variável do modelo
        <select id="flex-model-print-variable" v-model="variable" :disabled="!modelMatches.length">
          <option value="" disabled>Selecionar variável</option>
          <optgroup v-for="group in modelMatches" :key="group.id" :label="group.label">
            <option v-for="name in group.names" :key="name" :value="name">{{ name }}</option>
          </optgroup>
        </select>
      </label>
      <StudioDsButton variant="secondary" :disabled="!variable" @click="edit('insert', '<<' + variable + '>>')">Inserir do modelo</StudioDsButton>
    </div>
    <p v-if="!modelMatches.length" role="status" class="mt-2 text-sm">Nenhuma variável do modelo encontrada.</p>
    <div class="print-controls">
      <label class="print-field variable-filter-field">Buscar variável nativa
        <input v-model="nativeQuery" type="search" placeholder="Ex.: paciente, CRM ou assinatura"
          aria-controls="flex-native-print-variable" autocomplete="off" />
      </label>
      <label class="print-field variable-filter-field">Variável nativa de impressão
        <select id="flex-native-print-variable" v-model="nativeVariable" :disabled="!nativeMatches.length">
          <option value="" disabled>Selecionar variável nativa</option>
          <option v-for="name in nativeMatches" :key="name" :value="name">{{ name }}</option>
        </select>
      </label>
      <StudioDsButton variant="secondary" :disabled="!nativeVariable" @click="edit('insert', '<<' + nativeVariable + '>>')">Inserir nativa</StudioDsButton>
    </div>
    <p v-if="!nativeMatches.length" role="status" class="mt-2 text-sm">Nenhuma variável nativa encontrada.</p>
    <p v-if="unknown.length" class="mt-3 text-sm break-words">Referências desconhecidas: {{ unknown.join(', ') }}.</p>
    <dialog ref="origin" class="origin-dialog" aria-labelledby="flex-print-origin-title">
      <h2 id="flex-print-origin-title" class="font-manrope text-lg font-semibold">Origem {{ isFlexRtf(raw) ? 'RTF' : 'do texto' }}</h2>
      <label class="print-field mt-2">Conteúdo original do rascunho
        <textarea ref="originSource" :value="raw" rows="14" wrap="off" readonly spellcheck="false" />
      </label>
      <div class="print-controls">
        <StudioDsButton variant="secondary" icon="bi-copy" @click="copyOrigin">Copiar origem</StudioDsButton>
        <StudioDsButton variant="secondary" autofocus @click="origin?.close()">Fechar</StudioDsButton>
      </div>
      <p role="status" class="mt-2 text-sm">{{ copyStatus }}</p>
    </dialog>
    <div class="print-controls">
      <StudioDsButton variant="secondary" icon="bi-code-slash" aria-haspopup="dialog" @click="showOrigin">
        Ver origem {{ isFlexRtf(raw) ? 'RTF' : 'do texto' }}
      </StudioDsButton>
      <StudioDsButton :disabled="raw === props.value || updatedOutsideEditor" @click="save">Aplicar texto</StudioDsButton>
      <StudioDsButton variant="ghost" :disabled="raw === props.value" @click="resetDraft">Descartar edição</StudioDsButton>
    </div>
    <p v-if="error" role="alert" class="mt-3 text-ds-danger">{{ error }}</p>
    <p v-if="notice" role="status" class="mt-3">{{ notice }}</p>
  </StudioDsCard>
</template>

<style scoped>
.print-field { display: grid; gap: .3rem; min-width: 0; }
.print-field :is(textarea, input, select) { width: 100%; border: 1px solid var(--ds-divider, #87929c); border-radius: .4rem; padding: .5rem; background: var(--ds-surface, Canvas); color: inherit; }
.print-field textarea { font-family: monospace; }
.print-controls { display: flex; flex-wrap: wrap; align-items: end; gap: .45rem; margin-top: .6rem; }
.print-field :is(select, input[type='search']) { min-height: 44px; max-width: 100%; }
.variable-filter-field { width: min(100%, 20rem); }
.variable-filter-field :is(input, select):focus-visible { outline: 2px solid var(--ds-primary, Highlight); outline-offset: 2px; }
.print-field textarea { resize: vertical; line-height: 1.5; }
.signature-status { padding: .5rem .65rem; border-radius: .4rem; background: color-mix(in srgb, var(--ds-primary, Highlight) 12%, transparent); }
.origin-dialog {
  margin: auto; width: min(54rem, calc(100vw - 1.5rem)); max-height: calc(100dvh - 1.5rem); overflow: auto;
  padding: 1rem; border: 1px solid var(--ds-divider, #87929c); border-radius: .75rem;
  background: var(--ds-surface, Canvas); color: var(--ds-text, CanvasText);
}
.origin-dialog::backdrop { background: #0008; }
</style>
