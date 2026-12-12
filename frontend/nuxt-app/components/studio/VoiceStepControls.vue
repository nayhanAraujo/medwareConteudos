<script setup lang="ts">
const props = defineProps<{
  handsFree?: boolean
  listening: boolean
  supported: boolean
  busy: boolean
  applying?: boolean
  disabled?: boolean
  pending?: boolean
  customInstructions?: boolean
  placeholder?: string
  actionLabel?: string
}>()
const instruction = defineModel<string>({ required: true })
const emit = defineEmits<{ speak: []; stop: []; apply: [] }>()
const { phase, notice, available, start, stop } = useStepVoice(
  () => !props.handsFree || !!(props.disabled || props.pending || props.busy || props.applying || props.listening),
  instruction, () => emit('apply')
)
</script>

<template>
  <div class="voice-mic-controls">
    <p class="mb-2 text-sm font-semibold">Falar → conferir → aplicar</p>
    <p role="status" class="mb-2 flex items-center gap-2 text-sm font-semibold">
      <i class="bi bi-circle-fill text-ds-primary-accent" aria-hidden="true" />
      {{ applying ? 'Aplicando alteração' : busy ? 'Processando áudio' : phase === 'waiting' ? 'Aguardando “Olá, assistente”' : phase === 'starting' ? 'Ativando microfone' : phase === 'dictating' || listening ? 'Ouvindo' : instruction.trim() ? 'Confira sua instrução' : 'Microfone pausado' }}
    </p>
    <template v-if="handsFree && available">
      <p class="mb-2">Diga “Olá, assistente” e a instrução. Depois, diga “Aplicar alteração” em uma fala separada.</p>
      <p v-if="notice" role="status">{{ notice }}</p>
      <StudioDsButton variant="secondary" :disabled="busy || disabled || pending" @click="phase === 'off' ? start() : stop()">
        {{ phase === 'off' ? 'Ativar microfone' : 'Desligar escuta' }}
      </StudioDsButton>
      <StudioDsButton v-if="phase !== 'dictating'" :disabled="busy || disabled || pending" @click="start(true)">Falar alteração</StudioDsButton>
    </template>
    <StudioDsButton v-else :icon="listening ? 'bi-stop-fill' : 'bi-mic-fill'" class="min-h-12 w-full"
      :disabled="!listening && (busy || disabled || pending || !supported)" @click="listening ? $emit('stop') : $emit('speak')">
      {{ listening ? 'Parar gravação' : 'Falar alteração' }}
    </StudioDsButton>
  </div>
  <StudioVoiceTips v-if="!customInstructions" />
  <p v-if="!supported" class="my-2 text-sm">Microfone indisponível neste navegador. Escreva a instrução{{ customInstructions ? '.' : ' ou envie um áudio.' }}</p>
  <label class="my-3 block text-sm">
    Sua instrução
    <textarea v-model="instruction" rows="3" maxlength="8000" :disabled="busy || disabled || pending"
      class="mt-2 w-full rounded-lg border border-ds-divider bg-ds-surface p-3"
      :placeholder="placeholder ?? 'Ex.: adicione anel aórtico na seção Valvas'" />
  </label>
  <StudioDsButton variant="secondary" class="w-full" :disabled="busy || disabled || listening || (!instruction.trim() && !pending)"
    @click="emit('apply')">{{ pending ? 'Tentar mesma alteração novamente' : actionLabel ?? 'Aplicar alteração' }}</StudioDsButton>
</template>
