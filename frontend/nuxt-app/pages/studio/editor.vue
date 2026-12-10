<script setup lang="ts">
import type { ConversionFormat } from '~/types/conversion'
definePageMeta({ layout: 'studio', studioAction: 'converter' })

const store = useConversionStore()
const { validateContent } = useConversionApi()
const { downloadText, copyToClipboard } = useHtmlPreview()
const { toast } = useStudioSwal()

const format = ref<ConversionFormat>(store.current?.format ?? 'html')
const html = ref(store.current?.html ?? '')
const text = ref(store.current?.text ?? '')
const validation = ref(store.current?.validation ?? null)
const loading = ref(false)

const editorMode = ref<'html' | 'txt'>(format.value === 'modoTexto' ? 'txt' : 'html')
const hasContent = computed(() => text.value.length > 0)

onMounted(() => {
  if (store.current) {
    format.value = store.current.format ?? 'html'
    editorMode.value = format.value === 'modoTexto' ? 'txt' : 'html'
    html.value = store.current.html ?? ''
    text.value = store.current.text ?? ''
    validation.value = format.value === 'modoTexto' ? store.current.validation : null
  }
})

watch(text, value => {
  if (store.current?.format === 'modoTexto' && editorMode.value === 'txt') store.updateContent(store.current.id, 'modoTexto', value)
})

const handleValidate = async () => {
  if (!hasContent.value) return
  loading.value = true
  try {
    validation.value = await validateContent('modoTexto', text.value)
    const label = 'TXT'
    toast(
      validation.value.isValid ? `${label} válido` : `${label} com erros`,
      validation.value.isValid ? 'success' : 'warning'
    )
  } catch {
    toast('Erro ao validar', 'error')
  } finally {
    loading.value = false
  }
}

const handleCopy = async () => {
  await copyToClipboard(text.value)
  toast('Copiado', 'success')
}

const handleDownload = () => {
  downloadText(text.value, 'laudo-modo-texto.txt')
  toast('Download iniciado', 'success')
}
</script>

<template>
  <div>
    <StudioDsPageHeader
      :title="editorMode === 'txt' ? 'Editor TXT' : 'Editor HTML'"
      :subtitle="editorMode === 'txt' ? 'Edite e valide o modo texto LaudosUX' : 'Edite e valide o script LaudosUX gerado'"
      icon="bi-code-slash"
    />
    <StudioDsPageShell :wide="editorMode === 'html'">
      <div class="mb-4 flex flex-wrap gap-2">
        <StudioDsButton variant="secondary" :aria-pressed="editorMode === 'html'" @click="editorMode = 'html'">HTML</StudioDsButton>
        <StudioDsButton variant="secondary" :aria-pressed="editorMode === 'txt'" @click="editorMode = 'txt'">TXT</StudioDsButton>
      </div>
      <StudioHtmlDraftEditor v-if="editorMode === 'html'" :conversion="html" />
      <template v-else>
      <div class="mb-4 flex flex-wrap gap-3">
        <StudioDsButton icon="bi-check2-circle" :loading="loading" :disabled="!hasContent" @click="handleValidate">
          Validar
        </StudioDsButton>
        <StudioDsButton variant="secondary" icon="bi-clipboard" :disabled="!hasContent" @click="handleCopy">
          Copiar
        </StudioDsButton>
        <StudioDsButton variant="secondary" icon="bi-download" :disabled="!hasContent" @click="handleDownload">
          Baixar
        </StudioDsButton>
      </div>

      <div class="grid gap-6 lg:grid-cols-2">
        <StudioDsCard title="Editor">
          <textarea
            v-model="text"
            class="h-[500px] w-full resize-none rounded-ds-sm border border-ds-field-border bg-ds-surface-elevated p-3 font-mono text-xs text-ds-text outline-none focus:border-ds-primary-accent focus:ring-1 focus:ring-ds-primary-accent"
            placeholder="Cole ou edite o TXT modo texto aqui..."
          />
        </StudioDsCard>

        <div class="space-y-6">
          <StudioDsCard title="Preview TXT (modo texto)">
            <StudioModoTextoPreview :text="text" />
          </StudioDsCard>
          <StudioDsCard title="Validação">
            <StudioValidationPanel :validation="validation" format="modoTexto" />
          </StudioDsCard>
        </div>
      </div>
      </template>
    </StudioDsPageShell>
  </div>
</template>
