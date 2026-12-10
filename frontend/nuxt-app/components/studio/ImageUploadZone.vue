<script setup lang="ts">
const emit = defineEmits<{
  select: [file: File]
}>()

const isDragging = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

const onDragOver = (e: DragEvent) => {
  e.preventDefault()
  isDragging.value = true
}

const onDragLeave = () => {
  isDragging.value = false
}

const onDrop = (e: DragEvent) => {
  e.preventDefault()
  isDragging.value = false
  const file = e.dataTransfer?.files[0]
  if (file && file.type.startsWith('image/')) {
    emit('select', file)
  }
}

const onFileChange = (e: Event) => {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (file) emit('select', file)
}

const openPicker = () => fileInput.value?.click()
</script>

<template>
  <input ref="fileInput" type="file" accept="image/*" class="hidden" @change="onFileChange">
  <button
    type="button"
    class="flex min-h-11 w-full cursor-pointer flex-col items-center justify-center rounded-ds border-2 border-dashed p-4 text-center transition-colors sm:p-6"
    :class="isDragging ? 'border-ds-primary bg-ds-primary-light' : 'bg-ds-surface hover:border-ds-primary-accent'"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
    @click="openPicker"
  >
    <i class="bi bi-cloud-arrow-up mb-2 text-2xl text-ds-primary-accent" aria-hidden="true" />
    <span class="font-medium text-ds-text">Arraste e solte uma imagem</span>
    <span class="mt-1 text-sm text-ds-muted">PNG, JPG ou WEBP · até 10 MB</span>
    <span class="mt-3 rounded-ds-btn border border-ds-field-border bg-ds-surface-elevated px-3 py-2 text-sm font-semibold text-ds-text">
      <i class="bi bi-folder2-open" aria-hidden="true" /> Selecionar imagem
    </span>
  </button>
</template>
