<script setup lang="ts">
import { createPinch, dropAfterMidpoint, filterGestureCursor, pinchRatio, resolveMeasureMove, trackingGapMs, type GestureHand, type GesturePoint, type MeasureMove } from '~/utils/studioGesture'

import { createGestureLayout, projectGestureOrder } from '~/utils/studioGestureLayout'

const layout = createGestureLayout()
const props = defineProps<{model: HTMLElement | null; revision: unknown; active: boolean; disabled: boolean; precision: boolean; applyPositions: (moves: MeasureMove[]) => Promise<boolean>}>()
type Detection = { points: GestureHand; side: string; confidence: number }
type Destination = { move: MeasureMove; x: number; y: number; width: number }
function track() {
  return { pinch: createPinch(), point: null as GesturePoint | null, hover: '', held: '', offset: {x:0,y:0}, last: 0, missing: false, row: null as HTMLElement | null, after: false, destination: null as Destination | null }
}
const tracks = reactive({ Left: track(), Right: track() })
const positions = reactive<Record<string, GesturePoint>>({})
const sizes = reactive<Record<string,{width:number;height:number}>>({})
const shown = reactive<Record<string,GesturePoint>>({})
const settling = new Set<string>()
const flashes = reactive<Record<string,number>>({})
const items = ref<{id:string; name:string; unit?:string}[]>([])
const sections = ref<{id:string; name:string; items:string[]}[]>([])
const pending = ref<MeasureMove[]>([])
const saving = ref(false)
const notice = ref('')
const dragging = computed(() => !!(tracks.Left.held || tracks.Right.held))
const workspace = ref<HTMLElement | null>(null)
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
  Object.assign(tracks.Left, track())
  Object.assign(tracks.Right, track())
}
watch(() => props.revision, () => { freeze(); pending.value = []; refresh(); for (const id of Object.keys(shown)) if (!items.value.some(i=>i.id===id)) delete shown[id] }, {flush:'post'})
watch(() => [props.disabled,props.active], freeze)
function sample(hands: Detection[], time: number, aspect: number) {
  if (!props.active || props.disabled || saving.value) { freeze(); return }
  for (const side of ['Left','Right'] as const) {
    const t = tracks[side]
    const candidates = hands.filter(h => h.side === side && h.confidence >= 0.65)
    const hand = candidates.length === 1 ? candidates[0]!.points : null
    const tip = hand?.[8]
    if (!hand || !tip) {
      t.destination = null
      t.hover = ''
      t.missing = true
      if (time-t.last > trackingGapMs || candidates.length > 1) Object.assign(t,track())
      continue
    }
    const axis = (n:number,size:number) => Math.min(size-1,Math.max(0,(n-0.04)/0.92*size))
    const raw = {x:axis(1-tip.x,innerWidth),y:axis(tip.y,innerHeight)}
    if (t.point && (time-t.last > trackingGapMs || Math.hypot(raw.x-t.point.x,raw.y-t.point.y)>Math.max(innerWidth,innerHeight)*0.25)) Object.assign(t,track())
    const ratio = pinchRatio(hand,aspect)
    if (t.missing && t.held && (!t.point || Math.hypot(raw.x-t.point.x,raw.y-t.point.y)>75 || ratio === null || ratio>=0.48)) Object.assign(t,track())
    t.missing = false
    t.last = time
    const point = filterGestureCursor(t.point,raw,props.precision,!!t.held,{x:innerWidth,y:innerHeight})
    t.point = point
    const box = layout.hit(point)
    const card = Object.keys(shown).reverse().find(id => {
      const p = shown[id]!, size = sizes[id]!
      return point.x>=p.x && point.x<p.x+size.width && point.y>=p.y && point.y<p.y+size.height
    })
    const row = box?.node
    t.hover = card || box?.id || ''
    const action = t.pinch.sample(ratio,time)
    if (action === 'grab' && t.hover && tracks[side === 'Left'?'Right':'Left'].held !== t.hover) {
      t.held = t.hover
      settling.delete(t.held)
      const origin = card ? shown[card]! : box!
      if (!card && box) sizes[t.held] = {width:box.width,height:box.height}
      t.offset = {x:point.x-origin.x,y:point.y-origin.y}
      shown[t.held] = {x:origin.x,y:origin.y}
    }
    if (!row || !t.held) t.row=null
    if (!t.held) continue
    positions[t.held] = {x:point.x-t.offset.x,y:point.y-t.offset.y}
    let destination: Destination | null = null
    if (row && box) {
      const rect = {left:box.x,top:box.y,height:box.height,bottom:box.y+box.height,width:box.width}
      const after = !row.dataset.gestureItem || dropAfterMidpoint(point.y-rect.top-rect.height/2, props.precision && t.row===row ? t.after : undefined)
      t.row = row
      t.after = after
      const currentOrder = projected.value?.find(s=>s.id===box.section)?.items ?? []
      const anchor = after && box.id ? currentOrder[currentOrder.indexOf(box.id)+1] : box.id
      const move = {sourceId:t.held,sectionId:box.section,beforeItemId:anchor ?? null}
      if (resolveMeasureMove(projected.value ?? sections.value,move)!==null) destination = {move,x:rect.left,y:after?rect.bottom:rect.top,width:rect.width}
    }
    if (destination?.move.sectionId !== t.destination?.move.sectionId || destination?.move.beforeItemId !== t.destination?.move.beforeItemId) t.destination = destination
    if (action === 'release') {
      const candidate = pending.value.filter(m=>m.sourceId!==t.held)
      if (t.destination && layout.hit(raw)?.node===row && projectGestureOrder(sections.value,[...candidate,t.destination.move])) {
        pending.value = [...candidate,t.destination.move]
        settling.add(t.held)
        flashes[t.held] = time + 850
      } else if (!row && projectGestureOrder(sections.value,candidate)) pending.value = candidate
      t.held = ''
      t.destination = null
    }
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
  const state = JSON.stringify([held,docked])
  if (measured || previousPreview!==preview.value || state!==layoutState) {
    slots.value = layout.update(projected.value ?? sections.value,preview.value,held,docked)
    previousPreview = preview.value
    layoutState = state
  }
  layout.hover(Object.values(tracks).filter(t=>!t.held && t.hover).map(t=>t.hover))
  const alpha = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1-Math.exp(-elapsed/32)
  for (const id of settling) {
    const slot = slots.value.find(s=>s.id===id)
    const current = shown[id]
    if (!slot || !current || Math.hypot(slot.x-current.x,slot.y-current.y)<1 || !docked.includes(id)) {
      delete shown[id]
      delete positions[id]
      settling.delete(id)
    } else {
      shown[id] = {x:current.x+(slot.x-current.x)*alpha,y:current.y+(slot.y-current.y)*alpha}
    }
  }
  for (const id of held) {
    const target = positions[id], current = shown[id]
    if (!target || !current) continue
    shown[id] = {x:current.x+(target.x-current.x)*alpha,y:current.y+(target.y-current.y)*alpha}
  }
}
const name = (id:string) => items.value.find(i=>i.id===id)?.name || id
async function confirmPositions() {
  if (props.disabled || saving.value || dragging.value || !pending.value.length || !review.value) return
  saving.value=true
  try { if (await props.applyPositions([...pending.value])) { pending.value=[]; notice.value='Posições aplicadas.' } }
  finally { saving.value=false }
}
const dragPoint = computed(() => Object.values(tracks).find(t => t.held && !t.missing)?.point)
defineExpose({animate,sample,freeze,dragging,dragPoint,confirmPositions})
</script>
<template>
  <Teleport to="body">
  <div v-if="active" ref="workspace" aria-hidden="true" class="pointer-events-none fixed inset-0 z-40 overflow-hidden">
    <div v-for="(point,id) in shown" :key="id" class="gesture-lift" :style="{width:sizes[id]?.width+'px',height:sizes[id]?.height+'px',transform:`translate3d(${point.x}px,${point.y}px,0)`}">
      <i class="bi bi-grip-vertical"/><span>{{name(String(id))}}</span><small>{{items.find(i=>i.id===id)?.unit}}</small>
    </div>
    <template v-for="(t,side) in tracks" :key="side">
      <span v-if="t.point" aria-hidden="true" class="pointer-events-none fixed z-40 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ds-primary-accent" :style="{left:t.point.x+'px',top:t.point.y+'px'}"/>
      <template v-if="t.destination">
        <span v-for="slot in slots.filter(s=>s.id===t.held)" :key="slot.id" class="gesture-slot"
          :style="{left:slot.x+'px',top:slot.y+'px',width:slot.width+'px',height:slot.height+'px'}"/>
      </template>
    </template>
  </div>
  </Teleport>
  <section v-if="pending.length" aria-label="Revisar posições" class="space-y-2 rounded-xl border border-ds-divider p-3">
    <h3 class="font-semibold">Revisar posições</h3>
    <div v-for="s in review" :key="s.id"><strong>{{s.name}}</strong><ol class="list-decimal pl-6"><li v-for="id in s.items" :key="id">{{name(id)}}
      <button v-if="pending.some(m=>m.sourceId===id)" type="button" :disabled="saving" @click="pending=pending.filter(m=>m.sourceId!==id)">Retirar proposta</button></li></ol></div>
    <p v-if="!review" role="status">O destino mudou. Descarte as propostas e escolha as posições novamente.</p>
    <StudioDsButton :disabled="disabled || saving || dragging || !review" @click="confirmPositions">Aplicar posições</StudioDsButton>
    <StudioDsButton variant="secondary" :disabled="saving" @click="pending=[]">Descartar propostas</StudioDsButton>
  </section>
  <p v-if="notice" role="status">{{notice}}</p>
</template>
