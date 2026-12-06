<script setup lang="ts">
import { zipSync } from 'fflate'
import type { prepareFlexSplit } from '~/utils/laudosFlexSplit'
import { flexSplitFields, flexSplitSuggestions, replaceFlexSplitPlaceholder, type FlexSplitChange } from '~/utils/laudosFlexSplitRepair'

const props = defineProps<{
  plan: ReturnType<typeof prepareFlexSplit>, sourceName: string, canUndo: boolean, resourceCount: number
  applyChange: (changes: FlexSplitChange[]) => void, undoChange: () => void,
  revalidate: () => void, loadResources: (files: File[]) => Promise<void>
}>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const busy = ref(false)
const error = ref('')
const status = ref('')
const activeName = ref('')
const issuePosition = ref(0)
const selectedId = ref<number | ''>('')
const reviewing = ref(false)
const crossGuide = ref(false)
const search = ref('')
const suggestionsOpen = ref(false)
const queued = shallowRef<FlexSplitChange[]>([])
const available = computed(() => props.plan.entries.filter(entry => entry.bytes).length)
const activeEntry = computed(() => props.plan.entries.find(entry => entry.name === activeName.value))
const activeIssue = computed(() => activeEntry.value?.issues[issuePosition.value])
const visibleFields = computed(() => activeEntry.value
  ? flexSplitFields(props.plan.fields, activeEntry.value.guideId, crossGuide.value, search.value) : [])
const selectedField = computed(() => visibleFields.value.find(field => field.eligible && field.id === selectedId.value))
const suggestions = computed(() => activeEntry.value && activeIssue.value && suggestionsOpen.value
  ? flexSplitSuggestions(activeIssue.value, visibleFields.value, activeEntry.value.guideId) : [])
const currentChange = computed(() => activeIssue.value && activeEntry.value && selectedField.value
  ? { issue: activeIssue.value, guideId: activeEntry.value.guideId, fieldId: selectedField.value.id, searchOtherGuides: crossGuide.value } : undefined)
const pendingReview = computed(() => currentChange.value ? describeChange(currentChange.value) : undefined)
const batchReview = computed(() => queued.value.map(change => ({ change, description: describeChange(change) })))
onMounted(() => dialog.value?.showModal())
watch(() => props.plan, () => {
  queued.value = []
  resetChoice()
})

function resetChoice() {
  selectedId.value = ''
  reviewing.value = false
  suggestionsOpen.value = false
  crossGuide.value = false
  search.value = ''
}

function describeChange(change: FlexSplitChange) {
  const { issue } = change
  const field = props.plan.fields.find(item => item.id === change.fieldId)
  if (!field || !issue.reference) return
  const previews = replaceFlexSplitPlaceholder(issue.code?.join('\n') ?? '', issue.reference, field.variable).preview
  const affected = props.plan.entries.filter(entry => entry.guideId === change.guideId
    || entry.usedFunctions.includes(issue.sourceFunction ?? '')).map(entry => entry.title)
  return { field, previews, affected }
}

async function resolve(name: string) {
  activeName.value = name
  issuePosition.value = 0
  resetChoice()
  status.value = error.value = ''
  await nextTick()
  dialog.value?.querySelector<HTMLElement>('.resolution h4')?.focus()
}

async function run(operation: () => void | Promise<void>, message: string) {
  if (busy.value) return
  busy.value = true
  status.value = error.value = ''
  try {
    await operation()
    issuePosition.value = 0
    resetChoice()
    status.value = message
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Não foi possível atualizar a prévia.'
  } finally {
    busy.value = false
  }
}

function apply(changes: FlexSplitChange[]) {
  void run(() => props.applyChange(changes), 'Vínculos aplicados ao rascunho. As abas foram revalidadas.')
}

function addToReview() {
  const change = currentChange.value
  if (!reviewing.value || !change) return
  const { sourceFunction, reference } = change.issue
  queued.value = [...queued.value.filter(item => item.issue.sourceFunction !== sourceFunction || item.issue.reference !== reference), change]
  resetChoice()
  status.value = 'Vínculo incluído na revisão em lote.'
}

function toggleCrossGuide() {
  crossGuide.value = !crossGuide.value
  search.value = ''
  selectedId.value = ''
  suggestionsOpen.value = false
}

function selectResources(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length && !queued.value.length) void run(() => props.loadResources(files), 'Recursos de impressão conferidos. Veja o resultado por aba.')
}

async function download(name: string, generate: () => Uint8Array<ArrayBufferLike>, type: string) {
  if (busy.value) return
  busy.value = true
  status.value = error.value = ''
  try {
    const blob = new Blob([Uint8Array.from(generate())], { type })
    const browser = window as Window & { showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle> }
    if (window.isSecureContext && typeof browser.showSaveFilePicker === 'function') {
      const file = await browser.showSaveFilePicker({ suggestedName: name })
      if (file.name.normalize('NFC').toUpperCase() === props.sourceName.normalize('NFC').toUpperCase()) {
        throw new Error('Escolha um nome diferente do original para salvar.')
      }
      const stream = await file.createWritable()
      await stream.write(blob)
      await stream.close()
      status.value = 'Arquivo salvo.'
    } else {
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      status.value = 'Download iniciado.'
    }
  } catch (cause) {
    if (!(cause instanceof DOMException && cause.name === 'AbortError')) {
      error.value = cause instanceof Error ? cause.message : 'Não foi possível baixar o arquivo.'
    }
  } finally {
    busy.value = false
  }
}

function downloadZip() {
  if (props.plan.blocked) return
  const base = props.sourceName.replace(/\.dll$/i, '').slice(0, 88)
  void download(base + '-abas.zip', () => zipSync(Object.fromEntries(props.plan.entries.map(entry => [entry.name, entry.bytes!]))), 'application/zip')
}
</script>

<template>
  <dialog ref="dialog" class="split-dialog" aria-labelledby="flex-split-heading" @close="emit('close')" @cancel="busy && $event.preventDefault()">
    <h2 id="flex-split-heading" class="text-xl font-semibold">Desmembrar abas</h2>
    <p class="mb-3 mt-2 text-sm">{{ plan.entries.length }} abas no rascunho · uma DLL por aba</p>
    <p v-if="plan.blocked" role="alert" class="mb-3 rounded border border-ds-divider p-3 text-sm">
      {{ available }} de {{ plan.entries.length }} abas prontas para baixar individualmente.
      O ZIP completo fica indisponível enquanto houver pendências.
    </p>
    <div v-if="plan.entries.some(entry => entry.printResource)" class="mb-3 flex flex-wrap items-center gap-2 text-sm">
      <label for="flex-split-resources">Conferir arquivos de impressão (.MRD)</label>
      <input id="flex-split-resources" type="file" accept=".mrd" multiple :disabled="busy || !!queued.length" @change="selectResources">
      <span v-if="resourceCount">{{ resourceCount }} arquivo(s) em uso</span>
      <span v-else>Os vínculos internos dos MRDs ainda não foram conferidos.</span>
    </div>
    <ul class="split-list">
      <li v-for="entry in plan.entries" :key="entry.name" class="split-item">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0">
            <h3 class="font-semibold">{{ entry.title || 'Aba sem nome' }}</h3>
            <p class="break-all text-sm">{{ entry.name }}</p>
          </div>
          <StudioDsButton v-if="entry.bytes" variant="secondary" icon="bi-download" :disabled="busy"
            @click="download(entry.name, () => entry.bytes!, 'application/octet-stream')">Baixar DLL</StudioDsButton>
          <StudioDsButton v-else variant="secondary" :disabled="busy" :aria-expanded="activeName === entry.name"
            @click="resolve(entry.name)">Resolver pendências</StudioDsButton>
        </div>
        <p v-if="entry.printResource" class="mt-2 text-sm">
          Impressão vinculada a {{ entry.printResource }}. O arquivo MRD deve estar disponível no Laudos Flex.
        </p>
        <p v-if="entry.omittedPrintTokens" class="mt-2 text-sm">
          {{ entry.omittedPrintTokens }} referência(s) de outras abas retiradas do texto de impressão.
        </p>
        <details v-if="entry.copied.length" class="mt-2 text-sm">
          <summary>{{ entry.copied.length }} campo(s) trazido(s) de outra aba</summary>
          <ul class="ml-5 mt-1 list-disc">
            <li v-for="(field, index) in entry.copied" :key="index">{{ field.name }}<span v-if="field.variable"> · {{ field.variable }}</span> — {{ field.from }}</li>
          </ul>
        </details>
        <details v-if="entry.diagnostics.length" class="mt-2 text-sm text-ds-danger">
          <summary>{{ entry.diagnostics.length }} pendência(s) na aba</summary>
          <ul class="ml-5 mt-1 list-disc">
            <li v-for="diagnostic in entry.diagnostics" :key="diagnostic">{{ diagnostic }}</li>
          </ul>
        </details>
        <section v-if="activeName === entry.name" class="resolution" aria-label="Revisar pendências">
          <h4 tabindex="-1" class="font-semibold">Pendências de {{ entry.title }}</h4>
          <p v-if="!entry.issues.length" class="text-sm">A aba passou pela validação.</p>
          <template v-else>
            <label class="resolution-field">Ocorrência
              <select v-model.number="issuePosition" :disabled="busy" @change="resetChoice">
                <option v-for="(issue, index) in entry.issues" :key="issue.message" :value="index">{{ issue.message }}</option>
              </select>
            </label>
            <template v-if="activeIssue">
              <dl class="mt-2 text-sm">
                <template v-if="activeIssue.reference">
                  <dt class="font-semibold">Referência</dt>
                  <dd>{{ activeIssue.reference }}</dd>
                </template>
                <template v-if="activeIssue.location">
                  <dt class="font-semibold">Usada em</dt>
                  <dd>{{ activeIssue.location }}<span v-if="activeIssue.sourceFunction"> · {{ activeIssue.sourceFunction }}</span></dd>
                </template>
              </dl>
              <ul v-if="activeIssue.candidates.length" class="my-2 ml-5 list-disc text-sm">
                <li v-for="candidate in activeIssue.candidates" :key="candidate.id">
                  {{ candidate.name }} · {{ candidate.variable }} · {{ candidate.guide }} · registro {{ candidate.id }}
                  <span v-if="candidate.duplicate">· duplicado</span>
                </li>
              </ul>
              <template v-if="activeIssue.sourceFunction && plan.fields.length">
                <div v-if="!reviewing" class="mt-2 flex flex-wrap gap-2">
                  <StudioDsButton variant="secondary" :disabled="busy" @click="toggleCrossGuide">
                    {{ crossGuide ? 'Voltar aos campos desta aba' : 'Buscar em outras abas' }}
                  </StudioDsButton>
                  <StudioDsButton variant="secondary" :disabled="busy" :aria-expanded="suggestionsOpen" @click="suggestionsOpen = !suggestionsOpen">
                    Sugerir correções
                  </StudioDsButton>
                </div>
                <label v-if="crossGuide && !reviewing" class="resolution-field">Buscar por título, variável ou aba
                  <input v-model="search" type="search" :disabled="busy" @input="selectedId = ''">
                </label>
                <label v-if="!reviewing" class="resolution-field">Campo que deve fornecer o valor
                  <select v-model="selectedId" :disabled="busy">
                    <option value="">Escolha um campo</option>
                    <option v-for="field in visibleFields" :key="field.id" :value="field.id" :disabled="!field.eligible">
                      {{ field.name }} · {{ field.variable }}<template v-if="crossGuide"> · {{ field.guide }}</template>
                      <template v-if="field.duplicate"> · duplicado (registro {{ field.id }})</template>
                      <template v-else-if="!field.eligible"> · revisão manual</template>
                    </option>
                  </select>
                </label>
                <p v-if="!reviewing && !visibleFields.length" class="mt-2 text-sm">Nenhum campo encontrado neste filtro.</p>
                <div v-if="suggestionsOpen && !reviewing" class="mt-2 text-sm">
                  <p v-if="!suggestions.length">Nenhuma sugestão neste filtro.</p>
                  <ul v-else class="ml-5 list-disc">
                    <li v-for="suggestion in suggestions" :key="suggestion.field.id" class="mb-2">
                      <button type="button" class="underline" :disabled="busy" @click="selectedId = suggestion.field.id">
                        {{ suggestion.field.name }} · {{ suggestion.field.variable }}
                      </button>
                      <p>{{ suggestion.field.guide }} · {{ suggestion.reasons.join(' · ') }}</p>
                      <p v-if="suggestion.tied">Há opções com compatibilidade semelhante. Confira o destino.</p>
                    </li>
                  </ul>
                </div>
                <div v-if="reviewing && pendingReview && currentChange" class="mt-3 rounded border border-ds-divider p-3 text-sm">
                  <p>{{ activeIssue.sourceFunction }} usará {{ pendingReview.field.name }} ({{ pendingReview.field.variable }}).</p>
                  <p>Abas afetadas pela função: {{ pendingReview.affected.join(', ') }}.</p>
                  <p v-if="currentChange.searchOtherGuides">O campo de {{ pendingReview.field.guide }} poderá ser copiado para a DLL das abas que usam a função.</p>
                  <div v-for="(snippet, index) in pendingReview.previews" :key="index" class="change-preview">
                    <p>Antes</p><code>{{ snippet.before }}</code>
                    <p>Depois</p><code>{{ snippet.after }}</code>
                  </div>
                  <div class="mt-2 flex flex-wrap gap-2">
                    <StudioDsButton variant="secondary" :disabled="busy" @click="reviewing = false">Voltar à escolha</StudioDsButton>
                    <StudioDsButton variant="secondary" :disabled="busy" @click="addToReview">Adicionar à revisão em lote</StudioDsButton>
                    <StudioDsButton :disabled="busy || !!queued.length" @click="apply([currentChange])">Aplicar vínculo</StudioDsButton>
                  </div>
                </div>
                <StudioDsButton v-else variant="secondary" class="mt-2" :disabled="busy || !selectedField"
                  @click="reviewing = true">Revisar alteração</StudioDsButton>
              </template>
              <p v-else class="mt-2 text-sm">Revisão manual necessária no editor, no script ou no MRD indicado. Depois de ajustar, reabra a prévia para conferir.</p>
            </template>
          </template>
        </section>
      </li>
    </ul>
    <section v-if="batchReview.length" class="resolution" aria-label="Revisão em lote">
      <h3 class="font-semibold">Revisão em lote ({{ batchReview.length }})</h3>
      <details v-for="({ change, description }, index) in batchReview" :key="change.issue.message" class="mt-2 text-sm">
        <summary>{{ change.issue.sourceFunction }} · {{ change.issue.reference }} → {{ description?.field.variable }}</summary>
        <p>Abas afetadas: {{ description?.affected.join(', ') }}.</p>
        <p v-if="change.searchOtherGuides">Campo de {{ description?.field.guide }}. Pode ser copiado para as DLLs afetadas.</p>
        <div v-for="(snippet, line) in description?.previews" :key="line" class="change-preview">
          <p>Antes</p><code>{{ snippet.before }}</code>
          <p>Depois</p><code>{{ snippet.after }}</code>
        </div>
        <StudioDsButton variant="secondary" :disabled="busy" @click="queued = queued.filter((_, item) => item !== index)">Retirar da revisão</StudioDsButton>
      </details>
      <div class="mt-2 flex flex-wrap gap-2">
        <StudioDsButton variant="secondary" :disabled="busy" @click="queued = []; status = 'Revisão em lote cancelada.'">Cancelar revisão em lote</StudioDsButton>
        <StudioDsButton :disabled="busy" @click="apply(queued)">Aplicar lote revisado</StudioDsButton>
      </div>
    </section>
    <p v-if="error" class="mt-3 text-ds-danger" role="alert">{{ error }}</p>
    <p v-if="status" class="mt-3" role="status">{{ status }}</p>
    <div class="mt-3 flex flex-wrap justify-end gap-2">
      <StudioDsButton v-if="canUndo" variant="secondary" :disabled="busy || !!queued.length"
        @click="run(undoChange, 'Último ajuste de vínculo desfeito. A prévia foi revalidada.')">Desfazer último ajuste</StudioDsButton>
      <StudioDsButton v-if="activeEntry" variant="secondary" :disabled="busy || !!queued.length"
        @click="run(revalidate, 'Prévia revalidada.')">Revalidar</StudioDsButton>
      <StudioDsButton variant="secondary" :disabled="busy" @click="dialog?.close()">Fechar</StudioDsButton>
      <StudioDsButton icon="bi-file-earmark-zip" :disabled="busy || plan.blocked" @click="downloadZip">Baixar todas (.zip)</StudioDsButton>
    </div>
  </dialog>
</template>

<style scoped>
.split-dialog { margin: auto; width: min(52rem, calc(100vw - 2rem)); max-height: calc(100dvh - 2rem); overflow: auto; padding: 1.15rem; border: 1px solid var(--ds-divider, #87929c); border-radius: .65rem; background: var(--ds-surface, Canvas); color: var(--ds-text, CanvasText); }
.split-dialog::backdrop { background: #0008; }
.split-list { display: grid; gap: .5rem; }
.split-item { padding: .65rem; border: 1px solid var(--ds-divider, #87929c); border-radius: .5rem; }
.resolution { margin-top: .65rem; padding: .75rem; border: 1px solid var(--ds-divider, #87929c); border-radius: .5rem; }
.resolution-field { display: grid; gap: .25rem; margin-top: .5rem; font-size: .875rem; }
.resolution-field :is(select, input) { min-width: 0; width: 100%; padding: .35rem; border: 1px solid var(--ds-divider, #87929c); border-radius: .25rem; color: inherit; background: var(--ds-surface, Canvas); }
.change-preview { margin: .5rem 0; }
.change-preview code { display: block; white-space: pre-wrap; overflow-wrap: anywhere; margin-bottom: .25rem; }
</style>
