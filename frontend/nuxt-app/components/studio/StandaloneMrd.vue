<script setup lang="ts">
import { shallowRef, ref } from 'vue'
import StudioMrdEditor from './StudioMrdEditor.vue'
import Btn from './DsButton.vue'
import { openStandaloneMrd } from '../../utils/openStandaloneMrd'

const picker = ref<HTMLInputElement>()
const current = shallowRef<Awaited<ReturnType<typeof openStandaloneMrd>>>()
const opening = ref(false)
const error = ref('')
const version = ref(0)
async function open(file?: File) {
  if (!file || opening.value) return
  opening.value = true
  error.value = ''
  try {
    current.value = await openStandaloneMrd(file)
    version.value++
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Não foi possível abrir o impresso.'
  } finally {
    opening.value = false
  }
}
function choose(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  void open(file)
}
</script>

<template>
  <section class="mx-auto mt-6 max-w-2xl rounded-2xl border border-ds-divider bg-ds-surface-elevated p-6 text-center">
    <i class="bi bi-file-earmark-richtext text-3xl text-ds-primary-accent" aria-hidden="true" />
    <h2 class="mt-3 font-manrope text-lg font-semibold">Abrir impresso</h2>
    <p class="mb-5 mt-2 text-sm text-ds-text-secondary">Escolha um arquivo .mrd do Laudos Flex ou um JSON MDocumento do LaudosUX de até 20 MB.</p>
    <input ref="picker" hidden type="file" accept=".mrd,.json" @change="choose">
    <Btn icon="bi-folder2-open" :loading="opening" @click="picker?.click()">Abrir MRD ou JSON</Btn>
    <p v-if="error" role="alert" class="mt-3 text-ds-danger">{{ error }}</p>
  </section>
  <StudioMrdEditor v-if="current" :key="version" :source="current.source" :initial-document="current.document"
    @close="current=undefined" @replace="current=$event; version++" />
</template>
