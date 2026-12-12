<script setup lang="ts">
import { createGestureNavigation, navigationPose, pinchRatio, trackingGapMs, type GestureHand, type GesturePoint, type GestureSelection, type MeasureMove } from '~/utils/studioGesture'
import StudioGestureBoard from './GestureBoard.vue'
import type { Ref } from 'vue'
import { framingHint, handBounds, projectHandBounds, type HandBounds } from '~/utils/studioGesture'

const props = defineProps<{
  model: HTMLElement | null
  revision: string | number | null
  applyPositions: (moves: MeasureMove[]) => Promise<boolean>
  suspended?: string
  pinchSuspended?: boolean
}>()
const emit = defineEmits<{ select: [selection: GestureSelection] }>()
const base = useRuntimeConfig().app.baseURL
const board = ref<InstanceType<typeof StudioGestureBoard> | null>(null)
const video = ref<HTMLVideoElement | null>(null)
const state = ref<'off' | 'starting' | 'ready'>('off')
const error = ref('')
const desktop = ref(false)
const cursor = ref<GesturePoint | null>(null)
const outline = ref<DOMRect | null>(null)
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
function reset() {
  board.value?.freeze()
  bounds.value = null
  palmSize.value = 0
  cursor.value = null
  outline.value = null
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

function render() {
  animation = requestAnimationFrame(render)
  const now = performance.now()
  const elapsed = lastRender ? Math.min(now - lastRender, 32) : 0
  lastRender = now
  if (blocked()) {
    reset()
    board.value?.animate(now,elapsed)
    return
  }
  if (lastResult && now - lastResult > trackingGapMs) {
    board.value?.trackingLost()
    resetNavigation()
    cursor.value = null
    lastResult = 0
  }
  board.value?.animate(now,elapsed)
  if (scrolling.value && scrollSpeed) scrollModel(scrollSpeed * elapsed / 1000)
  if (board.value?.dragPoint) {
    const {x,y} = board.value.dragPoint
    const rect = props.model?.getBoundingClientRect()
    if (rect && x>=rect.left && x<=rect.right) {
      const top = Math.max(0,rect.top)
      const bottom = Math.min(innerHeight,rect.bottom)
      const edge = 64
      const speed = Math.max(0,1-(bottom-y)/edge) - Math.max(0,1-(y-top)/edge)
      if (speed) scrollModel(Math.min(1,Math.max(-1,speed))*elapsed*0.36)
    }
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

type WorkerReply = { type: 'ready' | 'error' } | { type: 'frame'; hands: { points: GestureHand; side: string; confidence: number }[]; timestamp: number; aspect: number }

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
        if (lastResult - data.timestamp <= trackingGapMs && !blocked()) {
          board.value?.sample(data.hands, data.timestamp, data.aspect)
          const hand = data.hands[0]?.points
          bounds.value = hand ? handBounds(hand) : null
          palmSize.value = hand ? Math.hypot((hand[0]!.x-hand[9]!.x)*data.aspect, hand[0]!.y-hand[9]!.y) : 0
          if (hand && data.hands.length === 1 && !board.value?.dragging) {
            const tip = hand[8]!
            cursor.value = board.value?.navigationPoint ?? { x:(1-tip.x)*innerWidth, y:tip.y*innerHeight }
            updateNavigation(hand, data.aspect, pinchRatio(hand,data.aspect), data.timestamp, cursor.value)
          } else { cursor.value = null; outline.value = null; resetNavigation() }
        }
        else if (blocked()) reset()
        else board.value?.trackingLost()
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

defineExpose({ confirmPositions: () => board.value?.confirmPositions() })
watch(() => [props.revision, props.suspended, props.model], reset, { flush: 'sync' })
watch(() => props.pinchSuspended, suspended => { if (suspended && board.value?.dragging) reset() }, { flush: 'sync' })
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
        <input v-model="precision" type="checkbox" :disabled="board?.dragging"> Modo Precisão
      </label>
    </div>
    <p v-if="suspended" role="status">{{ suspended }}</p>
    <p v-else-if="state === 'starting'" role="status">Aguardando câmera e reconhecimento de mãos…</p>
    <template v-else-if="state === 'ready'">
      <p role="status">{{ guide }}</p>
      <p v-if="scrolling || selectionStatus" role="status">{{ scrolling ? 'Rolagem ativa.' : selectionStatus }}</p>
    </template>
    <StudioGestureBoard ref="board" :model="model" :revision="revision" :active="state === 'ready'" :disabled="!!suspended || !!pinchSuspended" :precision="precision" :apply-positions="applyPositions" />
    <details><summary>Como usar os gestos</summary>
      <ul class="mt-2 list-disc space-y-1 pl-5">
        <li>Mantenha o indicador sobre a medida até aparecer “Selecionada” na linha. Depois, diga “Mova esta medida…”</li>
        <li>Para selecionar uma seção, mantenha o indicador sobre o título.</li>
        <li>Abra a palma sobre o modelo, aguarde a ativação e mova a mão para cima ou para baixo para rolar.</li>
        <li>Feche a pinça sobre uma medida e solte na vaga destacada. O ✓ confirma a prévia. Use Aplicar posições para gravar o conjunto.</li>
        <li>Solte no espaço livre para colocar na área de apoio. Pegue novamente com qualquer mão ou clique no cartão para retornar à lista.</li>
        <li>Se perder o rastreamento, abra a mão e faça nova pinça sobre o cartão. Esc cancela o arraste.</li>
      </ul>
    </details>
    <p v-if="error" role="alert" class="text-ds-danger">{{ error }}</p>
  </section>
  <Teleport to="body">
    <div v-if="cursor" aria-hidden="true" class="pointer-events-none fixed inset-0 z-40 overflow-hidden text-ds-primary-accent">
      <div v-if="outline" class="absolute rounded outline-2 outline-current"
        :class="progress > 0 && progress < 1 ? 'outline-solid' : 'outline-dashed text-ds-muted'"
        :style="{ left: outline.left + 'px', top: outline.top + 'px', width: outline.width + 'px', height: outline.height + 'px' }" />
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
