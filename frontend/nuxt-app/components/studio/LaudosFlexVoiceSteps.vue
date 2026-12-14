<script setup lang="ts">
import { FlexCommandChoice } from '~/utils/laudosFlexCommands'
import { filterFlexCommandGuide, type FlexCommandExample } from '~/utils/laudosFlexCommandGuide'

const props = defineProps<{
  disabled: boolean
  guideName: string
  selectionSize: number
  hasGuide: boolean
  hasPrint: boolean
  prepare: (instruction: string, choices: ReadonlyMap<string, number>) => Promise<{
    summaries: string[], comparison?: { before: string, after: string }, apply: () => void
  }>
}>()
const { isSupported, isListening, transcript, start, stop, error: speechError } = useSpeechRecognition()
const review = shallowRef<Awaited<ReturnType<typeof props.prepare>>>()
const preparing = ref(false)
let reviewVersion = 0
const error = ref('')
const status = ref('')
const ambiguity = shallowRef<FlexCommandChoice>()
const chosen = ref<number>()
const choices = new Map<string, number>()
const guideDialog = ref<HTMLDialogElement>()
const panel = ref<HTMLElement>()
const query = ref('')
const commandGroups = computed(() => filterFlexCommandGuide(query.value))
watch([transcript, () => props.guideName], () => {
  reviewVersion++
  review.value = undefined
  ambiguity.value = undefined
  choices.clear()
  status.value = error.value = ''
})
watch(() => props.disabled, disabled => {
  if (disabled && isListening.value) stop()
})
onBeforeUnmount(() => {
  guideDialog.value?.close()
  stop()
})

function openGuide() {
  query.value = ''
  if (!guideDialog.value?.open) guideDialog.value?.showModal()
}

function canUse(example: FlexCommandExample) {
  return !props.disabled && !preparing.value && !isListening.value
    && (example.requirement === 'model' || (example.requirement === 'guide' ? props.hasGuide : props.hasPrint))
}

async function useExample(example: FlexCommandExample) {
  if (!canUse(example)) return
  transcript.value = example.instruction
  guideDialog.value?.close()
  await nextTick()
  panel.value?.querySelector('textarea')?.focus()
}

defineExpose({ openGuide })

async function forwardChat(text:string){
  transcript.value=text
  await nextTick()
  await prepare()
  return error.value || review.value?.summaries.join('\n') || 'Confira as opções de campos no editor Flex.'
}
async function prepare() {
  if (preparing.value) return
  preparing.value = true
  const version = ++reviewVersion
  status.value = error.value = ''
  review.value = undefined
  ambiguity.value = undefined
  try {
    const result = await props.prepare(transcript.value, choices)
    if (version === reviewVersion) review.value = result
  } catch (cause) {
    if (version !== reviewVersion) return
    if (cause instanceof FlexCommandChoice) {
      ambiguity.value = cause
      chosen.value = undefined
    } else error.value = cause instanceof Error ? cause.message : 'Não foi possível conferir a instrução.'
  } finally {
    preparing.value = false
  }
}

function useChoice() {
  if (!ambiguity.value || chosen.value === undefined) return
  choices.set(ambiguity.value.nameToResolve, chosen.value)
  prepare()
}

function apply() {
  if (props.disabled || !review.value) return
  try {
    review.value.apply()
    review.value = undefined
    status.value = 'Alteração aplicada ao modelo.'
  } catch (cause) {
    review.value = undefined
    error.value = cause instanceof Error ? cause.message : 'Não foi possível aplicar a instrução.'
  }
}
</script>

<template>
  <StudioDsCard title="Instrução por voz ou texto">
    <StudioChat :title="guideName || 'Laudos Flex'" :fields="[]" :revision="0" :disabled="disabled || preparing || isListening" :review-ready="!!review" :confirm-review="apply" :decline-review="()=>review=undefined" :forward="forwardChat"/>
    <div ref="panel">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p class="text-sm">{{ guideName }} · {{ selectionSize }} campo(s) selecionado(s)</p>
        <StudioDsButton variant="secondary" icon="bi-question-circle" aria-haspopup="dialog"
          @click="openGuide">Comandos disponíveis</StudioDsButton>
      </div>
      <StudioVoiceStepControls v-model="transcript" :supported="isSupported" :listening="isListening"
        :busy="false" :disabled="disabled || preparing" custom-instructions action-label="Conferir alteração"
        placeholder="Ex.: mova os campos selecionados 150 para a direita"
        @speak="start" @stop="stop" @apply="prepare" />
    </div>
    <div v-if="ambiguity" class="mt-3 rounded-lg border border-ds-divider p-3">
      <label class="grid gap-1 text-sm">{{ ambiguity.message }}
        <select v-model="chosen" class="rounded-lg border border-ds-divider bg-ds-surface p-2">
          <option :value="undefined" disabled>Escolha um campo</option>
          <option v-for="field in ambiguity.choices" :key="field.id" :value="field.id">
            {{ field.title }} · {{ field.variable || 'Item ' + field.id }}
          </option>
        </select>
      </label>
      <StudioDsButton class="mt-2" :disabled="disabled || chosen === undefined" @click="useChoice">Conferir com esse campo</StudioDsButton>
    </div>
    <div v-if="review" class="mt-3 rounded-lg border border-ds-divider p-3">
      <h4 class="font-semibold">Alterações propostas</h4>
      <ul class="my-2 ml-5 list-disc">
        <li v-for="(summary, index) in review.summaries" :key="index">{{ summary }}</li>
      </ul>
      <div v-if="review.comparison" class="my-3 grid gap-3 sm:grid-cols-2">
        <div><h5 class="font-semibold">Antes</h5><p class="whitespace-pre-wrap">{{ review.comparison.before }}</p></div>
        <div><h5 class="font-semibold">Depois</h5><p class="whitespace-pre-wrap">{{ review.comparison.after }}</p></div>
      </div>
      <div class="flex flex-wrap gap-2">
        <StudioDsButton :disabled="disabled" @click="apply">Aplicar alteração</StudioDsButton>
        <StudioDsButton variant="secondary" @click="review = undefined">Cancelar revisão</StudioDsButton>
      </div>
    </div>
    <p v-if="error || speechError" role="alert" class="mt-2 text-ds-danger">{{ error || speechError }}</p>
    <p v-if="status" role="status" class="mt-2">{{ status }}</p>
    <Teleport to="body">
      <dialog ref="guideDialog" class="command-guide" aria-label="Comandos do Laudos Flex">
        <header class="guide-header">
          <div>
            <h2 class="text-lg font-semibold">Comandos do Laudos Flex</h2>
            <p class="text-sm">Fale ou digite uma instrução. Use <strong>Conferir alteração</strong> para revisar antes de aplicar.</p>
          </div>
          <StudioDsButton variant="secondary" @click="guideDialog?.close()">Fechar</StudioDsButton>
        </header>
        <div class="guide-content">
          <label class="mb-3 grid gap-1 text-sm">
            Buscar comando
            <input v-model="query" type="search" class="guide-search" placeholder="Ex.: fonte, assinatura ou zeros" autofocus>
          </label>
          <p class="text-sm">Use o título ou o identificador VR_ do campo. Se o exemplo disser “selecionado”, selecione o campo no formulário.
            Para combinar ações de formulário, separe-as com ponto e vírgula. Faça ajustes de assinatura e de zeros finais em instruções separadas.</p>
          <p class="mt-2 text-sm">Usar um exemplo preenche o campo de instrução e substitui o texto que estiver nele.</p>
          <p v-if="isListening" role="status" class="mt-2 text-sm">Encerre o ditado para inserir um exemplo.</p>
          <p v-if="!commandGroups.length" role="status" class="mt-4 text-sm">Nenhum comando encontrado.</p>
          <section v-for="group in commandGroups" :key="group.title" class="guide-group">
            <h3 class="font-semibold">{{ group.title }}</h3>
            <p v-if="group.note" class="mb-2 text-sm">{{ group.note }}</p>
            <ul class="grid gap-2">
              <li v-for="example in group.examples" :key="example.instruction" class="guide-example">
                <div class="min-w-0">
                  <p class="font-medium">{{ example.title }}</p>
                  <p class="break-words">{{ example.instruction }}</p>
                </div>
                <StudioDsButton variant="secondary" :disabled="!canUse(example)"
                  :aria-label="'Usar exemplo: ' + example.title" @click="useExample(example)">Usar exemplo</StudioDsButton>
              </li>
            </ul>
          </section>
        </div>
      </dialog>
    </Teleport>
  </StudioDsCard>
</template>

<style scoped>
.command-guide { margin: auto; width: min(52rem, calc(100vw - 2rem)); max-height: calc(100dvh - 2rem); padding: 0; border: 1px solid var(--color-ds-divider); border-radius: .75rem; background: var(--color-ds-surface, Canvas); color: var(--color-ds-text, CanvasText); }
.command-guide[open] { display: flex; flex-direction: column; }
.command-guide::backdrop { background: #0008; }
.guide-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; padding: 1rem; border-bottom: 1px solid var(--color-ds-divider); }
.guide-content { min-height: 0; overflow: auto; padding: 1rem; }
.guide-search { width: 100%; padding: .5rem .65rem; border: 1px solid var(--color-ds-divider); border-radius: .45rem; background: inherit; color: inherit; }
.guide-group { margin-top: 1.1rem; }
.guide-example { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: .5rem 1rem; border: 1px solid var(--color-ds-divider); border-radius: .5rem; padding: .6rem .75rem; font-size: .875rem; }
</style>
