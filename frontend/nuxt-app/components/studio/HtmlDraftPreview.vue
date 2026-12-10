<script setup lang="ts">
import bootstrapStyles from 'bootstrap/dist/css/bootstrap.min.css?raw'
import { studioHtmlPreview, type inspectStudioHtml } from '~/utils/studioHtmlDraft'
const props = defineProps<{
  source: string
  structure: ReturnType<typeof inspectStudioHtml>
  section: string
  field: string
}>()
const emit = defineEmits<{ select: [section: string, field: string] }>()
const frame = ref<HTMLIFrameElement>()
const preview = computed(() => studioHtmlPreview(props.source, props.structure, bootstrapStyles))
let detach: (() => void) | undefined

function highlight(scroll = false) {
  const document = frame.value?.contentDocument
  if (!document) return
  for (const element of document.querySelectorAll('[data-studio-preview-selected]')) element.removeAttribute('data-studio-preview-selected')
  const key = preview.value.targets.findIndex(target => target.section === props.section && target.field === props.field)
  if (key < 0) return
  const selected = document.querySelector(`[data-studio-preview-key="${key}"]`)
  selected?.setAttribute('data-studio-preview-selected', '')
  if (scroll) selected?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function connect() {
  detach?.()
  const window = frame.value?.contentWindow
  const document = frame.value?.contentDocument
  if (!window || !document || document.defaultView !== window) return
  const content = preview.value
  const select = (event: Event) => {
    event.preventDefault()
    const element = event.target as Element | null
    if (element?.ownerDocument !== document || frame.value?.contentDocument !== document || preview.value !== content) return
    const key = element.closest('[data-studio-preview-key]')?.getAttribute('data-studio-preview-key')
    if (key == null || !/^\d+$/.test(key)) return
    const target = content.targets[Number(key)]
    if (target) emit('select', target.section, target.field)
  }
  document.addEventListener('click', select, true)
  detach = () => document.removeEventListener('click', select, true)
  highlight(true)
}
watch(() => [props.section, props.field], () => highlight(true))
onBeforeUnmount(() => detach?.())
</script>

<template>
  <iframe ref="frame" title="Prévia estática selecionável do modelo" sandbox="allow-same-origin"
    :srcdoc="preview.html" class="block h-[76dvh] min-h-80 w-full rounded-ds-sm border border-ds-border bg-white" @load="connect" />
</template>
