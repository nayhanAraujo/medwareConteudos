<script setup lang="ts">
import { createGestureNavigation, createPinch, navigationPose, pinchRatio, resolveMeasureMove, trackingGapMs, type GestureHand, type GesturePoint, type GestureSelection, type MeasureMove } from '~/utils/studioGesture'
import type { Ref } from 'vue'
import { dropAfterMidpoint, filterGestureCursor, framingHint, handBounds, projectHandBounds, type HandBounds } from '~/utils/studioGesture'

const props = defineProps<{
  model: HTMLElement | null
  revision: string | number | null
  suspended?: string
  pinchSuspended?: boolean
}>()
const emit = defineEmits<{ move: [move: MeasureMove]; select: [selection: GestureSelection] }>()
const base = useRuntimeConfig().app.baseURL
const video = ref<HTMLVideoElement | null>(null)
const state = ref<'off' | 'starting' | 'ready'>('off')
const error = ref('')
const desktop = ref(false)
const cursor = ref<GesturePoint | null>(null)
const outline = ref<DOMRect | null>(null)
const line = ref<{ x: number; y: number; width: number } | null>(null)
const grabbed = ref<string | null>(null)
const pinch = createPinch()
const navigation = createGestureNavigation()
const progress = ref(0)
const scrolling = ref(false)
const selectionStatus = ref('')
let scrollSpeed = 0
let lastRender = 0
const { expanded, zoom, precision } = inject<{ expanded: Ref<boolean>; zoom: Ref<number>; precision: Ref<boolean> }>(
  'studioGesturePreferences', () => ({ expanded: ref(false), zoom: ref(1), precision: ref(false) }), true
)
const bounds = ref<HandBounds | null>(null)
const palmSize = ref(0)
const previewBounds = computed(() => bounds.value ? projectHandBounds(bounds.value, expanded.value ? zoom.value : 1) : null)
const guide = computed(() => framingHint(bounds.value, palmSize.value, expanded.value ? zoom.value : 1))
const zone = '(min-width: 1024px)'

let screen: MediaQueryList
let worker: Worker | null = null
let stream: MediaStream | null = null
let animation = 0
let startTimeout: ReturnType<typeof setTimeout> | undefined
let generation = 0
let framePending = false
let lastVideoTime = -1
let lastResult = 0
let dragRevision: typeof props.revision
let dragSections: { id: string; items: string[] }[] = []
let smooth: GesturePoint | null = null
let previousDrop: { node: HTMLElement; after: boolean } | null = null

function reset() {
  bounds.value = null
  palmSize.value = 0
  pinch.reset()
  cursor.value = null
  smooth = null
  outline.value = null
  line.value = null
  grabbed.value = null
  dragSections = []
  previousDrop = null
  resetNavigation()
  selectionStatus.value = ''
}

function resetNavigation() {
  navigation.reset()
  scrolling.value = false
  progress.value = 0
  scrollSpeed = 0
}

function scrollModel(delta: number) {
  const model = props.model
  if (!model) return
  const style = getComputedStyle(model)
  if (model.scrollHeight > model.clientHeight && /^(auto|scroll)$/.test(style.overflowY)) {
    model.scrollBy({ top: delta, behavior: 'instant' })
  } else {
    const rect = model.getBoundingClientRect()
    if (rect.bottom > 0 && rect.top < window.innerHeight) window.scrollBy({ top: delta, behavior: 'instant' })
    else resetNavigation()
  }
}

function updateNavigation(hand: GestureHand, aspect: number, ratio: number | null, timestamp: number, point: GesturePoint) {
  const pose = navigationPose(hand, aspect, ratio)
  const model = props.model
  const palm = { x: (1 - (hand[0]!.x + hand[9]!.x) / 2) * window.innerWidth, y: (hand[0]!.y + hand[9]!.y) / 2 * window.innerHeight }
  const hitPoint = pose === 'palm' ? palm : point
  const hit = document.elementFromPoint(hitPoint.x, hitPoint.y)
  if (pose === 'palm' && (scrolling.value || (hit && model?.contains(hit)))) {
    const result = navigation.sample('palm', palm, timestamp, 'palm')
    progress.value = result.progress
    scrolling.value = result.scrolling
    scrollSpeed = result.speed
    outline.value = null
    return
  }
  const target = pose === 'point' || pose === 'uncertain-point' ? hit?.closest<HTMLElement>('[data-gesture-select]') : null
  const sectionId = target?.dataset.gestureSelect
  if (!target || !sectionId || !model?.contains(target)) {
    resetNavigation()
    return
  }
  const itemId = target.dataset.gestureSelectItem
  const result = navigation.sample(JSON.stringify([sectionId, itemId]), point, timestamp, pose === 'point' ? 'point' : 'uncertain-point')
  outline.value = target.getBoundingClientRect()
  progress.value = result.progress
  scrolling.value = false
  scrollSpeed = 0
  if (result.selected) {
    emit('select', { sectionId, itemId })
    selectionStatus.value = itemId ? 'Medida selecionada.' : 'Seção selecionada.'
  }
}

function stop() {
  generation++
  clearTimeout(startTimeout)
  cancelAnimationFrame(animation)
  worker?.terminate()
  worker = null
  stream?.getTracks().forEach(track => track.stop())
  stream = null
  if (video.value) video.value.srcObject = null
  framePending = false
  lastVideoTime = -1
  lastResult = 0
  state.value = 'off'
  reset()
}

function fail(message: string) {
  stop()
  error.value = message
}

function blocked() {
  return !props.model || !!props.suspended || Array.from(
    document.querySelectorAll<HTMLElement>('dialog[open], [aria-modal="true"], .swal2-popup')
  ).some(element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible')
}

function measureOrder() {
  const sections = new Map<string, string[]>()
  for (const node of props.model?.querySelectorAll<HTMLElement>('[data-gesture-section]') ?? []) {
    const { gestureSection: sectionId, gestureItem: itemId } = node.dataset
    if (!sectionId) continue
    if (!sections.has(sectionId)) sections.set(sectionId, [])
    if (itemId) sections.get(sectionId)!.push(itemId)
  }
  return Array.from(sections, ([id, items]) => ({ id, items }))
}

function targetAt(point: GesturePoint) {
  const target = document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>('[data-gesture-section]')
  if (!target || !props.model?.contains(target)) {
    previousDrop = null
    return null
  }
  const { gestureSection: sectionId, gestureItem: itemId, gestureNext } = target.dataset
  if (!sectionId) {
    previousDrop = null
    return null
  }
  const rect = target.getBoundingClientRect()
  const lastSide = precision.value && grabbed.value && previousDrop?.node === target ? previousDrop.after : undefined
  const after = !itemId || dropAfterMidpoint(point.y - (rect.top + rect.height / 2), lastSide)
  previousDrop = grabbed.value && itemId ? { node: target, after } : null
  return { node: target, sectionId, itemId, beforeItemId: after ? gestureNext || null : itemId ?? null, rect, after }
}

function updateHand(hand: GestureHand | null, timestamp: number, aspect: number) {
  const index = hand?.[8]
  const ratio = hand && pinchRatio(hand, aspect)
  const action = pinch.sample(ratio, timestamp)
  if (!hand || !index || action === 'lost') {
    reset()
    return
  }
  const wrist = hand?.[0], palm = hand?.[9]
  palmSize.value = wrist && palm ? Math.hypot((palm.x - wrist.x) * aspect, palm.y - wrist.y) : 0
  bounds.value = handBounds(hand)

  // A smaller active area in the image lets the cursor reach the viewport edges comfortably.
  const map = (value: number, size: number) => Math.max(0, Math.min(size - 1, (value - 0.04) / 0.92 * size))
  const x = map(1 - index.x, window.innerWidth)
  const y = map(index.y, window.innerHeight)
  smooth = filterGestureCursor(smooth, { x, y }, precision.value, !!grabbed.value, { x: window.innerWidth, y: window.innerHeight })
  cursor.value = smooth

  const target = targetAt(smooth)
  if (action === 'grab' && target?.itemId && !props.pinchSuspended) {
    grabbed.value = target.itemId
    dragRevision = props.revision
    dragSections = measureOrder()
  }

  const sourceId = grabbed.value
  outline.value = !sourceId && target?.itemId ? target.rect : null
  const move = sourceId && target ? { sourceId, sectionId: target.sectionId, beforeItemId: target.beforeItemId } : null
  // On release, a lagging cursor must not commit to a row the hand has already left.
  const rawDestination = action === 'release' && precision.value
    ? document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-gesture-section]') : null
  const releaseMatches = action !== 'release' || !precision.value || rawDestination === target?.node
  const valid = move && releaseMatches && resolveMeasureMove(dragSections, move) !== null
  line.value = valid && target
    ? { x: target.rect.left, y: target.after ? target.rect.bottom : target.rect.top, width: target.rect.width }
    : null
  if (action === 'release') {
    grabbed.value = null
    dragSections = []
    previousDrop = null
    line.value = null
    if (move && valid && dragRevision === props.revision && !blocked()) emit('move', move)
  }
  if (sourceId || pinch.isClosed() || action === 'release') resetNavigation()
  else updateNavigation(hand, aspect, ratio, timestamp, smooth)
}

function render() {
  animation = requestAnimationFrame(render)
  const now = performance.now()
  const elapsed = lastRender ? Math.min(now - lastRender, 32) : 0
  lastRender = now
  if (blocked()) {
    reset()
    return
  }
  if (lastResult && now - lastResult > trackingGapMs) reset()
  if (scrolling.value && scrollSpeed) scrollModel(scrollSpeed * elapsed / 1000)
  if (grabbed.value && cursor.value) {
    const y = cursor.value.y
    const edge = 64
    if (y < edge) window.scrollBy(0, -Math.ceil((edge - y) / 16))
    else if (y > window.innerHeight - edge) window.scrollBy(0, Math.ceil((y - window.innerHeight + edge) / 16))
  }
  const currentVideo = video.value
  const currentWorker = worker
  if (!currentWorker || !currentVideo || currentVideo.readyState < 2 || framePending || currentVideo.currentTime === lastVideoTime) return

  lastVideoTime = currentVideo.currentTime
  framePending = true
  const currentGeneration = generation
  void createImageBitmap(currentVideo).then(frame => {
    if (generation !== currentGeneration || blocked()) {
      frame.close()
      if (generation === currentGeneration) framePending = false
      return
    }
    try {
      currentWorker.postMessage({ type: 'frame', timestamp: now, frame }, [frame])
    } catch {
      frame.close()
      fail('Não foi possível analisar a imagem da câmera.')
    }
  }).catch(() => {
    if (generation === currentGeneration) fail('Não foi possível capturar a imagem da câmera.')
  })
}

type WorkerReply = { type: 'ready' | 'error' } | { type: 'frame'; hand: GestureHand | null; timestamp: number; aspect: number }

async function start() {
  if (state.value !== 'off' || blocked()) return
  error.value = ''
  if (!navigator.mediaDevices?.getUserMedia) {
    error.value = 'A câmera precisa de uma página HTTPS ou de localhost.'
    return
  }
  if (!window.Worker || !window.OffscreenCanvas || !window.createImageBitmap) {
    error.value = 'Este navegador não oferece o processamento necessário para gestos.'
    return
  }

  const currentGeneration = ++generation
  state.value = 'starting'
  try {
    const camera = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: 24 } },
      audio: false
    })
    if (currentGeneration !== generation) {
      camera.getTracks().forEach(track => track.stop())
      return
    }
    stream = camera
    const preview = video.value!
    camera.getVideoTracks().forEach(track => track.addEventListener('ended', () => {
      if (generation === currentGeneration) fail('A câmera foi desconectada.')
    }, { once: true }))
    startTimeout = setTimeout(() => fail('O reconhecimento de mãos demorou para iniciar. Tente novamente.'), 20000)
    preview.srcObject = camera
    await preview.play()
    if (currentGeneration !== generation) return

    const asset = (path: string) => new URL(base + path, location.origin).href
    worker = new Worker(asset('studio-gestures/worker.js'))
    worker.onerror = () => fail('Não foi possível carregar o reconhecimento de mãos.')
    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if (generation !== currentGeneration) return
      if (data.type === 'ready') {
        clearTimeout(startTimeout)
        state.value = 'ready'
        render()
      } else if (data.type === 'frame') {
        framePending = false
        lastResult = performance.now()
        if (lastResult - data.timestamp <= trackingGapMs && !blocked()) updateHand(data.hand, data.timestamp, data.aspect)
        else reset()
      } else {
        fail('Não foi possível iniciar ou continuar o reconhecimento de mãos.')
      }
    }
    worker.postMessage({ type: 'start', runtime: asset('studio-gesture-runtime/0.10.32'), model: asset('studio-gestures/hand_landmarker.task') })
  } catch (cause) {
    if (currentGeneration !== generation) return
    const name = cause instanceof Error ? cause.name : ''
    if (name === 'NotAllowedError') fail('A câmera está bloqueada. Confira a permissão do site no navegador.')
    else if (name === 'NotFoundError') fail('Nenhuma câmera foi encontrada.')
    else if (name === 'NotReadableError') fail('Não foi possível acessar a câmera. Confira se ela está em uso.')
    else fail('Não foi possível iniciar a câmera ou o reconhecimento de mãos.')
  }
}

function resize() {
  desktop.value = screen.matches
  if (!desktop.value) stop()
}
function visibility() {
  if (document.hidden) stop()
}
function escape(event: KeyboardEvent) {
  if (event.key === 'Escape') reset()
}

watch(() => [props.revision, props.suspended, props.model], reset, { flush: 'sync' })
watch(() => props.pinchSuspended, suspended => { if (suspended && grabbed.value) reset() }, { flush: 'sync' })
watch(precision, reset, { flush: 'sync' })
onMounted(() => {
  screen = matchMedia(zone)
  resize()
  screen.addEventListener('change', resize)
  document.addEventListener('visibilitychange', visibility)
  document.addEventListener('keydown', escape, true)
  document.addEventListener('pointerdown', reset, true)
  document.addEventListener('dragstart', reset, true)
})
onBeforeUnmount(() => {
  stop()
  screen?.removeEventListener('change', resize)
  document.removeEventListener('visibilitychange', visibility)
  document.removeEventListener('keydown', escape, true)
  document.removeEventListener('pointerdown', reset, true)
  document.removeEventListener('dragstart', reset, true)
})
</script>

<template>
  <section v-if="desktop" class="space-y-2 rounded-xl border border-ds-divider p-4 text-sm" aria-label="Editar com gestos">
    <h2 class="font-semibold">Editar com gestos</h2>
    <button type="button" class="rounded border border-ds-divider px-3 py-2 disabled:opacity-50"
      :disabled="state === 'off' && !!suspended" @click="state === 'off' ? start() : stop()">
      {{ state === 'off' ? 'Ativar câmera' : 'Desativar câmera' }}
    </button>
    <div v-show="state === 'ready'" class="relative overflow-hidden rounded bg-black"
      :class="expanded ? 'w-full max-w-md' : 'w-32'">
      <video ref="video" class="block h-auto w-full origin-center" muted playsinline aria-hidden="true"
        :style="{ transform: 'scale(' + -(expanded ? zoom : 1) + ',' + (expanded ? zoom : 1) + ')' }" />
      <div v-if="previewBounds" aria-hidden="true" class="pointer-events-none absolute rounded border-2 border-white shadow"
        :style="{ left: previewBounds.left * 100 + '%', top: previewBounds.top * 100 + '%',
          width: (previewBounds.right - previewBounds.left) * 100 + '%', height: (previewBounds.bottom - previewBounds.top) * 100 + '%' }" />
    </div>
    <div v-if="state === 'ready'" class="flex flex-wrap items-center gap-2">
      <StudioDsButton variant="secondary" :aria-expanded="expanded" @click="expanded = !expanded">
        {{ expanded ? 'Recolher câmera' : 'Ampliar câmera' }}
      </StudioDsButton>
      <label v-if="expanded" class="inline-flex items-center gap-2">Zoom da prévia
        <select v-model.number="zoom" class="rounded border border-ds-divider bg-ds-surface px-2 py-1 text-ds-text">
          <option :value="1">1×</option><option :value="1.5">1,5×</option><option :value="2">2×</option>
        </select>
      </label>
      <label class="inline-flex items-center gap-2">
        <input v-model="precision" type="checkbox" :disabled="!!grabbed"> Modo Precisão
      </label>
    </div>
    <p v-if="suspended" role="status">{{ suspended }}</p>
    <p v-else-if="state === 'starting'" role="status">Aguardando câmera e reconhecimento de mãos…</p>
    <template v-else-if="state === 'ready'">
      <p role="status">{{ guide }}</p>
      <p v-if="grabbed || scrolling || selectionStatus" role="status">{{ grabbed
        ? (line ? 'Destino válido. Abra os dedos para soltar.' : 'Medida capturada. Aponte para um destino válido.')
        : scrolling ? 'Rolagem ativa.' : selectionStatus }}</p>
    </template>
    <details><summary>Como usar os gestos</summary>
      <ul class="mt-2 list-disc space-y-1 pl-5">
        <li>Mantenha o indicador sobre a medida até aparecer “Selecionada” na linha. Depois, diga “Mova esta medida…”</li>
        <li>Para selecionar uma seção, mantenha o indicador sobre o título.</li>
        <li>Abra a palma sobre o modelo, aguarde a ativação e mova a mão para cima ou para baixo para rolar.</li>
        <li>Faça uma pinça sobre a medida e solte os dedos no destino para movê-la. Use Esc para cancelar.</li>
      </ul>
    </details>
    <p v-if="error" role="alert" class="text-ds-danger">{{ error }}</p>
  </section>
  <Teleport to="body">
    <div v-if="cursor" aria-hidden="true" class="pointer-events-none fixed inset-0 z-40 overflow-hidden text-ds-primary-accent">
      <div v-if="outline" class="absolute rounded outline-2 outline-current"
        :class="progress > 0 && progress < 1 ? 'outline-solid' : 'outline-dashed text-ds-muted'"
        :style="{ left: outline.left + 'px', top: outline.top + 'px', width: outline.width + 'px', height: outline.height + 'px' }" />
      <div v-if="line" class="absolute h-1 -translate-y-1/2 rounded bg-current shadow"
        :style="{ left: line.x + 'px', top: line.y + 'px', width: line.width + 'px' }" />
      <div class="absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-current shadow"
        :class="{ 'bg-current': grabbed }" :style="{ left: cursor.x + 'px', top: cursor.y + 'px' }" />
      <div v-if="progress > 0 && progress < 1" class="absolute -translate-x-1/2 rounded border border-ds-divider bg-ds-surface px-2 py-1 text-xs text-ds-text shadow"
        :style="{ left: `clamp(100px, ${cursor.x}px, calc(100vw - 100px))`, top: `min(${cursor.y + 13}px, calc(100vh - 40px))` }">
        {{ outline ? 'Continue apontando' : 'Mantenha a palma aberta' }}
        <div class="mt-1 h-1 overflow-hidden rounded bg-ds-surface-elevated">
          <div class="h-full bg-ds-primary-accent" :style="{ width: progress * 100 + '%' }" />
        </div>
      </div>
    </div>
  </Teleport>
</template>
