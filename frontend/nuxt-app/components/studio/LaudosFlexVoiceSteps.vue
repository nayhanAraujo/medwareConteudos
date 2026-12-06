<script setup lang="ts">
import { FlexCommandChoice } from '~/utils/laudosFlexCommands'

const props = defineProps<{
  disabled: boolean
  guideName: string
  selectionSize: number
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
onBeforeUnmount(stop)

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
    <p class="mb-3 text-sm">{{ guideName }} · {{ selectionSize }} campo(s) selecionado(s)</p>
    <StudioVoiceStepControls v-model="transcript" :supported="isSupported" :listening="isListening"
      :busy="false" :disabled="disabled || preparing" custom-instructions action-label="Conferir alteração"
      placeholder="Ex.: mova os campos selecionados 150 para a direita"
      @speak="start" @stop="stop" @apply="prepare" />
    <details class="mt-3 text-sm">
      <summary>Exemplos de instruções</summary>
      <ul class="ml-5 list-disc space-y-1 pt-2">
        <li>Adicione texto curto Observações com variável VR_NOTAS</li>
        <li>Mova os campos selecionados 150 para a direita</li>
        <li>Mova este campo para baixo de Data</li>
        <li>Mova campo selecionado para X 900 Y 1200</li>
        <li>Redimensione campo selecionado para 2700 por 450</li>
        <li>Duplique campo selecionado</li>
        <li>Altere o título do campo selecionado para Observações</li>
        <li>Adicione a estrutura da assinatura</li>
      </ul>
      <p class="mt-2">Use a variável para distinguir campos com o mesmo título. Separe ações com ponto e vírgula.</p>
    </details>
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
  </StudioDsCard>
</template>
