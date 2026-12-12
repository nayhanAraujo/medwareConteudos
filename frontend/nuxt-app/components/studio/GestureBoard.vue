<script setup lang="ts">
import { createPinch, dropAfterMidpoint, filterGestureCursor, pinchRatio, resolveMeasureMove, trackingGapMs, type GestureHand, type GesturePoint, type MeasureMove } from '~/utils/studioGesture'

const props = defineProps<{model: HTMLElement | null; revision: unknown; active: boolean; disabled: boolean; precision: boolean; applyPositions: (moves: MeasureMove[]) => Promise<boolean>}>()
type Detection = { points: GestureHand; side: string; confidence: number }
type Destination = { move: MeasureMove; x: number; y: number; width: number }
function track() {
  return { pinch: createPinch(), point: null as GesturePoint | null, hover: '', held: '', last: 0, missing: false, row: null as HTMLElement | null, after: false, destination: null as Destination | null }
}
const tracks = reactive({ Left: track(), Right: track() })
const positions = reactive<Record<string, GesturePoint>>({})
const items = ref<{id:string; name:string}[]>([])
const sections = ref<{id:string; name:string; items:string[]}[]>([])
const pending = ref<MeasureMove[]>([])
const saving = ref(false)
const notice = ref('')
const dragging = computed(() => !!(tracks.Left.held || tracks.Right.held))
const workspace = ref<HTMLElement | null>(null)
let observer: MutationObserver | undefined
function refresh() {
  const model = props.model
  if (!model) return
  const rows = Array.from(model.querySelectorAll<HTMLElement>('[data-gesture-section]'))
  items.value = rows.filter(row => row.dataset.gestureItem).map(row => ({id:row.dataset.gestureItem!,name:row.dataset.gestureLabel || row.dataset.gestureItem!}))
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
onBeforeUnmount(() => observer?.disconnect())
function freeze() {
  Object.assign(tracks.Left, track())
  Object.assign(tracks.Right, track())
}
watch(() => props.revision, () => { freeze(); pending.value = []; refresh() }, {flush:'post'})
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
    const hits = document.elementsFromPoint(point.x,point.y)
    const card = Array.from(workspace.value?.querySelectorAll<HTMLElement>('[data-floating-item]') ?? []).reverse().find(el => {
      const rect = el.getBoundingClientRect()
      return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom
    })
    const row = hits.map(el=>el.closest<HTMLElement>('[data-gesture-section]')).find(el=>el && props.model?.contains(el))
    t.hover = card?.dataset.floatingItem || row?.dataset.gestureItem || ''
    const action = t.pinch.sample(ratio,time)
    if (action === 'grab' && t.hover && tracks[side === 'Left'?'Right':'Left'].held !== t.hover) t.held = t.hover
    if (!row || !t.held) t.row=null
    if (!t.held) continue
    positions[t.held] = point
    t.destination = null
    if (row) {
      const rect = row.getBoundingClientRect()
      const after = !row.dataset.gestureItem || dropAfterMidpoint(point.y-rect.top-rect.height/2, props.precision && t.row===row ? t.after : undefined)
      t.row = row
      t.after = after
      const move = {sourceId:t.held,sectionId:row.dataset.gestureSection!,beforeItemId:(after?row.dataset.gestureNext:row.dataset.gestureItem)||null}
      if (resolveMeasureMove(sections.value,move)!==null) t.destination = {move,x:rect.left,y:after?rect.bottom:rect.top,width:rect.width}
    }
    if (action === 'release') {
      pending.value = pending.value.filter(m=>m.sourceId!==t.held)
      if (t.destination && document.elementsFromPoint(raw.x,raw.y).some(el=>el.closest('[data-gesture-section]')===row)) pending.value.push(t.destination.move)
      t.held = ''
      t.destination = null
    }
  }
}
const review = computed(() => {
  const order = sections.value.map(s=>({...s,items:[...s.items]}))
  for (const move of pending.value) {
    const target = order.find(s=>s.id===move.sectionId)
    const source = order.find(s=>s.items.includes(move.sourceId))
    if (!target || !source || (move.beforeItemId && !target.items.includes(move.beforeItemId))) return null
    source.items.splice(source.items.indexOf(move.sourceId),1)
    target.items.splice(move.beforeItemId ? target.items.indexOf(move.beforeItemId) : target.items.length,0,move.sourceId)
  }
  return order.filter(s=>pending.value.some(m=>m.sectionId===s.id))
})
const name = (id:string) => items.value.find(i=>i.id===id)?.name || id
async function confirmPositions() {
  if (props.disabled || saving.value || dragging.value || !pending.value.length || !review.value) return
  saving.value=true
  try { if (await props.applyPositions([...pending.value])) { pending.value=[]; notice.value='Posições aplicadas.' } }
  finally { saving.value=false }
}
const dragPoint = computed(() => Object.values(tracks).find(t => t.held && !t.missing)?.point)
defineExpose({sample,freeze,dragging,dragPoint,confirmPositions})
</script>
<template>
  <div v-if="active" ref="workspace" class="flex max-h-48 flex-wrap gap-2 overflow-auto py-2">
    <div v-for="item in items" :key="item.id" :data-floating-item="item.id" aria-hidden="true"
      class="pointer-events-none rounded-xl border border-ds-divider bg-ds-surface-elevated px-3 py-2 text-ds-text shadow"
      :class="{'ring-2 ring-ds-primary-accent':Object.values(tracks).some(t=>t.hover===item.id || t.held===item.id)}"
      :style="positions[item.id] ? {position:'fixed',zIndex:38,left:'clamp(5rem,'+positions[item.id]!.x+'px,calc(100vw - 5rem))',top:'clamp(1rem,'+positions[item.id]!.y+'px,calc(100vh - 1rem))',transform:'translate(-50%,-50%)',maxWidth:'12rem'} : {}">{{item.name}}</div>
    <template v-for="(t,side) in tracks" :key="side">
      <span v-if="t.point" aria-hidden="true" class="pointer-events-none fixed z-40 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ds-primary-accent" :style="{left:t.point.x+'px',top:t.point.y+'px'}"/>
      <span v-if="t.destination" class="pointer-events-none fixed z-40 h-1 bg-ds-primary-accent" :style="{left:t.destination.x+'px',top:t.destination.y+'px',width:t.destination.width+'px'}"/>
    </template>
  </div>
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
