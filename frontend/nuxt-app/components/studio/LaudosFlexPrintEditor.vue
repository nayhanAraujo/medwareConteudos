<script setup lang="ts">
import { flexPreviewParagraphs, flexPreviewText } from '~/utils/laudosFlexPreview'
import { isFlexRtf, updateFlexPrint, type PrintAction } from '~/utils/laudosFlexPrint'
import { findFlexSignatureBlock, flexSignatureVariables } from '~/utils/laudosFlexSignature'

const props = defineProps<{ value: string, variables: string[], validate: (value: string) => void }>()
const emit = defineEmits<{ update: [string], pending: [boolean] }>()
const raw = ref(props.value)
let draftBase = props.value
const updatedOutsideEditor = ref(false)
watch(() => props.value, next => {
  if (raw.value === draftBase || raw.value === next) {
    raw.value = next
    draftBase = next
    updatedOutsideEditor.value = false
    return
  }
  updatedOutsideEditor.value = next !== draftBase
})
watch(() => raw.value !== props.value, pending => emit('pending', pending))
const sourceDisplay = computed(() => raw.value.replace(/\r\n|\r/g, '\n'))
const display = computed(() => flexPreviewText(raw.value).replace(/\r\n|\r/g, '\n'))
const paragraphs = computed(() => flexPreviewParagraphs(raw.value))
const paragraphText = (items: ReturnType<typeof flexPreviewParagraphs>) => items.map(p => p.runs.map(run => run.text).join(''))
const signatureIndex = computed(() => findFlexSignatureBlock(paragraphText(paragraphs.value)))
const appliedSignature = computed(() => raw.value === props.value ? signatureIndex.value >= 0
  : findFlexSignatureBlock(paragraphText(flexPreviewParagraphs(props.value))) >= 0)
const preview = ref<HTMLTextAreaElement>()
const formatted = ref<HTMLDetailsElement>()
const origin = ref<HTMLDetailsElement>()
const replacement = ref('')
const variable = ref('')
const error = ref('')
const notice = ref('')
const buttons = [
  ['b', 'Negrito'], ['i', 'Itálico'], ['ul', 'Sublinhado'],
  ['ql', 'Esquerda'], ['qc', 'Centralizar'], ['qr', 'Direita'], ['qj', 'Justificar']
] as const
const unknown = computed(() => {
  const known = new Set([...props.variables.map(name => name.toUpperCase()), ...flexSignatureVariables])
  return [...new Set([...display.value.matchAll(/<<(VR_[\p{L}\d_]+)>>/giu)]
    .map(match => match[1]!).filter(name => !known.has(name.toUpperCase())))]
})

async function showSignature() {
  if (formatted.value) formatted.value.open = true
  await nextTick()
  const signature = formatted.value?.querySelector<HTMLElement>('[data-signature-start]')
  signature?.focus({ preventScroll: true })
  signature?.scrollIntoView({ block: 'center' })
}

function resetDraft() {
  raw.value = props.value
  draftBase = props.value
  updatedOutsideEditor.value = false
  error.value = notice.value = ''
}

function edit(action: PrintAction, value?: string) {
  const field = preview.value
  if (!field) return
  const { selectionStart, selectionEnd, selectionDirection } = field
  error.value = notice.value = ''
  try {
    raw.value = updateFlexPrint(raw.value, display.value, selectionStart, selectionEnd, action, value)
    if (action !== 'replace' && action !== 'insert') {
      if (formatted.value) formatted.value.open = true
      field.focus({ preventScroll: true })
      field.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
      notice.value = 'Formatação atualizada na prévia. Use Aplicar texto para incluir no modelo.'
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Falha ao aplicar a alteração.'
    if (origin.value) origin.value.open = true
  }
}

function editSource(event: Event) {
  const value = (event.target as HTMLTextAreaElement).value
  const normalized = sourceDisplay.value
  if (value === normalized) return
  // Map the changed span back into the legacy source, keeping existing line breaks outside it.
  let start = 0
  while (start < value.length && start < normalized.length && value[start] === normalized[start]) start++
  let end = 0
  while (end < value.length - start && end < normalized.length - start
    && value[value.length - end - 1] === normalized[normalized.length - end - 1]) end++
  const matches = [...raw.value.matchAll(/\r\n|[\s\S]/g)]
  const from = matches[start]?.index ?? raw.value.length
  const to = matches[normalized.length - end]?.index ?? raw.value.length
  const newline = raw.value.match(/\r\n|\r|\n/)?.[0] ?? '\r\n'
  raw.value = raw.value.slice(0, from) + value.slice(start, value.length - end).replaceAll('\n', newline) + raw.value.slice(to)
}

function save() {
  if (updatedOutsideEditor.value) return
  try {
    props.validate(raw.value)
    emit('update', raw.value)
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
    <div v-if="appliedSignature" class="signature-status mb-3 flex flex-wrap items-center justify-between gap-2">
      <p role="status">Bloco de assinatura presente no texto de impressão do modelo.</p>
      <StudioDsButton v-if="signatureIndex >= 0" variant="secondary" icon="bi-arrow-down-circle" @click="showSignature">
        Localizar assinatura
      </StudioDsButton>
    </div>
    <p v-if="updatedOutsideEditor" role="alert" class="mb-3 text-sm text-ds-danger">
      O texto do modelo mudou enquanto esta aba tinha uma edição pendente. Seu texto foi preservado. Copie o trecho que deseja manter e descarte a edição para carregar o texto atualizado.
    </p>
    <p class="mb-3 text-sm">Selecione um trecho para formatar. O alinhamento se aplica aos parágrafos que a seleção toca.</p>
    <label class="print-field">Prévia para seleção
      <textarea ref="preview" :value="display" rows="12" readonly />
    </label>
    <div class="print-controls">
      <StudioDsButton v-for="[action, label] in buttons" :key="action" variant="secondary" :disabled="!isFlexRtf(raw)" @click="edit(action)">{{ label }}</StudioDsButton>
    </div>
    <details ref="formatted" class="mt-4" open>
      <summary>Prévia formatada</summary>
      <div class="print-paper">
        <p v-for="(paragraph, index) in paragraphs" :key="index" :style="{ textAlign: paragraph.align }"
          :data-signature-start="index === signatureIndex ? '' : undefined"
          :tabindex="index === signatureIndex ? -1 : undefined"
          :class="{ 'signature-line': signatureIndex >= 0 && index >= signatureIndex && index < signatureIndex + 4 }">
          <span v-for="(run, i) in paragraph.runs" :key="i"
            :class="{ 'is-bold': run.bold, 'is-italic': run.italic, 'is-underlined': run.underline }">{{ run.text }}</span>
        </p>
      </div>
    </details>
    <div class="print-controls">
      <label class="print-field">Texto de substituição<input v-model="replacement"></label>
      <StudioDsButton variant="secondary" @click="edit('replace', replacement)">Substituir seleção</StudioDsButton>
      <label class="print-field">Variável
        <select v-model="variable">
          <option value="" disabled>Selecionar variável</option>
          <option v-for="name in variables" :key="name">{{ name }}</option>
        </select>
      </label>
      <StudioDsButton variant="secondary" :disabled="!variable" @click="edit('insert', '<<' + variable + '>>')">Inserir variável</StudioDsButton>
    </div>
    <p v-if="unknown.length" class="mt-3 text-sm break-words">Referências desconhecidas: {{ unknown.join(', ') }}.</p>
    <details ref="origin" class="mt-4">
      <summary>Origem {{ isFlexRtf(raw) ? 'RTF' : 'do texto' }}</summary>
      <label class="print-field mt-2">Editar origem
        <textarea :value="sourceDisplay" rows="12" spellcheck="false" @input="editSource" />
      </label>
    </details>
    <div class="print-controls">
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
.print-paper { max-height: 26rem; overflow: auto; padding: 1rem; border: 1px solid var(--ds-divider, #87929c); white-space: pre-wrap; overflow-wrap: anywhere; }
.print-paper p { min-height: 1.25em; margin: 0; }
.print-paper .is-bold { font-weight: bold; }
.print-paper .is-italic { font-style: italic; }
.print-paper .is-underlined { text-decoration: underline; }
.signature-status, .signature-line { background: color-mix(in srgb, var(--ds-primary, Highlight) 12%, transparent); }
.signature-status { padding: .5rem .65rem; border-radius: .4rem; }
.signature-line { border-inline-start: 3px solid var(--ds-primary, Highlight); padding-inline-start: .5rem; }
</style>
