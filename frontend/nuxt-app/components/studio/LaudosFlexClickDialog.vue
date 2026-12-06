<script setup lang="ts">
const props = defineProps<{ title: string, guide: string, variable: string, script: string, apply: (script: string) => string | undefined }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const script = ref(props.script)
const error = ref('')
onMounted(() => dialog.value?.showModal())

function save() {
  error.value = props.apply(script.value) ?? ''
  if (!error.value) dialog.value?.close()
}
</script>

<template>
  <dialog ref="dialog" class="event-dialog" aria-labelledby="flex-click-heading" @close="emit('close')">
    <form @submit.prevent="save">
      <h2 id="flex-click-heading" class="text-xl font-semibold">Editar evento Click</h2>
      <p class="my-2 break-words">{{ guide }} · {{ title }}<span v-if="variable"> · <code>{{ variable }}</code></span></p>
      <label class="grid gap-1">VBScript
        <textarea v-model="script" class="event-script" rows="20" wrap="off" spellcheck="false" autofocus />
      </label>
      <p v-if="error" role="alert" class="mt-2 text-ds-danger">{{ error }}</p>
      <div class="mt-3 flex flex-wrap justify-end gap-2">
        <StudioDsButton variant="secondary" @click="dialog?.close()">Cancelar</StudioDsButton>
        <StudioDsButton type="submit">Aplicar</StudioDsButton>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.event-dialog { margin:auto; width:min(60rem, calc(100vw - 2rem)); max-height:calc(100dvh - 2rem); overflow:auto; padding:1.15rem; border:1px solid var(--ds-divider, #87929c); border-radius:.65rem; background:var(--ds-surface, Canvas); color:var(--ds-text, CanvasText); }
.event-dialog::backdrop { background:#0008; }
.event-script { width:100%; min-height:12rem; max-height:58vh; border:1px solid var(--ds-divider, #87929c); border-radius:.4rem; padding:.65rem; color:inherit; background:var(--ds-surface-elevated, Canvas); font: .9rem/1.5 Consolas, monospace; }
</style>
