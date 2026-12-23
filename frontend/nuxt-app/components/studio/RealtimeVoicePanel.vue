<script setup lang="ts">
import {studioActionSummary} from '~/utils/studioActionSummary'
import type { CampoScript } from '~/types/voice'
import type {StudioVariable} from '~/types/studioDraft'
const props = defineProps<{ confirmPositions?: () => void; friendly?: boolean; awaitingChoice?: boolean; sectionName?: string; itemName?: string; audioSuspended?: boolean; catalog?: StudioVariable[]; draftId?: string; context?: { revision: number; sectionId: string | null; itemId: string | null } }>()
const emit = defineEmits<{ normality:[text:string]; active: [value: boolean]; mutating: [value: boolean]; updated: [draft: any, applied: boolean]; temporaryChange: [before: CampoScript[]]; choice: [choice: any]; blocked: [block:any]; fallback: [] }>()
const { connected, listening, starting, saving, speaking, processing, turnPending, error, wakeLoadFailed, measureNotice, activity, proposal, start, pause, listen, stop, confirmSave, setContext, wakeAvailable, wakeState, wakeNotice, wakeDeadline, micLevel, appliedChanges, enableWake, voiceReplies, replying, replyWarning } = useRealtimeVoice({ confirmPositions: props.confirmPositions, interactiveChoices: props.friendly, onNormality:text=>emit("normality",text), draftId: () => props.draftId, onDraft: (draft, applied) => emit('updated', draft, applied), onTemporaryChange: before => emit('temporaryChange', before), onChoice: choice => emit('choice', choice), onBlocked: block=>emit('blocked',block), summarize: (name,result)=>props.friendly ? studioActionSummary(name,result,props.catalog) : '', selection: () => props.context, audioSuspended: () => !!props.audioSuspended, wakeBlocked: () => !!props.awaitingChoice })
const voicePhase = computed(() => {
  if (props.awaitingChoice || props.audioSuspended || !listening.value) return 'idle'
  if (processing.value || wakeState.value === 'processing') return 'processing'
  if (wakeState.value === 'waiting') return 'waiting'
  if (speaking.value) return 'speaking'
  return wakeState.value === 'off' && turnPending.value ? 'processing' : 'ready'
})

const showingConfirmation = ref(false)
let confirmationTimer: ReturnType<typeof setTimeout> | undefined
let displayedChanges = 0
watch([appliedChanges, voicePhase, connected, () => props.awaitingChoice, error], () => {
  const canShow = connected.value && !error.value && !props.awaitingChoice &&
    (voicePhase.value === 'waiting' || (wakeState.value === 'off' && voicePhase.value === 'ready'))
  if (!canShow) {
    clearTimeout(confirmationTimer)
    showingConfirmation.value = false
    if (!connected.value || error.value || props.awaitingChoice) displayedChanges = appliedChanges.value
    return
  }
  if (appliedChanges.value === displayedChanges) return
  displayedChanges = appliedChanges.value
  showingConfirmation.value = true
  clearTimeout(confirmationTimer)
  confirmationTimer = setTimeout(() => { showingConfirmation.value = false }, 2000)
})

const status = computed(() => {
  if (wakeState.value === 'initializing') return 'Carregando modelo de voz para Olá, assistente'
  if (starting.value) return 'Conectando'
  if (error.value && !connected.value) return wakeLoadFailed.value ? 'Falha ao carregar modelo de voz' : 'Falha de conexão'
  if (props.awaitingChoice) return 'Aguardando sua escolha'
  if (props.audioSuspended && listening.value) return 'Escuta em pausa'
  if (showingConfirmation.value) return 'Alteração aplicada'
  if (processing.value || wakeState.value === 'processing') return 'Aplicando alteração'
  if (voicePhase.value === 'processing') return 'Processando instrução'
  if (voicePhase.value === 'speaking') return 'Ouvindo sua fala'
  if (wakeState.value === 'waiting') return 'Aguardando “Olá, assistente”'
  if (wakeState.value === 'command') return 'Pode falar sua alteração'
  return connected.value ? (listening.value ? 'Ouvindo' : 'Microfone pausado') : 'Pronto para ouvir'
})
async function fallback(){await stop();emit('fallback')}
defineExpose({ stop, start: () => start(target.value), listening, wakeState, enableWake: () => enableWake(target.value) })
const models = ref<Array<{ codModelo: number; nome: string }>>([])
const voiceStore = useVoiceSessionStore()
const target = ref<number | null>(null)
watch([connected, starting], () => emit('active', connected.value || starting.value), { immediate: true })
watch([speaking, processing, starting, saving, turnPending, wakeState], () => emit('mutating', speaking.value || processing.value || starting.value || saving.value || turnPending.value || wakeState.value === 'command' || wakeState.value === 'processing'), { immediate: true, flush: 'sync' })
watch([connected, () => props.context], () => { if (props.context) void setContext(props.context).catch(() => {}) }, { deep: true })
onBeforeUnmount(() => {
  clearTimeout(confirmationTimer)
  emit('active', false)
  emit('mutating', false)
})
onMounted(async () => {
  try {
    const result = await useApi().get<{ data: Array<{ codModelo: number; nome: string }> }>('/api/web/modelos?pageSize=100')
    models.value = result.data || []
  } catch { /* Draft editing still works without selecting a persistence target. */ }
})
</script>

<template>
  <StudioDsCard :title="friendly ? 'Assistente de voz' : 'Voz em tempo real · xAI'">
    <p class="mb-3 text-sm text-ds-muted">{{ friendly ? 'Fale a alteração desejada, com pausas naturais, e confira o resultado no modelo.' : 'Fale com pausas naturais. O agente organiza o rascunho enquanto continua ouvindo. Salvar no banco exige sua confirmação.' }}</p>
    <div :class="{ 'voice-mic-controls': friendly }">
    <p v-if="friendly" class="mb-2 text-sm font-semibold">Alterações durante a fala</p>
    <StudioVoiceOrb v-if="friendly && (connected || starting || wakeState !== 'off')"
      :phase="showingConfirmation ? 'applied' : voicePhase"
      :status="status"
      :mic-level="micLevel"
      :deadline="wakeDeadline"
    />
    <p v-else-if="friendly" role="status" class="mb-3 rounded-lg border border-ds-divider p-3 font-semibold">{{ status }}</p>
    <p v-if="friendly && sectionName" class="mb-3 text-sm">Seção selecionada: <strong>{{ sectionName }}</strong></p>
    <div v-if="friendly && itemName" class="mb-3 text-sm">
      <p>Medida selecionada: <strong>{{ itemName }}</strong></p>
      <p class="text-ds-muted">Experimente dizer “Mova esta medida para o início da seção atual”.</p>
    </div>
    <details v-if="friendly && !draftId && !voiceStore.isImported" class="mb-2 text-sm"><summary>Destino para salvar</summary><select v-model="target" aria-label="Modelo de destino" :disabled="connected || starting" class="mt-1 w-full rounded border border-ds-divider bg-ds-surface p-2"><option :value="null">Somente trabalho atual</option><option v-for="model in models" :key="model.codModelo" :value="model.codModelo">{{ model.nome }}</option></select></details>
    <label v-if="!friendly && !draftId && !voiceStore.isImported" class="block text-sm text-ds-text-secondary">Modelo de destino para salvamento (opcional)
      <select v-model="target" :disabled="connected || starting" class="mt-1 mb-3 w-full rounded border border-ds-divider bg-ds-surface p-2">
        <option :value="null">Somente rascunho</option>
        <option v-for="model in models" :key="model.codModelo" :value="model.codModelo">{{ model.nome }}</option>
      </select>
    </label>
    <p v-if="target" class="mb-3 text-xs text-ds-muted">Ao confirmar um salvamento, a composição do modelo selecionado será substituída pelo rascunho atual.</p>
    <label class="mb-2 flex min-h-11 cursor-pointer items-center gap-2 text-sm">
      <input v-model="voiceReplies" type="checkbox" class="size-4 accent-ds-primary">
      <i class="bi bi-volume-up" aria-hidden="true" /> Responder por voz
    </label>
    <p v-if="voiceReplies && (replying || replyWarning)" role="status" class="mb-2 text-sm text-ds-text-secondary">
      {{ replying ? 'Grok está falando' : replyWarning }}
    </p>
    <div class="flex flex-wrap gap-2">
      <StudioDsButton v-if="!connected && wakeState === 'off'" :loading="starting" icon="bi-mic" :class="friendly?'w-full min-h-14 text-lg':''" @click="start(target)">{{ friendly ? 'Iniciar edição por voz' : 'Conectar agente' }}</StudioDsButton>
      <StudioDsButton v-if="friendly && wakeAvailable && !connected && wakeState === 'off'" variant="secondary" :disabled="starting" @click="enableWake(target)">Ativar por “Olá, assistente”</StudioDsButton>
      <StudioDsButton v-if="wakeState !== 'off'" variant="secondary" @click="stop">Desligar escuta de “Olá, assistente”</StudioDsButton>
      <template v-if="connected && wakeState === 'off'">
        <StudioDsButton v-if="listening" variant="secondary" @click="pause">Pausar microfone</StudioDsButton>
        <StudioDsButton v-else variant="success" @click="listen">Retomar microfone</StudioDsButton>
        <StudioDsButton variant="ghost" @click="stop">Encerrar e cancelar pendências</StudioDsButton>
      </template>
    </div>
    </div>
    <p v-if="connected && !friendly" role="status" class="mt-3 text-sm text-ds-text">{{ speaking ? 'Ouvindo sua fala…' : listening ? 'Microfone aberto — aguardando fala' : 'Microfone pausado' }}</p>
    <p v-if="measureNotice && !awaitingChoice" role="alert" class="mt-3 rounded border border-amber-500 p-3 text-sm">{{ measureNotice }}</p>
    <p v-if="wakeNotice" role="status" class="mt-3 text-sm">{{ wakeNotice }}</p>
    <StudioVoiceTips />
    <p v-if="error" role="alert" class="mt-3 text-sm text-ds-danger">{{ error }}</p>
    <button v-if="friendly && error" class="mt-3 rounded border border-ds-divider p-2" @click="fallback">Usar gravação por etapas</button>
    <details v-if="friendly" class="mt-3 text-sm"><summary>Exemplos do que dizer</summary><ul class="mt-2 space-y-2"><li>“Crie uma seção chamada Valvas.”</li><li>“Adicione Altura em Dados do paciente.”</li><li>“Mova Peso para Dados do paciente.”</li></ul><p class="mt-2">Para remover medidas, use o botão Remover no modelo.</p></details>
    <div v-if="proposal" class="mt-4 rounded border border-amber-500 p-3">
      <p class="text-sm">Salvar “{{ proposal.nome }}” no modelo #{{ proposal.modeloId }}? Isso substitui sua composição salva pela revisão {{ proposal.revision }} deste rascunho.</p>
      <StudioDsButton class="mt-2" :loading="saving" @click="confirmSave">Confirmar salvamento no banco</StudioDsButton>
      <StudioDsButton variant="ghost" :disabled="saving" @click="proposal = null">Não salvar</StudioDsButton>
    </div>
    <h3 v-if="friendly && activity.length" class="mt-3 text-sm font-semibold">Últimas alterações</h3>
    <ul aria-live="polite" class="mt-3 space-y-1 text-sm text-ds-muted"><li v-for="(item, i) in activity.filter(item => !friendly || !item.startsWith('Aplicando:')).slice(0,friendly?3:15)" :key="i">{{ item }}</li></ul>
  </StudioDsCard>
</template>
