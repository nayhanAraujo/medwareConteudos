<script setup lang="ts">
import StudioMrdEditor from './StudioMrdEditor.vue'
import type { MrdSource } from '~/utils/mrdTypes'

const api=useApi()
provide('mrdProposal',(request:unknown)=>api.post('/api/studio/mrd/proposal',request))
const props = defineProps<{ load: () => MrdSource | Promise<MrdSource>; disabled?: boolean }>()
const source = shallowRef<MrdSource>()
const opening = ref(false)
const error = ref('')
async function open() {
  if (opening.value || props.disabled || source.value) return
  opening.value = true
  error.value = ''
  try {
    source.value = await props.load()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Não foi possível abrir o editor MRD.'
  } finally { opening.value = false }
}
</script>

<template>
  <StudioDsButton variant="secondary" icon="bi-printer" :disabled="disabled || opening" :loading="opening" @click="open">Gerar impressão (MRD)</StudioDsButton>
  <span v-if="error" role="alert" class="basis-full text-sm text-ds-danger">{{ error }}</span>
  <StudioMrdEditor v-if="source" :source="source" @close="source=undefined" />
</template>
