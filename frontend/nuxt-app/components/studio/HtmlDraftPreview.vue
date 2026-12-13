<script setup lang="ts">
import bootstrapStyles from 'bootstrap/dist/css/bootstrap.min.css?raw'
import robotIcon from 'bootstrap-icons/icons/robot.svg?raw'
import bookIcon from 'bootstrap-icons/icons/journal-medical.svg?raw'
import chevronIcon from 'bootstrap-icons/icons/chevron-down.svg?raw'
import { studioHtmlPreview, type HtmlPlacementTarget, type inspectStudioHtml } from '~/utils/studioHtmlDraft'
const props = defineProps<{
  source: string
  structure: ReturnType<typeof inspectStudioHtml>
  section: string
  field: string
  positions: HtmlPlacementTarget[]
  position: number
}>()
const emit = defineEmits<{ select: [section: string, field: string], place: [index: number], cancel: [] }>()
const frame = ref<HTMLIFrameElement>()
const preview = computed(() => studioHtmlPreview(props.source, props.structure, bootstrapStyles))
let detach: (() => void) | undefined
let loaded: typeof preview.value | undefined
let markers = new Map<Element, number>()

const collapseControls = {
  VR_EXPANDIRDADOSPACIENTE: ['CollapseDadosPaciente'],
  VR_EXPANDIRCAMARAS_ESQ: ['CollapseCamarasEsquerdas'],
  VR_EXPANDIRCAMARAS_DIR: ['CollapseCamarasDireitas'],
  VR_EXPANDIRPARAMETROS_RELACOESFUNCOES: ['CollapseRelacoesFuncoes1', 'CollapseRelacoesFuncoes2'],
  VR_EXPANDIRGEOMETRIA: ['CollapseGEOMETRIA'],
  VR_EXPANDIRPARAMETROS_HEMODINAMICOS: ['CollapseParametrosHemodinamicos'],
  VR_EXPANDIRPARAMETROS_REPOUSO: ['CollapseSegmentodeRepouso']
}

function connectDisplayControls(document: Document) {
  const detailsCard = document.getElementById('ecodopSobreLaudo')
  const details = detailsCard?.querySelector('#detalhesReferencia')
  const detailsButton = detailsCard?.querySelector('button.ecodop-sobre-btn-detalhes')
  const menu = document.getElementById('Script_menu')
  const toggles = new Map<HTMLInputElement, HTMLElement[]>()
  for (const [id, sections] of Object.entries(collapseControls)) {
    const checkbox = menu?.querySelector<HTMLInputElement>(`input[type="checkbox"]#${id}`)
    const panels = sections.map(section => document.getElementById(section))
      .filter((panel): panel is HTMLElement => panel?.classList.contains('collapse') === true)
    if (!checkbox || !panels.length) continue
    checkbox.setAttribute('aria-controls', panels.map(panel => panel.id).join(' '))
    toggles.set(checkbox, panels)
  }
  const all = toggles.size ? menu?.querySelector<HTMLInputElement>('input[type="checkbox"]#VR_RECOLHER_EXPANDIR_TODOS') : null
  const allLabel = menu?.querySelector('#recolherExpandir')

  function syncSections() {
    for (const [checkbox, panels] of toggles) {
      for (const panel of panels) panel.classList.toggle('show', checkbox.checked)
    }
    if (all) {
      all.checked = [...toggles.keys()].every(checkbox => checkbox.checked)
      if (allLabel) allLabel.textContent = all.checked ? 'Recolher todos' : 'Expandir todos'
    }
  }

  const controls = new Set<Element>(toggles.keys())
  if (all) controls.add(all)
  for (const control of controls) control.setAttribute('data-studio-preview-control', '')
  syncSections()

  if (details && detailsButton) {
    detailsButton.setAttribute('data-studio-preview-control', '')
    detailsButton.setAttribute('aria-controls', details.id)
    detailsButton.setAttribute('aria-expanded', String(details.classList.contains('show')))
  }

  // Use bundled icons on the isolated document, which cannot load icon fonts.
  for (const [selector, icon] of [
    ['.fa-robot', robotIcon], ['.fa-book-medical', bookIcon], ['.fa-chevron-down', chevronIcon]
  ] as const) {
    for (const element of detailsCard?.querySelectorAll(`i${selector}`) ?? []) {
      element.setAttribute('aria-hidden', 'true')
      element.setAttribute('data-studio-preview-icon', '')
      element.innerHTML = icon
    }
  }

  return {
    nativeClick(element: Element) {
      const label = element.closest('label')
      return controls.has(element) || (!!label?.control && controls.has(label.control))
    },
    toggleDetails(element: Element) {
      if (!details || !detailsButton?.contains(element)) return false
      const expanded = details.classList.toggle('show')
      detailsCard?.classList.toggle('detalhes-aberto', expanded)
      detailsButton.setAttribute('aria-expanded', String(expanded))
      return true
    },
    change(event: Event) {
      if (event.target === all && all) {
        for (const checkbox of toggles.keys()) checkbox.checked = all.checked
      } else if (!toggles.has(event.target as HTMLInputElement)) return
      syncSections()
    }
  }
}

function markPosition(scroll = false) {
  for (const [marker, index] of markers) {
    marker.setAttribute('aria-pressed', String(index === props.position))
    if (scroll && index === props.position) marker.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
}

function renderPositions() {
  for (const marker of markers.keys()) marker.remove()
  markers = new Map()
  const document = frame.value?.contentDocument
  const content = loaded
  if (!document || !content || content !== preview.value) return
  document.body.toggleAttribute('data-studio-preview-positioning', !!props.positions.length)
  if (!props.positions.length) return
  const elements = new Map(content.targets.map((target, index) => [
    JSON.stringify([target.section, target.field]),
    document.querySelector(`[data-studio-preview-key="${index}"]`)
  ]))
  props.positions.forEach((target, index) => {
    const section = elements.get(JSON.stringify([target.section, '']))
    if (!section) return
    const before = target.before ? elements.get(JSON.stringify([target.section, target.before])) : null
    if (target.before && before?.parentElement !== section) return
    const marker = document.createElement('button')
    marker.type = 'button'
    marker.tabIndex = -1
    marker.setAttribute('data-studio-preview-placement', '')
    marker.textContent = target.label
    if (before) before.before(marker)
    else if (target.atStart) section.firstElementChild?.after(marker)
    else section.append(marker)
    markers.set(marker, index)
  })
  markPosition()
}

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
  loaded = content
  const display = connectDisplayControls(document)
  const select = (event: Event) => {
    const element = event.target as Element | null
    if (element?.ownerDocument !== document || frame.value?.contentDocument !== document || preview.value !== content) {
      event.preventDefault()
      return
    }
    if (!props.positions.length && display.nativeClick(element)) return
    event.preventDefault()
    if (props.positions.length) {
      const marker = element.closest('[data-studio-preview-placement]')
      const index = marker && markers.get(marker)
      if (typeof index === 'number') emit('place', index)
      return
    }
    if (display.toggleDetails(element)) return
    const key = element.closest('[data-studio-preview-key]')?.getAttribute('data-studio-preview-key')
    if (key == null || !/^\d+$/.test(key)) return
    const target = content.targets[Number(key)]
    if (target) emit('select', target.section, target.field)
  }
  const cancel = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !props.positions.length) return
    event.preventDefault()
    emit('cancel')
  }
  document.addEventListener('click', select, true)
  document.addEventListener('change', display.change)
  document.addEventListener('keydown', cancel)
  detach = () => {
    document.removeEventListener('click', select, true)
    document.removeEventListener('change', display.change)
    document.removeEventListener('keydown', cancel)
  }
  renderPositions()
  highlight(true)
}
watch(() => [props.section, props.field], () => highlight(true))
watch(() => props.positions, renderPositions)
watch(() => props.position, () => markPosition(true))
onBeforeUnmount(() => detach?.())
</script>

<template>
  <iframe ref="frame" title="Prévia estática selecionável do modelo" sandbox="allow-same-origin"
    :srcdoc="preview.html" class="block h-[76dvh] min-h-80 w-full rounded-ds-sm border border-ds-border bg-white" @load="connect" />
</template>
