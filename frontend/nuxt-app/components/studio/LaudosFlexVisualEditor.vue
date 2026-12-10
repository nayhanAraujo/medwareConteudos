<script setup lang="ts">
import { flexCopyVariable, type FlexFont, type FlexGuide, type FlexObject } from '~/utils/laudosFlexVisual'
import { flexPreviewText } from '~/utils/laudosFlexPreview'
import { prepareFlexCommands } from '~/utils/laudosFlexCommands'
import { flexOptionalDecimalsInstruction, type prepareFlexOptionalDecimals } from '~/utils/laudosFlexDecimalFormats'
import { isFlexSignatureInstruction, prepareFlexSignature } from '~/utils/laudosFlexSignature'
import { flexIntersectingFields, flexMaxTwips as maxTwips, flexSelectionRect, flexTwipsPerPixel as twips,
  moveFlexFields, type FlexPoint } from '~/utils/laudosFlexGeometry'

import type { FlexFieldPatch, readFlexFieldProperties } from '~/utils/laudosFlexFieldProperties'
import type { FlexOptions } from '~/utils/laudosFlexRecords'

type FieldProperty = ReturnType<typeof readFlexFieldProperties>['fields'][number]
type FieldPropertyData = { field: FieldProperty, linked: FieldProperty[], units: string[], formats: string[], options: FlexOptions[] }

const props = defineProps<{
  guides: FlexGuide[]
  reservedVariables: string[]
  disabled: boolean
  active?: boolean
  validateAddition: (next: FlexGuide[]) => void
  fieldPatches: readonly FlexFieldPatch[]
  readProperties: (id: number, variable: string) => FieldPropertyData
  validateProperties: (patches: readonly FlexFieldPatch[], decimals: ReadonlySet<number>) => void
  optionalDecimals: ReadonlySet<number>
  prepareDecimals: (target: Parameters<typeof prepareFlexOptionalDecimals>[2], selection: ReadonlySet<number>,
    choices: ReadonlyMap<string, number>) => ReturnType<typeof prepareFlexOptionalDecimals>
  print?: string | null
  signatureFunctionCount?: number
  validatePrint?: (print: string) => void
  loadRules?: () => Promise<import('~/composables/useLaudosFlexRules').LaudosFlexRule[]>
}>()
const emit = defineEmits<{
  'update:properties': [readonly FlexFieldPatch[], ReadonlySet<number>]
  'update:guides': [FlexGuide[]], 'update:print': [string], 'update:optional-decimals': [ReadonlySet<number>]
}>()
const guideId = ref(props.guides[0]?.id)
const selection = shallowRef(new Set<number>())
type HistoryEntry = { kind: 'guides', before: FlexGuide[], after: FlexGuide[] }
  | { kind: 'print', before: string, after: string }
  | { kind: 'properties', before: readonly FlexFieldPatch[], after: readonly FlexFieldPatch[], decimalsBefore: ReadonlySet<number>, decimalsAfter: ReadonlySet<number> }
  | { kind: 'decimals', before: ReadonlySet<number>, after: ReadonlySet<number> }
const previous = shallowRef<HistoryEntry[]>([])
const future = shallowRef<HistoryEntry[]>([])
const objectTypes = { LB: 'Rótulo', TX: 'Texto', TG: 'Texto multilinha', CHK: 'Caixa de seleção', BTN: 'Botão' }
const newType = ref<keyof typeof objectTypes>('LB')
const newTitle = ref('')
const newVariable = ref('')
const addOpen = ref(false)
const pendingField = shallowRef<Omit<FlexObject, 'id' | 'x' | 'y'>>()
const placementPoint = ref<FlexPoint>()
const voiceOpen = ref(false)
const voiceSteps = ref<{ openGuide: () => void }>()
const addTitle = ref<HTMLInputElement>()
const dimensions = [
  { key: 'x', label: 'Posição X', min: 0 },
  { key: 'y', label: 'Posição Y', min: 0 },
  { key: 'width', label: 'Largura', min: twips },
  { key: 'height', label: 'Altura', min: twips }
] as const
let nextId = -1

const guide = computed(() => props.guides.find(item => item.id === guideId.value))
const selected = computed(() => selection.value.size === 1
  ? guide.value?.objects.find(item => selection.value.has(item.id)) : undefined)
const selectionName = (item: FlexObject) => item.title || item.variable || (item.type === 'LB' && item.text.trim()) || item.type
const viewport = ref<HTMLElement>()
const canvasElement = ref<HTMLElement>()
const guideStrip = ref<HTMLElement>()
const variableField = ref<HTMLTextAreaElement>()
const fontOpen = ref(false)
const fieldProperties = shallowRef<FieldPropertyData>()

function openFieldProperties(item: FlexObject) {
  try {
    const data = props.readProperties(item.id, item.variable)
    fieldProperties.value = { ...data, field: { ...data.field, title: selectionName(item) } }
  } catch (cause) {
    propertyError.value = cause instanceof Error ? cause.message : 'Não foi possível abrir as propriedades.'
  }
}

function applyFieldProperties(patches: FlexFieldPatch[]) {
  const next = [...props.fieldPatches, ...patches]
  const decimals = new Set(props.optionalDecimals)
  for (const patch of patches) {
    if (patch.newFormat !== undefined || patch.values.FORMAT !== undefined) decimals.delete(patch.id)
  }
  props.validateProperties(next, decimals)
  previous.value = [...previous.value, {
    kind: 'properties', before: props.fieldPatches, after: next,
    decimalsBefore: props.optionalDecimals, decimalsAfter: decimals
  }]
  future.value = []
  emit('update:properties', next, decimals)
}
const clickFieldId = ref<number>()
const clickTarget = computed(() => guide.value?.objects.find(item => item.id === clickFieldId.value))
const inspectorOpen = ref(true)
const copied = shallowRef<FlexObject>()
const copyMessage = ref('')
const textEditors = [
  { property: 'text', label: 'Texto' },
  { property: 'preText', label: 'Pré-texto' },
  { property: 'postText', label: 'Pós-texto' }
] as const
const isRtf = (value?: string) => /^\s*\{\\rtf/i.test(value ?? '')
const displayGuide = (title: string) => title.replaceAll('!!', ' / ')
const previewTexts = computed(() => new Map(guide.value?.objects.map(item => [item.id, flexPreviewText(item.text)])))
const canCopy = computed(() => selected.value?.editable && selected.value.type !== 'BTN' && !selected.value.hasFunction)
const currentFont = computed(() => ({
  fontFamily: selected.value?.fontFamily || 'Arial', fontSizePoints: selected.value?.fontSizePoints || 9,
  bold: !!selected.value?.bold, italic: !!selected.value?.italic
}))
const fieldStyle = (item: FlexObject) => ({
  fontFamily: item.fontFamily ? `"${item.fontFamily.replace(/["\\\r\n]/g, '')}", sans-serif` : undefined,
  fontSize: item.fontSizePoints && item.fontSizePoints > 0 ? `${item.fontSizePoints}pt` : undefined,
  fontWeight: item.bold ? 'bold' : undefined,
  fontStyle: item.italic ? 'italic' : undefined
})

type DragState = {
  pointer: number
  start: FlexPoint
  point: FlexPoint
} & (
  { mode: 'select' } |
  { mode: 'move' | 'resize', guideId: number, fields: FlexObject[], anchorId: number }
)
const drag = shallowRef<DragState>()
const movedEnough = (action: DragState) => Math.hypot(action.point.x - action.start.x, action.point.y - action.start.y) >= 3 * twips
const marquee = computed(() => drag.value?.mode === 'select' && movedEnough(drag.value)
  ? flexSelectionRect(drag.value.start, drag.value.point) : undefined)
const highlighted = computed(() => marquee.value
  ? new Set(flexIntersectingFields(guide.value?.objects ?? [], marquee.value).map(item => item.id)) : selection.value)
const dragPreview = computed(() => {
  const action = drag.value
  if (!action || action.mode === 'select' || !movedEnough(action)) return new Map<number, FlexObject>()
  const delta = { x: action.point.x - action.start.x, y: action.point.y - action.start.y }
  const fields = action.mode === 'move' ? moveFlexFields(action.fields, delta) : action.fields.map(field => ({
    ...field,
    width: delta.x ? Math.min(maxTwips, Math.max(twips, field.width + delta.x)) : field.width,
    height: delta.y ? Math.min(maxTwips, Math.max(twips, field.height + delta.y)) : field.height
  }))
  return new Map(fields.map(item => [item.id, item]))
})
const visualObjects = computed(() => guide.value?.objects.map(item => dragPreview.value.get(item.id) ?? item) ?? [])
const previewSelection = computed(() => selected.value && (dragPreview.value.get(selected.value.id) ?? selected.value))
// Keep the canvas stable as the pointer moves, including at the edge of the scroll area.
const canvas = computed(() => ({
  width: Math.max(620, ...(guide.value?.objects.map(item => (item.x + item.width) / twips + 40) ?? [])),
  height: Math.max(420, ...(guide.value?.objects.map(item => (item.y + item.height) / twips + 40) ?? []))
}))
const checkboxWidths = computed(() => {
  const items = visualObjects.value
  return new Map(items.filter(item => item.type === 'CHK').map(item => {
    const next = items.reduce((right, neighbour) => {
      const sameBand = neighbour.y < item.y + item.height && neighbour.y + neighbour.height > item.y
      return sameBand && neighbour.x > item.x ? Math.min(right, neighbour.x) : right
    }, canvas.value.width * twips)
    return [item.id, Math.max(item.width, next - item.x - twips * 6)]
  }))
})

async function selectGuide(id: number) {
  cancelPlacement()
  drag.value = undefined
  guideId.value = id
  selection.value = new Set()
  addOpen.value = false
  viewport.value?.scrollTo(0, 0)
  await nextTick()
  guideStrip.value?.querySelector(`[data-guide-id="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function selectObject(item: FlexObject, event?: MouseEvent) {
  if (!event?.ctrlKey && !event?.metaKey) {
    selection.value = new Set([item.id])
    return
  }
  if (!item.editable) return
  const editable = new Set(guide.value?.objects.filter(object => object.editable && selection.value.has(object.id)).map(object => object.id))
  if (editable.has(item.id)) editable.delete(item.id)
  else editable.add(item.id)
  selection.value = editable
}

async function showObject(item: FlexObject, event?: MouseEvent) {
  selectObject(item, event)
  await nextTick()
  viewport.value?.querySelector(`[data-field-id="${item.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
watch(selection, () => { propertyError.value = '' })

function commit(next: FlexGuide[]) {
  previous.value = [...previous.value, { kind: 'guides', before: props.guides, after: next }]
  future.value = []
  emit('update:guides', next)
}

function replaceObject(guideId: number, updated: FlexObject) {
  replaceObjects(guideId, new Map([[updated.id, updated]]))
}

function replaceObjects(guideId: number, updates: Map<number, FlexObject>) {
  commit(props.guides.map(item => item.id === guideId
    ? { ...item, objects: item.objects.map(object => updates.get(object.id) ?? object) }
    : item))
}

function stepHistory(direction: 'undo' | 'redo') {
  const source = direction === 'undo' ? previous : future
  const destination = direction === 'undo' ? future : previous
  const entry = source.value.at(-1)
  if (!entry) return
  if (entry.kind === 'print' && props.print !== (direction === 'undo' ? entry.after : entry.before)) {
    copyMessage.value = 'O texto de impressão mudou depois desta ação. Confira o texto antes de restaurar a assinatura.'
    return
  }
  if (entry.kind === 'decimals' && props.optionalDecimals !== (direction === 'undo' ? entry.after : entry.before)) {
    copyMessage.value = 'A formatação das medidas mudou depois desta ação.'
    return
  }
  if (entry.kind === 'properties') {
    const undo = direction === 'undo'
    const next = undo ? entry.before : entry.after
    const decimals = undo ? entry.decimalsBefore : entry.decimalsAfter
    try {
      props.validateProperties(next, decimals)
    } catch (cause) {
      copyMessage.value = cause instanceof Error ? cause.message : 'Não foi possível restaurar as propriedades.'
      return
    }
    emit('update:properties', next, decimals)
  }
  destination.value = [...destination.value, entry]
  source.value = source.value.slice(0, -1)
  if (entry.kind === 'properties') return
  if (entry.kind === 'print') {
    emit('update:print', direction === 'undo' ? entry.before : entry.after)
    return
  }
  if (entry.kind === 'decimals') {
    emit('update:optional-decimals', direction === 'undo' ? entry.before : entry.after)
    return
  }
  const next = direction === 'undo' ? entry.before : entry.after
  selection.value = new Set(next.find(item => item.id === guideId.value)?.objects
    .filter(item => selection.value.has(item.id)).map(item => item.id))
  emit('update:guides', next)
}

function pointerPoint(event: MouseEvent) {
  const bounds = canvasElement.value!.getBoundingClientRect()
  return { x: Math.round((event.clientX - bounds.left) * twips), y: Math.round((event.clientY - bounds.top) * twips) }
}

function startSelection(event: PointerEvent) {
  if (props.disabled || event.button !== 0 || drag.value) return
  if (event.pointerType === 'touch') {
    selection.value = new Set()
    return
  }
  event.preventDefault()
  const point = pointerPoint(event)
  viewport.value?.focus({ preventScroll: true })
  drag.value = { mode: 'select', pointer: event.pointerId, start: point, point }
  canvasElement.value?.setPointerCapture(event.pointerId)
}

function startDrag(event: PointerEvent, item: FlexObject, mode: 'move' | 'resize') {
  if (props.disabled || event.button !== 0 || drag.value || !guide.value || !item.editable || event.ctrlKey || event.metaKey) return
  if (!selection.value.has(item.id) || mode === 'resize') selectObject(item)
  const point = pointerPoint(event)
  drag.value = {
    guideId: guide.value.id, mode, anchorId: item.id,
    fields: guide.value.objects.filter(field => field.editable && selection.value.has(field.id)),
    pointer: event.pointerId, start: point, point
  }
  if (mode === 'resize') {
    event.preventDefault()
    viewport.value?.focus({ preventScroll: true })
  }
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
}

function moveDrag(event: PointerEvent) {
  const current = drag.value
  if (!current || event.pointerId !== current.pointer) return
  drag.value = { ...current, point: pointerPoint(event) }
}

function finishDrag(event: PointerEvent) {
  if (drag.value?.pointer !== event.pointerId) return
  if (event.type === 'pointerup') moveDrag(event)
  const current = drag.value
  const updates = dragPreview.value
  const nextSelection = highlighted.value
  drag.value = undefined
  if (!current || props.disabled || event.type !== 'pointerup') return
  if (current.mode === 'select') {
    selection.value = movedEnough(current) ? nextSelection : new Set()
    return
  }
  if (current.mode === 'move' && !movedEnough(current)) selection.value = new Set([current.anchorId])
  const changed = current.fields.some(field => {
    const next = updates.get(field.id)
    return next && dimensions.some(({ key }) => next[key] !== field[key])
  })
  if (changed) replaceObjects(current.guideId, updates)
}

function clickField(event: MouseEvent, item: FlexObject) {
  // Pointer gestures already handle plain clicks on editable fields. Keyboard activation has no pointer.
  if (event.detail === 0 || event.ctrlKey || event.metaKey || !item.editable) selectObject(item, event)
}

function openClickEvent(item: FlexObject) {
  if (props.disabled || drag.value || !item.clickEditable) return
  selectObject(item)
  clickFieldId.value = item.id
}

async function openClickById(id: number) {
  const owner = props.guides.find(entry => entry.objects.some(item => item.id === id && item.clickEditable))
  const item = owner?.objects.find(field => field.id === id)
  if (!owner || !item || props.disabled) return
  await selectGuide(owner.id)
  await showObject(item)
  openClickEvent(item)
}

defineExpose({ openClickById })

function applyClickEvent(script: string) {
  const item = clickTarget.value
  const current = guide.value
  if (!item?.clickEditable || !current || props.disabled) return 'O botão não está disponível para edição.'
  if (script === (item.clickScript ?? '')) return
  const next = props.guides.map(entry => entry.id === current.id ? {
    ...entry, objects: entry.objects.map(field => field.id === item.id ? { ...field, clickScript: script, hasFunction: true } : field)
  } : entry)
  try {
    props.validateAddition(next)
    commit(next)
  } catch (cause) {
    return cause instanceof Error ? cause.message : 'Não foi possível aplicar o evento Click.'
  }
}

function updateDimension(event: Event, dimension: typeof dimensions[number]) {
  const input = event.target as HTMLInputElement
  const value = input.valueAsNumber
  if (!guide.value || !selected.value?.editable) return
  if (!Number.isSafeInteger(value) || value < dimension.min || value > maxTwips) {
    input.value = String(selected.value[dimension.key])
    return
  }
  if (selected.value[dimension.key] !== value) {
    replaceObject(guide.value.id, { ...selected.value, [dimension.key]: value })
  }
}

const propertyError = ref('')
function updateProperties(changes: Partial<FlexObject>) {
  const item = selected.value
  if (!guide.value || !item?.editable || props.disabled) return
  if (Object.entries(changes).every(([name, value]) => item[name as keyof FlexObject] === value)) return true
  const next = props.guides.map(other => other.id === guide.value?.id
    ? { ...other, objects: other.objects.map(object => object.id === item.id ? { ...item, ...changes } : object) }
    : other)
  try {
    props.validateAddition(next)
    propertyError.value = ''
    commit(next)
    return true
  } catch (error) {
    propertyError.value = error instanceof Error ? error.message : 'Não foi possível alterar a propriedade.'
    return false
  }
}

function updateField(event: Event, property: 'title' | 'text' | 'preText' | 'postText') {
  const input = event.target as HTMLInputElement
  const value = input.value
  const original = selected.value?.[property]
  if (typeof value === 'string' && typeof original === 'string'
    && value === original.replace(/\r\n|\r/g, '\n')) return
  if (!updateProperties({ [property]: value })) input.value = String(original ?? '')
}

function applyFont(next: FlexFont) {
  const font = currentFont.value
  const changes = Object.fromEntries(Object.entries(next).filter(([name, value]) => font[name as keyof FlexFont] !== value))
  return !!updateProperties(changes)
}

function shortcuts(event: KeyboardEvent) {
  if (clickTarget.value) return
  if (pendingField.value && placementShortcut(event)) return
  if (event.key === 'Escape' && drag.value) {
    drag.value = undefined
    event.preventDefault()
    return
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.repeat || props.disabled || drag.value || fontOpen.value) return
  if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable], dialog')) return
  if (window.getSelection()?.toString()) return
  const key = event.key.toLowerCase()
  if (key === 'c' && canCopy.value) copyField()
  else if (key === 'v' && copied.value) pasteField()
  else if (key === 'z' && previous.value.length) stepHistory('undo')
  else return
  event.preventDefault()
}

function copyField() {
  if (!selected.value || !canCopy.value || props.disabled) return
  copied.value = { ...selected.value }
  copyMessage.value = 'Campo copiado. Use Ctrl+V na guia de destino.'
}

function pasteField() {
  if (!copied.value || !guide.value || props.disabled || drag.value) return
  const source = copied.value
  const reserved = [...props.reservedVariables, ...props.guides.flatMap(item => item.objects.map(object => object.variable))]
  const variable = flexCopyVariable(source.variable, reserved)
  const siblings = guide.value.objects
  let x = Math.min(maxTwips, source.x + 225)
  let y = Math.min(maxTwips, source.y + 225)
  while (siblings.some(item => item.x === x && item.y === y) && (x < maxTwips || y < maxTwips)) {
    x = Math.min(maxTwips, x + 225)
    y = Math.min(maxTwips, y + 225)
  }
  const item = { ...source, id: nextId, variable, x, y, copiedFrom: source.copiedFrom ?? (source.id >= 0 ? source.id : undefined) }
  if (insertObject(item)) copyMessage.value = `Campo colado como ${variable}.`
}

async function copyVariable() {
  if (!selected.value?.variable) return
  try {
    await navigator.clipboard.writeText(selected.value.variable)
    copyMessage.value = 'Nome da variável copiado.'
  } catch {
    const field = variableField.value
    if (!field) return
    field.focus()
    field.select()
    copyMessage.value = document.execCommand('copy') ? 'Nome da variável copiado.' : 'Pressione Ctrl+C para copiar o nome selecionado.'
  }
}

const addError = ref('')
async function toggleAdd() {
  cancelPlacement()
  addOpen.value = !addOpen.value
  if (!addOpen.value) return
  addError.value = ''
  await nextTick()
  addTitle.value?.focus()
}

async function preparePlacement() {
  if (!guide.value || props.disabled || drag.value) return
  addError.value = ''
  const title = newTitle.value.trim()
  const variable = newVariable.value.trim().toUpperCase()
  if (!title || !/^VR_[A-Z][A-Z0-9_]*$/.test(variable)) {
    addError.value = 'Informe o título e uma variável no formato VR_NOME.'
    return
  }
  if (variable && props.guides.some(item => item.objects.some(object => object.variable.toUpperCase() === variable.toUpperCase()))) {
    addError.value = 'Essa variável já está em uso no formulário.'
    return
  }
  pendingField.value = {
    type: newType.value, title, variable, text: ['LB', 'BTN'].includes(newType.value) ? title : '',
    width: 2700, height: newType.value === 'TG' ? 900 : 360, editable: true, clickEditable: newType.value === 'BTN'
  }
  addOpen.value = false
  placementPoint.value = undefined
  await nextTick()
  viewport.value?.focus()
}

function cancelPlacement() {
  pendingField.value = undefined
  placementPoint.value = undefined
}

watch(() => props.active, active => { if (active === false) cancelPlacement() })

function boundedPlacement({ x, y }: FlexPoint): FlexPoint {
  const bounds = canvasElement.value
  return {
    x: Math.round(Math.max(0, Math.min(x, maxTwips, (bounds?.clientWidth ?? canvas.value.width) * twips - 1))),
    y: Math.round(Math.max(0, Math.min(y, maxTwips, (bounds?.clientHeight ?? canvas.value.height) * twips - 1)))
  }
}

function previewPlacement(event: MouseEvent) {
  placementPoint.value = boundedPlacement(pointerPoint(event))
}

function placeField(point: FlexPoint) {
  const field = pendingField.value
  if (!field || props.disabled) return
  if (!insertObject({ ...field, id: nextId, ...boundedPlacement(point) })) return
  newTitle.value = newVariable.value = ''
  cancelPlacement()
}

function placementShortcut(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    cancelPlacement()
  } else {
    if (event.target !== viewport.value || props.disabled) return false
    const area = viewport.value!
    const point = placementPoint.value ?? boundedPlacement({ x: area.scrollLeft * twips, y: area.scrollTop * twips })
    const step = twips * (event.shiftKey ? 10 : 1)
    switch (event.key) {
      case 'Enter': placeField(point); break
      case 'ArrowLeft': placementPoint.value = boundedPlacement({ ...point, x: point.x - step }); break
      case 'ArrowRight': placementPoint.value = boundedPlacement({ ...point, x: point.x + step }); break
      case 'ArrowUp': placementPoint.value = boundedPlacement({ ...point, y: point.y - step }); break
      case 'ArrowDown': placementPoint.value = boundedPlacement({ ...point, y: point.y + step }); break
      default: return false
    }
    if (placementPoint.value) {
      const { x, y } = placementPoint.value
      if (x / twips < area.scrollLeft || x / twips >= area.scrollLeft + area.clientWidth) area.scrollLeft = x / twips
      if (y / twips < area.scrollTop || y / twips >= area.scrollTop + area.clientHeight) area.scrollTop = y / twips
    }
  }
  event.preventDefault()
  return true
}

function insertObject(item: FlexObject) {
  if (!guide.value) return false
  const id = guide.value.id
  const next = props.guides.map(itemGuide => itemGuide.id === id
    ? { ...itemGuide, objects: [...itemGuide.objects, item] }
    : itemGuide)
  try {
    props.validateAddition(next)
  } catch (error) {
    copyMessage.value = addError.value = error instanceof Error ? error.message : 'Não foi possível inserir o campo.'
    return false
  }
  nextId--
  commit(next)
  void showObject(item)
  return true
}

async function openCommandGuide() {
  voiceOpen.value = true
  await nextTick()
  voiceSteps.value?.openGuide()
}

async function prepareInstruction(instruction: string, choices: ReadonlyMap<string, number>) {
  const target = flexOptionalDecimalsInstruction(instruction)
  if (target) {
    if (props.disabled || drag.value) throw new Error('Aguarde o editor ficar disponível antes de conferir.')
    const baseline = props.optionalDecimals
    const baselineGuides = props.guides
    const baselineSelection = selection.value
    const prepared = props.prepareDecimals(target, baselineSelection, choices)
    return {
      summaries: [
        `Remover zeros finais · ${prepared.count} formato(s) de medida.`,
        'As casas decimais significativas continuam visíveis, com a mesma precisão máxima.',
      ],
      comparison: prepared.comparison,
      apply() {
        if (props.disabled || drag.value || props.optionalDecimals !== baseline || props.guides !== baselineGuides
          || (target.kind === 'selected' && baselineSelection !== selection.value)) {
          throw new Error('O modelo ou a seleção mudou. Confira a instrução novamente.')
        }
        previous.value = [...previous.value, { kind: 'decimals', before: baseline, after: prepared.next }]
        future.value = []
        emit('update:optional-decimals', prepared.next)
      }
    }
  }
  if (isFlexSignatureInstruction(instruction)) {
    const original = props.print
    if (props.disabled || !props.loadRules || !props.validatePrint) throw new Error('A edição da assinatura está indisponível.')
    const rule = (await props.loadRules()).find(item => item.id === 'assinatura' && item.versao === 1)
    if (!rule) throw new Error('A versão compatível da regra de assinatura está indisponível.')
    const prepared = prepareFlexSignature(original)
    const functionNote = props.signatureFunctionCount === 1
      ? 'A função local VR_ASSINATURA foi encontrada e será preservada.'
      : 'Função de impressão: revisão manual pendente. Nenhuma função será alterada.'
    if (prepared.kind === 'complete' || original == null) {
      throw new Error(props.signatureFunctionCount === 1
        ? 'O texto de impressão já contém a assinatura completa e o modelo já tem a função local VR_ASSINATURA.'
        : 'O texto de impressão já contém a estrutura completa da assinatura.')
    }
    props.validatePrint(prepared.result)
    return {
      summaries: [`${rule.titulo} · versão ${rule.versao}`, functionNote],
      comparison: { before: prepared.before, after: prepared.after },
      apply() {
        if (props.disabled || props.print !== original) throw new Error('O texto de impressão mudou. Confira novamente antes de aplicar.')
        props.validatePrint?.(prepared.result)
        previous.value = [...previous.value, { kind: 'print', before: original, after: prepared.result }]
        future.value = []
        emit('update:print', prepared.result)
      }
    }
  }
  const active = guide.value
  if (!active || props.disabled || drag.value) throw new Error('Selecione a guia antes de conferir a instrução.')
  const baseline = props.guides
  const selectionAtReview = selection.value
  const used = [...props.reservedVariables, ...baseline.flatMap(entry => entry.objects.map(item => item.variable))]
  const result = prepareFlexCommands(instruction, active, selectionAtReview, used, nextId, choices)
  const next = baseline.map(entry => entry.id === active.id ? result.guide : entry)
  props.validateAddition(next)
  if (JSON.stringify(active.objects) === JSON.stringify(result.guide.objects)) throw new Error('A instrução não altera o formulário.')
  return {
    summaries: result.summaries,
    apply() {
      if (props.disabled || drag.value || guide.value !== active || props.guides !== baseline || selection.value !== selectionAtReview) {
        throw new Error('A guia, a seleção ou o formulário mudou. Confira a instrução novamente.')
      }
      nextId = result.nextId
      commit(next)
      selection.value = result.select
    }
  }
}
</script>

<template>
  <section aria-label="Editor de formulário" @keydown="shortcuts">
    <StudioDsCard v-if="!guides.length">
      <p>Este modelo não contém guias de formulário reconhecidas.</p>
      <div v-if="pendingField" id="flex-placement-hint" class="field-actions">
        <p role="status" class="field-hint">Clique na guia para posicionar {{ pendingField.title }}. Pelo teclado, use as setas e pressione Enter.</p>
        <StudioDsButton variant="secondary" @click="cancelPlacement">Cancelar posicionamento</StudioDsButton>
      </div>
      <p v-if="addError && (addOpen || pendingField)" role="alert" class="text-ds-danger">{{ addError }}</p>
      <StudioLaudosFlexVoiceSteps v-if="active !== false" class="mt-3"
        :guide-name="print != null ? 'Texto de impressão' : 'Modelo'" :selection-size="0"
        :has-guide="false" :has-print="print != null" :disabled="disabled" :prepare="prepareInstruction" />
      <div v-if="previous.length || future.length" class="mt-3 flex gap-2">
        <StudioDsButton variant="secondary" :disabled="disabled || !previous.length" @click="stepHistory('undo')">Desfazer</StudioDsButton>
        <StudioDsButton variant="secondary" :disabled="disabled || !future.length" @click="stepHistory('redo')">Refazer</StudioDsButton>
      </div>
    </StudioDsCard>
    <template v-else>
      <div class="visual-toolbar">
        <div ref="guideStrip" class="guide-strip" role="group" aria-label="Guias do formulário">
          <button v-for="item in guides" :key="item.id" :data-guide-id="item.id" type="button" class="guide-button"
            :aria-pressed="item.id === guideId" :disabled="disabled || !!drag" @click="selectGuide(item.id)">
            {{ displayGuide(item.title) }}
          </button>
        </div>
        <div class="visual-actions">
          <select class="control jump-guide" aria-label="Ir para a guia" :value="guideId" :disabled="disabled || !!drag"
            @change="selectGuide(Number(($event.target as HTMLSelectElement).value))">
            <option v-for="item in guides" :key="item.id" :value="item.id">{{ displayGuide(item.title) }}</option>
          </select>
          <button type="button" class="guide-button" title="Desfazer" aria-label="Desfazer" :disabled="disabled || !!drag || !previous.length" @click="stepHistory('undo')">
            <i class="bi bi-arrow-counterclockwise" aria-hidden="true" />
          </button>
          <button type="button" class="guide-button" title="Refazer" aria-label="Refazer" :disabled="disabled || !!drag || !future.length" @click="stepHistory('redo')">
            <i class="bi bi-arrow-clockwise" aria-hidden="true" />
          </button>
          <button type="button" class="guide-button" :aria-expanded="inspectorOpen" aria-controls="flex-inspector" @click="inspectorOpen = !inspectorOpen">
            {{ inspectorOpen ? 'Recolher painel' : 'Mostrar painel' }}
          </button>
        </div>
      </div>
      <div class="field-actions">
        <StudioDsButton variant="secondary" icon="bi-plus-lg" :disabled="disabled || !!drag"
          :aria-expanded="addOpen" aria-controls="flex-add-field" @click="toggleAdd">Adicionar campo</StudioDsButton>
        <StudioDsButton variant="secondary" icon="bi-mic" :disabled="disabled"
          :aria-expanded="voiceOpen" @click="voiceOpen = !voiceOpen">Editar por voz ou texto</StudioDsButton>
        <StudioDsButton v-if="!voiceOpen" variant="secondary" icon="bi-question-circle" aria-haspopup="dialog"
          @click="openCommandGuide">Comandos disponíveis</StudioDsButton>
        <p class="field-hint">Arraste no fundo da guia ou use Ctrl + clique para selecionar vários campos.</p>
        <p v-if="selected?.hasFunction" class="text-sm">A cópia está indisponível para campos com função própria.</p>
        <p role="status" class="text-sm">{{ copyMessage }}</p>
      </div>
      <form v-if="addOpen" id="flex-add-field" class="add-field" @submit.prevent="preparePlacement">
        <label>Tipo
          <select v-model="newType" class="control" :disabled="disabled">
            <option v-for="(label, type) in objectTypes" :key="type" :value="type">{{ label }}</option>
          </select>
        </label>
        <label>Título<input ref="addTitle" v-model="newTitle" class="control" required :disabled="disabled"></label>
        <label>Variável<input v-model="newVariable" class="control" placeholder="VR_NOME" required :disabled="disabled"></label>
        <div class="add-actions">
          <StudioDsButton type="submit" :disabled="disabled || !!drag">Escolher posição</StudioDsButton>
          <StudioDsButton variant="ghost" @click="addOpen = false">Cancelar</StudioDsButton>
        </div>

      </form>
      <div v-if="pendingField" id="flex-placement-hint" class="field-actions">
        <p role="status" class="field-hint">Clique na guia para posicionar {{ pendingField.title }}. Pelo teclado, use as setas e pressione Enter.</p>
        <StudioDsButton variant="secondary" @click="cancelPlacement">Cancelar posicionamento</StudioDsButton>
      </div>
      <p v-if="addError && (addOpen || pendingField)" role="alert" class="text-ds-danger">{{ addError }}</p>
      <StudioLaudosFlexVoiceSteps v-if="voiceOpen && guide && active !== false" ref="voiceSteps" class="mb-3"
        :guide-name="displayGuide(guide.title)" :selection-size="selection.size"
        :has-guide="true" :has-print="print != null"
        :disabled="disabled || !!drag" :prepare="prepareInstruction" />
      <div class="visual-layout" :class="{ 'with-inspector': inspectorOpen }">
        <div class="min-w-0">
          <div ref="viewport" class="canvas-viewport" tabindex="0" aria-label="Área rolável do formulário" :aria-describedby="pendingField ? 'flex-placement-hint' : undefined">
            <div ref="canvasElement" class="canvas" :class="{ 'gesture-active': !!drag }"
              :style="{ width: canvas.width + 'px', height: canvas.height + 'px' }"
              @pointerdown.self="startSelection" @pointermove="moveDrag" @pointerup="finishDrag"
              @pointercancel="finishDrag" @lostpointercapture="finishDrag">
              <div v-for="item in visualObjects" :key="item.id" :data-field-id="item.id" class="canvas-item" :inert="!!pendingField"
                :class="{ 'is-selected': highlighted.has(item.id), 'is-editable': item.editable, 'is-label': item.type === 'LB', 'is-checkbox': item.type === 'CHK',
                  'is-empty-label': item.type === 'LB' && !previewTexts.get(item.id)?.trim(),
                  'is-short-text': item.type === 'TX', 'is-long-text': item.type === 'TG' }"
                :style="{ left: item.x / twips + 'px', top: item.y / twips + 'px', width: Math.max(1, (checkboxWidths.get(item.id) ?? item.width) / twips) + 'px', height: Math.max(1, item.height / twips) + 'px', '--model-width': item.width / twips + 'px' }">
                <button type="button" class="canvas-field" :class="{ 'is-multiline': item.type === 'TG' }"
                  :style="fieldStyle(item)" :title="selectionName(item)" :aria-label="selectionName(item)" :aria-pressed="highlighted.has(item.id)"
                  :disabled="disabled" @click="clickField($event, item)" @dblclick="openClickEvent(item)" @pointerdown="startDrag($event, item, 'move')">
                  <span v-if="item.type === 'CHK'" class="checkbox-preview" aria-hidden="true" />
                  <span class="field-content">{{ item.type === 'CHK' ? item.title
                    : item.type === 'TX' || item.type === 'TG' || item.type === 'LB' ? previewTexts.get(item.id)
                    : previewTexts.get(item.id) || selectionName(item) }}</span>
                </button>
                <span v-if="selected?.id === item.id && item.editable && drag?.mode !== 'select'" class="resize-handle" aria-hidden="true"
                  @pointerdown.stop="startDrag($event, item, 'resize')" />
              </div>
              <div v-if="pendingField" class="placement-layer" aria-hidden="true" @pointermove="previewPlacement"
                @click.stop="placeField(pointerPoint($event))">
                <div v-if="placementPoint" class="placement-preview"
                  :style="{ left: placementPoint.x / twips + 'px', top: placementPoint.y / twips + 'px',
                    width: pendingField.width / twips + 'px', height: pendingField.height / twips + 'px' }">
                  {{ pendingField.title }}
                </div>
              </div>
              <div v-if="marquee" class="selection-box" aria-hidden="true"
                :style="{ left: marquee.x / twips + 'px', top: marquee.y / twips + 'px',
                  width: marquee.width / twips + 'px', height: marquee.height / twips + 'px' }" />
              <p v-if="!visualObjects.length" class="pointer-events-none p-4">Adicione um campo para começar a montar esta guia.</p>
            </div>
          </div>
        </div>
        <div id="flex-inspector" v-show="inspectorOpen" class="visual-inspector">
          <StudioDsCard title="Campos da guia">
            <ul class="max-h-52 space-y-1 overflow-auto">
              <li v-for="item in guide?.objects" :key="item.id">
                <button type="button" class="field-option" :aria-pressed="highlighted.has(item.id)"
                  :disabled="disabled || !!drag" @click="showObject(item, $event)">
                  {{ selectionName(item) }} <small>{{ item.type }}</small>
                </button>
              </li>
            </ul>
            <p v-if="!guide?.objects.length">Nenhum campo nesta guia.</p>
          </StudioDsCard>
          <StudioDsCard v-if="previewSelection" :key="previewSelection.id" title="Propriedades do campo">
            <p class="mb-2 break-all text-sm">{{ selectionName(previewSelection) }}</p>
            <p v-if="!previewSelection.editable" class="mb-2 text-sm">Tipo preservado para consulta.</p>
            <p class="mb-2 text-sm">Tipo: {{ previewSelection.type }}{{ objectTypes[previewSelection.type as keyof typeof objectTypes] ? ' · ' + objectTypes[previewSelection.type as keyof typeof objectTypes] : '' }}</p>
            <label class="mb-2 grid gap-1 text-sm">Variável
              <textarea ref="variableField" class="control variable-field" rows="2" :value="previewSelection.variable" readonly />
            </label>
            <StudioDsButton v-if="previewSelection.variable" class="mb-3" variant="secondary" @click="copyVariable">Copiar nome</StudioDsButton>
            <StudioDsButton v-if="previewSelection.clickEditable" class="mb-3" variant="secondary" icon="bi-code-slash"
              :disabled="disabled || !!drag" @click="openClickEvent(previewSelection)">Editar evento Click</StudioDsButton>
            <StudioDsButton v-if="previewSelection.editable && ['LB', 'TX', 'TG'].includes(previewSelection.type)" class="mb-3"
              variant="secondary" icon="bi-sliders" aria-haspopup="dialog" :disabled="disabled || !!drag" @click="openFieldProperties(previewSelection)">
              Editar propriedades do valor
            </StudioDsButton>
            <label class="mb-3 grid gap-1 text-sm">Título
              <input class="control" type="text" :value="previewSelection.title"
                :disabled="disabled || !!drag || !previewSelection.editable" @change="updateField($event, 'title')">
            </label>
            <div class="grid grid-cols-2 gap-2">
              <label v-for="dimension in dimensions" :key="dimension.key" class="grid gap-1 text-sm">
                {{ dimension.label }} <small>(twips)</small>
                <input class="control" type="number" :min="dimension.min" :max="maxTwips" step="1" :value="previewSelection[dimension.key]"
                  :disabled="disabled || !!drag || !previewSelection.editable" @change="updateDimension($event, dimension)">
              </label>
            </div>
            <fieldset class="mt-4 grid gap-2 text-sm" :disabled="disabled || !!drag || !previewSelection.editable">
              <p>{{ currentFont.fontFamily }} · {{ String(currentFont.fontSizePoints).replace('.', ',') }} pt{{ currentFont.bold ? ' · Negrito' : '' }}{{ currentFont.italic ? ' · Itálico' : '' }}</p>
              <StudioDsButton variant="secondary" icon="bi-fonts" @click="fontOpen = true">Fonte…</StudioDsButton>
              <label v-for="editor in textEditors" :key="editor.property" class="grid gap-1">
                {{ editor.label }} <small v-if="isRtf(previewSelection[editor.property])">Fonte RTF</small>
                <input v-if="previewSelection.type === 'TX' && editor.property === 'text'" class="control"
                  :value="previewSelection.text" @change="updateField($event, 'text')">
                <textarea v-else class="control" rows="3" :value="previewSelection[editor.property] ?? ''" @change="updateField($event, editor.property)" />
                <span v-if="isRtf(previewSelection[editor.property])" class="text-preview">{{ flexPreviewText(previewSelection[editor.property] ?? '') }}</span>
              </label>
            </fieldset>
            <p v-if="propertyError" role="alert" class="text-ds-danger">{{ propertyError }}</p>
          </StudioDsCard>
          <StudioDsCard v-else-if="highlighted.size > 1" title="Seleção de campos">
            <p role="status">{{ highlighted.size }} campos selecionados</p>
            <p class="field-hint">Arraste qualquer campo selecionado para mover o grupo.</p>
          </StudioDsCard>
        </div>
      </div>
      <StudioLaudosFlexFieldPropertiesDialog v-if="fieldProperties" :data="fieldProperties" :apply="applyFieldProperties" @close="fieldProperties = undefined" />
      <StudioLaudosFlexFontDialog v-if="fontOpen" :initial="currentFont" :apply="applyFont" @close="fontOpen = false" />
      <StudioLaudosFlexClickDialog v-if="clickTarget && guide" :title="selectionName(clickTarget)" :guide="displayGuide(guide.title)"
        :variable="clickTarget.variable" :script="clickTarget.clickScript ?? ''" :apply="applyClickEvent" @close="clickFieldId = undefined" />
    </template>
  </section>
</template>

<style scoped>
.visual-toolbar { display: flex; align-items: start; gap: .6rem; margin-bottom: .5rem; }
.guide-strip { display: flex; flex: 1; min-width: 0; gap: .3rem; overflow-x: auto; padding: .2rem .25rem .45rem; }
.visual-actions { display: flex; gap: .3rem; align-items: center; padding: .2rem .25rem; min-width: 0; }
.guide-button { flex: none; white-space: nowrap; border: 1px solid var(--ds-divider, #87929c); border-radius: .4rem; padding: .35rem .6rem; font-size: .85rem; }
.guide-button[aria-pressed="true"] { background: var(--ds-primary, Highlight); color: white; }
.guide-button:disabled { opacity: .45; }
.visual-actions .jump-guide { width: min(15rem, 25vw); padding: .35rem .5rem; font-size: .85rem; }
.field-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem .65rem; margin-bottom: .5rem; }
.field-hint { font-size: .85rem; color: var(--ds-text-secondary, #52627a); }
.add-field { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); align-items: end; gap: .65rem; padding: .75rem; margin-bottom: .65rem; border: 1px solid var(--ds-divider, #c9d5df); border-radius: .6rem; background: var(--ds-surface, Canvas); }
.add-field label { display: grid; gap: .25rem; font-size: .85rem; }
.add-field p { grid-column: 1 / -1; }
.add-actions { display: flex; flex-wrap: wrap; gap: .3rem; }
.visual-layout { --visual-height: max(24rem, calc(100dvh - 15rem)); display: grid; grid-template-columns: minmax(0, 1fr); gap: .65rem; }
.visual-inspector { display: grid; align-content: start; gap: .6rem; min-width: 0; }
.canvas-viewport { block-size: var(--visual-height); overflow: auto; border: 1px solid var(--ds-divider, #a9bdcc); border-radius: .75rem; background: var(--ds-surface-elevated, #f3f7fa); }
.canvas { position: relative; isolation: isolate; min-width: 100%; min-height: 100%; background-image: radial-gradient(color-mix(in srgb, var(--ds-text, #263c50) 12%, transparent) 1px, transparent 1px); background-size: 16px 16px; }
.placement-layer { position: absolute; inset: 0; z-index: 10; cursor: crosshair; }
.placement-preview {
  position: absolute; border: 2px dashed var(--ds-primary, Highlight); border-radius: .3rem;
  background: var(--ds-surface-elevated, Canvas); color: var(--ds-text, CanvasText);
  overflow: hidden; padding-inline: .35rem; pointer-events: none;
}
.canvas.gesture-active { user-select: none; }
.canvas-item { position: absolute; z-index: 1; border: 1px solid var(--ds-divider, #a9bdcc); background-color: var(--ds-surface, Canvas); border-radius: .3rem; }
.canvas-item.is-label { z-index: 0; border: 0; background: transparent; }
.canvas-item.is-empty-label { box-shadow: inset 0 0 0 1px var(--ds-divider, #a9bdcc); }
.canvas-item.is-checkbox { border: 0; background: transparent; pointer-events: none; }
.is-checkbox .canvas-field { pointer-events: auto; width: max-content; max-width: 100%; min-width: min(100%, var(--model-width)); }
.is-checkbox .resize-handle { pointer-events: auto; }
.canvas-field {
  appearance: none;
  display: flex;
  align-items: center;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0 .25rem;
  border: 0;
  border-radius: inherit;
  background: none;
  box-shadow: none;
  color: inherit;
  text-align: left;
  font: 9pt/1.15 Arial, sans-serif;
}
.field-content { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; pointer-events: none; }
.canvas-field.is-multiline, .is-label .canvas-field { align-items: flex-start; }
.canvas-field.is-multiline { overflow: hidden; }
.canvas-field.is-multiline .field-content { white-space: pre-wrap; overflow-wrap: anywhere; }
.is-label .field-content { overflow: visible; white-space: pre; }
.is-label .canvas-field { padding: 0; }
.checkbox-preview { flex: 0 0 .9em; height: .9em; border: 1px solid currentColor; border-radius: .15em; margin-inline-end: .35em; background: var(--ds-surface, Canvas); }
.is-checkbox .field-content { white-space: normal; overflow-wrap: normal; max-height: 100%; }
.is-checkbox:hover .field-content, .is-checkbox:focus-within .field-content { overflow: visible; white-space: normal; background: var(--ds-surface, Canvas); }
.is-checkbox .resize-handle { inset-inline-end: auto; inset-inline-start: max(0px, calc(var(--model-width) - 14px)); }
.is-checkbox.is-selected { outline: 0; }
.is-checkbox.is-selected::after { content: ''; position: absolute; pointer-events: none; inset: 0 auto 0 0; width: var(--model-width); outline: 2px solid var(--ds-primary, Highlight); }
.is-editable .canvas-field { touch-action: none; cursor: move; }
.canvas-item.is-selected { outline: 2px solid var(--ds-primary, Highlight); z-index: 2; }
.canvas-item.is-label.is-selected { z-index: 0; }
.resize-handle { position: absolute; inset-inline-end: 0; inset-block-end: 0; width: 14px; height: 14px; border: 2px solid var(--ds-surface, Canvas); border-radius: 3px; background: var(--ds-primary, Highlight); cursor: nwse-resize; touch-action: none; }
.selection-box { position: absolute; z-index: 4; pointer-events: none; border: 1px solid var(--ds-primary, Highlight); background: color-mix(in srgb, var(--ds-primary, Highlight) 15%, transparent); }
.field-option, .control { width: 100%; border: 1px solid var(--ds-divider, #87929c); border-radius: .4rem; padding: .5rem; color: inherit; background: var(--ds-surface, Canvas); }
.field-option { text-align: left; overflow-wrap: anywhere; }
.variable-field { resize: vertical; overflow-wrap: anywhere; }
.text-preview { white-space: pre-wrap; overflow-wrap: anywhere; }
.field-option[aria-pressed="true"] { border-inline-start: 4px solid var(--ds-primary, Highlight); }
.field-option:focus-visible, .canvas-field:focus-visible, .control:focus-visible, .guide-button:focus-visible { outline: 2px solid var(--ds-primary, Highlight); outline-offset: 2px; }
@media (min-width: 1024px) {
  .visual-layout.with-inspector { grid-template-columns: minmax(0, 1fr) minmax(15rem, 18rem); }
  .visual-inspector { max-block-size: var(--visual-height); overflow-y: auto; }
}
@media (max-width: 720px) {
  .visual-toolbar { flex-direction: column; gap: .2rem; }
  .guide-strip, .visual-actions { width: 100%; }
  .visual-actions .jump-guide { flex: 1; width: 0; }
  .visual-layout { --visual-height: max(18rem, 60dvh); }
}
</style>
