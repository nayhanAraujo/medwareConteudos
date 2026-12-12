<script setup lang="ts">
import { createPinch, dropAfterMidpoint, filterGestureCursor, pinchRatio, resolveMeasureMove, trackingGapMs, type GestureHand, type GesturePoint, type MeasureMove } from '~/utils/studioGesture'

import { createGestureLayout, projectGestureOrder, stageGestureMove } from '~/utils/studioGestureLayout'

const layout = createGestureLayout()
const props = defineProps<{model: HTMLElement | null; revision: unknown; active: boolean; disabled: boolean; precision: boolean; applyPositions: (moves: MeasureMove[]) => Promise<boolean>}>()
type Detection = { points: GestureHand; side: string; confidence: number }
type Destination = { move: MeasureMove }
const tray = ref<HTMLElement | null>(null)
const parked = ref<string[]>([])
const history = ref<MeasureMove[][]>([])
function stage(next: MeasureMove[]) {
  history.value = [...history.value.slice(-49), pending.value]
  pending.value = next
  notice.value = ''
}
function undo() {
  const before = history.value.pop()
  if (before) pending.value = before
  clearFlashes()
}
function discard() {
  pending.value = []
  history.value = []
  clearFlashes()
}
function clearFlashes() {
  for (const key of Object.keys(flashes)) delete flashes[key]
}
function restore(id:string) { parked.value = parked.value.filter(key=>key!==id) }
function trayItem(point:GesturePoint) {
  const root = tray.value
  if (!root) return
  for (const node of root.querySelectorAll<HTMLElement>('[data-parked]')) {
    const r = node.getBoundingClientRect()
    if (point.x>=r.left && point.x<=r.right && point.y>=r.top && point.y<=r.bottom) return node.dataset.parked
  }
}
function track() {
  return { pinch: createPinch(), interrupted:false, opening:false, point: null as GesturePoint | null, hover: '', held: '', offset: {x:0,y:0}, last: 0, missing: false, row: null as HTMLElement | null, after: false, destination: null as Destination | null }
}
const tracks = reactive({ Left: track(), Right: track() })
const positions = reactive<Record<string, GesturePoint>>({})
const shown = reactive<Record<string,GesturePoint>>({})

const flashes = reactive<Record<string,number>>({})
const items = ref<{id:string; name:string; unit?:string}[]>([])
const sections = ref<{id:string; name:string; items:string[]}[]>([])
const pending = ref<MeasureMove[]>([])
const saving = ref(false)
const notice = ref('')
const dragging = computed(() => !!(tracks.Left.held || tracks.Right.held))
let observer: MutationObserver | undefined
function refresh() {
  layout.invalidate()
  const model = props.model
  if (!model) return
  const rows = Array.from(model.querySelectorAll<HTMLElement>('[data-gesture-section]'))
  items.value = rows.filter(row => row.dataset.gestureItem).map(row => ({id:row.dataset.gestureItem!,unit:row.dataset.gestureUnit,name:row.dataset.gestureLabel || row.dataset.gestureItem!}))
  const headings = Array.from(model.querySelectorAll<HTMLElement>('[data-gesture-select]:not([data-gesture-select-item])'))
  sections.value = [...new Set(rows.map(row => row.dataset.gestureSection!))].map(id => ({
    id, name:headings.find(h => h.dataset.gestureSelect === id)?.textContent?.trim() || id,
    items:rows.filter(row => row.dataset.gestureSection === id && row.dataset.gestureItem).map(row => row.dataset.gestureItem!)
  }))
}
watch(() => props.model, model => {
  observer?.disconnect()
  if (model) {
    observer = new MutationObserver(refresh)
    observer.observe(model,{childList:true,subtree:true,attributes:true,attributeFilter:['data-gesture-label','data-gesture-section']})
    refresh()
  }
}, {immediate:true, flush:'post'})
watch(() => props.active ? props.model : null, model => layout.attach(model), {flush:'post',immediate:true})
onBeforeUnmount(() => { observer?.disconnect(); layout.attach(null) })
function freeze() {
  for (const t of Object.values(tracks)) {
    if (t.held) {
      delete shown[t.held]
      delete positions[t.held]
    }
    Object.assign(t, track())
  }
}
function interrupt(t: ReturnType<typeof track>) {
  if (!t.held) { Object.assign(t,track()); return }
  t.interrupted = true
  t.missing = true
  t.opening = false
  t.destination = null
  t.row = null
  t.pinch.reset()
}
function trackingLost() {
  for (const t of Object.values(tracks)) if (!t.interrupted) interrupt(t)
}
watch(() => props.revision, () => {
  freeze()
  discard()
  refresh()
  parked.value = parked.value.filter(id=>items.value.some(item=>item.id===id))
}, {flush:'post'})
watch(() => [props.disabled,props.active], freeze)
function sample(hands: Detection[], time: number, aspect: number) {
  if (!props.active || props.disabled || saving.value) { freeze(); return }
  for (const side of ['Left','Right'] as const) {
    const t = tracks[side]
    const candidates = hands.filter(h => h.side === side && h.confidence >= 0.65)
    const hand = candidates.length === 1 ? candidates[0]!.points : null
    const tip = hand?.[8]
    if (!hand || !tip) {
      t.hover = ''
      t.missing = true
      if (time-t.last > trackingGapMs || candidates.length > 1) interrupt(t)
      continue
    }
    const axis = (n:number,size:number) => Math.min(size-1,Math.max(0,(n-0.04)/0.92*size))
    const raw = {x:axis(1-tip.x,innerWidth),y:axis(tip.y,innerHeight)}
    const ratio = pinchRatio(hand,aspect)
    if (t.point && !t.interrupted && (time-t.last > trackingGapMs || Math.hypot(raw.x-t.point.x,raw.y-t.point.y)>Math.max(innerWidth,innerHeight)*0.25)) interrupt(t)
    if (t.missing && t.held && !t.interrupted && (!t.point || Math.hypot(raw.x-t.point.x,raw.y-t.point.y)>75 || ratio === null || ratio>=0.48)) interrupt(t)
    const point = filterGestureCursor(t.point,raw,props.precision,!!t.held,{x:innerWidth,y:innerHeight},time-t.last)
    t.last = time
    t.point = point
    const action = t.pinch.sample(ratio,time)
    if (action === 'lost') { interrupt(t); continue }
    if (t.interrupted) {
      const frozen = shown[t.held]
      const size = slots.value.find(s=>s.id===t.held)
      if (action !== 'grab' || !frozen || !size || point.x<frozen.x || point.x>frozen.x+size.width || point.y<frozen.y || point.y>frozen.y+size.height) continue
      t.interrupted = false
      t.offset = {x:point.x-frozen.x,y:point.y-frozen.y}
    }
    t.missing = false
    const parkedId = trayItem(point)
    const box = parkedId ? undefined : layout.hit(point,t.held ? t.row : undefined)
    const row = box?.node
    t.hover = parkedId || box?.id || ''
    if (action === 'grab' && !t.held && t.hover && tracks[side === 'Left'?'Right':'Left'].held !== t.hover) {
      const origin = parkedId ? slots.value.find(s=>s.id===parkedId) : box
      if (!origin) continue
      t.held = t.hover
      delete flashes[t.held]
      t.offset = parkedId ? {x:Math.min(32,origin.width/2),y:origin.height/2} : {x:point.x-origin.x,y:point.y-origin.y}
      shown[t.held] = {x:point.x-t.offset.x,y:point.y-t.offset.y}
    }
    if (!t.held) continue
    // Opening the pinch moves the fingertip. Keep the last visible target
    // through the release debounce instead of hit-testing the raw landmark.
    if (ratio === null || ratio < 0.48 || (!t.opening && !t.destination)) {
      positions[t.held] = {x:point.x-t.offset.x,y:point.y-t.offset.y}
      if (!row) t.row=null
      let destination: Destination | null = null
      if (row && box) {
        const after = !box.id || dropAfterMidpoint(point.y-box.y-box.height/2, t.row===row ? t.after : undefined)
        t.row = row
        t.after = after
        const currentOrder = projected.value?.find(s=>s.id===box.section)?.items ?? []
        const anchor = after && box.id ? currentOrder[currentOrder.indexOf(box.id)+1] : box.id
        const move = {sourceId:t.held,sectionId:box.section,beforeItemId:anchor ?? null}
        if (resolveMeasureMove(projected.value ?? sections.value,move)!==null) destination = {move}
      }
      if (destination?.move.sectionId !== t.destination?.move.sectionId || destination?.move.beforeItemId !== t.destination?.move.beforeItemId) t.destination = destination
    }
    t.opening = ratio !== null && ratio >= 0.48
    if (action !== 'release') continue
    const id = t.held
    if (t.destination) {
      const next = stageGestureMove(sections.value,pending.value,t.destination.move)
      if (next) {
        stage(next)
        restore(id)
        flashes[id] = time + 850
      } else notice.value = 'O destino mudou. Escolha a posição novamente.'
    } else if (!t.row && !parked.value.includes(id)) {
      parked.value = [...parked.value,id]
    } else if (t.row) restore(id)
    delete shown[id]
    delete positions[id]
    t.held = ''
    t.destination = null
    t.row = null
    t.opening = false
  }
}
const projected = computed(() => projectGestureOrder(sections.value,pending.value))
const review = computed(() => projected.value?.filter(s=>pending.value.some(m=>m.sectionId===s.id)) ?? null)
const preview = computed(() => {
  const moves = Object.values(tracks).flatMap(t=>t.destination ? [t.destination.move] : [])
  return projectGestureOrder(projected.value ?? sections.value,moves) ?? projected.value ?? sections.value
})
const slots = ref<{id?:string;x:number;y:number;width:number;height:number}[]>([])
let previousPreview: typeof preview.value | undefined
let layoutState = ''
function animate(time:number, elapsed:number) {
  const measured = layout.measure()
  const held = Object.values(tracks).map(t=>t.held).filter(Boolean)
  const docked = Object.keys(flashes).filter(id=>flashes[id]!>time)
  const state = JSON.stringify([held,docked,parked.value])
  if (measured || previousPreview!==preview.value || state!==layoutState) {
    slots.value = layout.update(projected.value ?? sections.value,preview.value,held,docked,parked.value)
    previousPreview = preview.value
    layoutState = state
  }
  layout.hover(Object.values(tracks).filter(t=>!t.held && t.hover).map(t=>t.hover))
  const alpha = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1-Math.exp(-elapsed/32)
  for (const id of held) {
    const target = positions[id], current = shown[id]
    if (!target || !current) continue
    if (!Object.values(tracks).some(t=>t.held===id && t.missing)) {
      shown[id] = {x:current.x+(target.x-current.x)*alpha,y:current.y+(target.y-current.y)*alpha}
    }
    layout.lift(id,shown[id]!)
  }
}
const name = (id:string) => items.value.find(i=>i.id===id)?.name || id
async function confirmPositions() {
  if (props.disabled || saving.value || dragging.value || !pending.value.length || !review.value) return
  saving.value=true
  try { if (await props.applyPositions([...pending.value])) { discard(); notice.value='Posições aplicadas.' } }
  finally { saving.value=false }
}
const dragPoint = computed(() => Object.values(tracks).find(t => t.held && !t.missing)?.point)
const navigationPoint = computed(()=>Object.values(tracks).find(t=>!t.missing && t.point)?.point)
const hoverIds = computed(()=>Object.values(tracks).map(t=>t.hover))
const instructions = computed(()=>Object.values(tracks).filter(t=>t.held).map(t=>{
  const target = t.destination?.move
  const section = sections.value.find(s=>s.id===target?.sectionId)
  if (t.interrupted) return name(t.held)+' · Retome a pinça sobre o cartão ou pressione Esc.'
  if (section && target) return name(t.held)+' → '+section.name+(target.beforeItemId ? ' · Antes de '+name(target.beforeItemId) : ' · No fim')+' · Solte para encaixar'
  return 'Segurando '+name(t.held)+' · Aproxime da posição desejada e abra os dedos.'
}))
defineExpose({animate,sample,freeze,trackingLost,navigationPoint,dragging,dragPoint,confirmPositions})
</script>
<template>
  <Teleport v-if="model && active && parked.length" :to="model">
    <aside ref="tray" class="gesture-tray" aria-label="Medidas em organização">
      <strong>Medidas em organização ({{ parked.length }})</strong>
      <div class="flex flex-wrap gap-2">
        <button v-for="id in parked" :key="id" type="button" :data-parked="id"
          :class="{'gesture-hover':hoverIds.includes(id)}" :disabled="saving"
          :aria-label="'Retornar '+name(id)+' à lista'" title="Retornar à lista"
          @click="restore(id)">
          {{ name(id) }} <small>{{ items.find(i=>i.id===id)?.unit }}</small>
          <i class="bi bi-arrow-return-left" aria-hidden="true"/>
        </button>
      </div>
    </aside>
  </Teleport>
  <Teleport to="body">
    <div v-if="active && !disabled" aria-hidden="true" class="pointer-events-none fixed inset-0 z-40 overflow-hidden">
      <template v-for="(t,side) in tracks" :key="side">
        <span v-if="t.point" class="gesture-ring"
          :class="{target: t.hover, closed:t.held, lost:t.missing}"
          :style="{transform:'translate3d('+t.point.x+'px,'+t.point.y+'px,0)'}"/>
        <template v-if="t.destination">
          <span v-for="slot in slots.filter(s=>s.id===t.held)" :key="slot.id" class="gesture-slot"
            :style="{left:slot.x+'px',top:slot.y+'px',width:slot.width+'px',height:slot.height+'px'}">Solte para encaixar</span>
        </template>
      </template>
      <div v-if="instructions.length" class="gesture-instructions">
        <div v-for="(instruction,i) in instructions" :key="i">{{ instruction }}</div>
      </div>
    </div>
  </Teleport>
  <section v-if="pending.length" aria-label="Revisar posições" class="space-y-2 rounded-xl border border-ds-divider p-3">
    <h3 class="text-sm font-semibold">{{ pending.length }} {{ pending.length === 1 ? 'alteração pendente' : 'alterações pendentes' }}</h3>
    <template v-if="review">
      <ul class="max-h-36 space-y-1 overflow-auto text-sm">
        <li v-for="move in pending" :key="move.sourceId">
          <i class="bi bi-check-circle-fill text-ds-success" aria-hidden="true"/>
          {{ name(move.sourceId) }} → {{ review.find(s=>s.id===move.sectionId)?.name }}
          <small class="block text-ds-muted">Posição {{ (review.find(s=>s.id===move.sectionId)?.items.indexOf(move.sourceId) ?? -1)+1 }}</small>
        </li>
      </ul>
      <details>
        <summary>Ver detalhes</summary>
        <div v-for="s in review" :key="s.id"><strong>{{ s.name }}</strong>
          <ol class="list-decimal pl-6"><li v-for="id in s.items" :key="id">{{ name(id) }}</li></ol>
        </div>
      </details>
    </template>
    <p v-else role="status">O destino mudou. Descarte as propostas e escolha as posições novamente.</p>
    <div class="grid gap-2">
      <StudioDsButton variant="secondary" :disabled="saving || dragging || !history.length" @click="undo">Desfazer última</StudioDsButton>
      <StudioDsButton :disabled="disabled || saving || dragging || !review" @click="confirmPositions">Aplicar posições ({{ pending.length }})</StudioDsButton>
      <StudioDsButton variant="secondary" :disabled="saving || dragging" @click="discard">Descartar alterações</StudioDsButton>
    </div>
  </section>
  <p v-if="notice" role="status">{{notice}}</p>
</template>
