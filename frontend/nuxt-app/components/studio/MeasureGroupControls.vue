<script setup lang="ts">
defineProps<{ count: number; disabled?: boolean }>()
const active = defineModel<boolean>({ required: true })
const emit = defineEmits<{ clear: [] }>()

function toggle() {
  if (active.value) emit('clear')
  active.value = !active.value
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
    <StudioDsButton type="button" variant="secondary" :disabled="disabled" :aria-pressed="active" @click="toggle">
      {{ active ? 'Cancelar seleção' : 'Selecionar várias medidas' }}
    </StudioDsButton>
    <p v-if="active" role="status" class="text-sm text-ds-text-secondary">
      <template v-if="count">{{ count }} {{ count === 1 ? 'medida marcada' : 'medidas marcadas' }}. Arraste uma delas para o destino.</template>
      <template v-else>Marque as medidas que deseja mover juntas.</template>
    </p>
  </div>
</template>
