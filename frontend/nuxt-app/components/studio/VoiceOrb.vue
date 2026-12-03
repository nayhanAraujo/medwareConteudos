<script setup lang="ts">
const props = defineProps<{
  phase: 'waiting' | 'ready' | 'speaking' | 'processing' | 'applied' | 'idle'
  status: string
  micLevel: number
  deadline: number
}>()

const remaining = ref(0)
watch(() => props.deadline, (deadline, _previous, onCleanup) => {
  const update = () => { remaining.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) }
  update()
  if (!deadline || !remaining.value) return
  const timer = setInterval(() => {
    update()
    if (!remaining.value) clearInterval(timer)
  }, 150)
  onCleanup(() => clearInterval(timer))
}, { immediate: true })

const scale = computed(() => props.phase === 'ready' || props.phase === 'speaking'
  ? 1 + props.micLevel * 0.18
  : 1)
</script>

<template>
  <div class="voice-orb" :data-phase="phase">
    <div class="voice-orb-stage" aria-hidden="true">
      <div class="voice-orb-sphere" :style="{ '--voice-orb-scale': scale }">
        <span class="voice-orb-globe"></span>
        <span class="voice-orb-radar"></span>
        <span class="voice-orb-inner-ring"></span>
        <span class="voice-orb-orbit voice-orb-orbit-gold"></span>
        <span class="voice-orb-orbit voice-orb-orbit-blue"></span>
        <span class="voice-orb-orbit voice-orb-orbit-vertical"></span>
        <span class="voice-orb-center">
          <i v-if="phase === 'applied'" class="bi bi-check-lg"></i>
          <i v-else-if="phase === 'processing'" class="bi bi-three-dots"></i>
          <i v-else-if="phase === 'speaking'" class="bi bi-soundwave"></i>
          <i v-else class="bi bi-mic"></i>
        </span>
      </div>
    </div>
    <p role="status" class="voice-orb-caption">{{ status }}</p>
    <p v-if="phase === 'ready' && remaining" class="voice-orb-countdown">
      {{ remaining }} s para começar
    </p>
  </div>
</template>

<style scoped>
.voice-orb {
  --orb-blue: #68e0ff;
  --orb-gold: #f2bd76;
  --orb-color: var(--orb-blue);
  display: grid;
  justify-items: center;
  margin-bottom: .75rem;
  padding: .6rem .75rem .75rem;
  overflow: hidden;
  border: 1px solid var(--color-ds-divider);
  border-radius: .75rem;
  color: #edf8ff;
  background: radial-gradient(ellipse at 50% 38%, #14334a, #101c2d 72%);
}

.voice-orb-stage {
  display: grid;
  place-items: center;
  min-height: 9.5rem;
  width: 100%;
}

.voice-orb-sphere {
  position: relative;
  width: min(6.6rem, 58%);
  aspect-ratio: 1;
  color: var(--orb-color);
  transform: scale(var(--voice-orb-scale, 1));
  transition: transform 120ms ease-out, opacity 180ms ease-out;
}

.voice-orb-sphere > span { position: absolute; }

.voice-orb-globe {
  inset: 0;
  border: 1px solid currentColor;
  border-radius: 50%;
  background:
    radial-gradient(circle, currentColor .55px, transparent .85px) 0 0 / 5px 5px,
    radial-gradient(circle, transparent 38%, color-mix(in srgb, currentColor 25%, transparent));
  box-shadow: inset 0 0 1rem #66e5ff44, 0 0 1.3rem #66e5ff36;
}

.voice-orb-radar {
  inset: 7%;
  border: 2px dotted currentColor;
  border-radius: 50%;
  opacity: .7;
}

.voice-orb-inner-ring {
  inset: 18%;
  border: 1px solid currentColor;
  border-radius: 50%;
  background: #10283d99;
  box-shadow: 0 0 0 .28rem color-mix(in srgb, currentColor 22%, transparent);
}

.voice-orb-orbit {
  inset: 38% -14%;
  border: 1px solid currentColor;
  border-radius: 50%;
  box-shadow: 0 0 .45rem color-mix(in srgb, currentColor 55%, transparent);
}

.voice-orb-orbit-gold { color: var(--orb-gold); transform: rotate(-24deg); }
.voice-orb-orbit-blue { transform: rotate(35deg); }
.voice-orb-orbit-vertical { opacity: .55; transform: rotate(82deg); }

.voice-orb-center {
  display: grid;
  place-items: center;
  inset: 32%;
  border: 1px solid currentColor;
  border-radius: 50%;
  background: #122b42;
  font-size: 1rem;
}

.voice-orb-caption, .voice-orb-countdown { margin: 0; text-align: center; }
.voice-orb-caption { font-size: .875rem; font-weight: 600; }
.voice-orb-countdown { margin-top: .2rem; color: #c1d5e9; font-size: .75rem; font-variant-numeric: tabular-nums; }
[data-phase='waiting'] .voice-orb-sphere, [data-phase='idle'] .voice-orb-sphere { opacity: .62; }
[data-phase='processing'] { --orb-color: var(--orb-gold); }
[data-phase='processing'] .voice-orb-radar { animation: voice-orb-turn 2.5s linear infinite; }
[data-phase='applied'] { --orb-color: #94f4bf; }

@keyframes voice-orb-turn { to { transform: rotate(360deg); } }

@media (prefers-reduced-motion: reduce) {
  .voice-orb-sphere { transform: none; transition: none; }
  [data-phase='processing'] .voice-orb-radar { animation: none; }
}
</style>
