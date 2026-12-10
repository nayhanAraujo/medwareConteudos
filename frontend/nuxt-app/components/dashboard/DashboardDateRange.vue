<template>
  <div class="period" role="group" aria-label="Período de atividade">
    <button v-for="option in options" :key="option.value" type="button"
      :aria-pressed="model === option.value" @click="model = option.value">
      {{ option.label }}
    </button>
  </div>
</template>

<script setup lang="ts">
import type { DashboardPeriod } from '~/composables/useDashboardInsights'

const model = defineModel<DashboardPeriod>({ default: '30d' })
const options = [
  { value: 'hoje', label: 'Hoje' },
  { value: 'ontem', label: 'Ontem' },
  { value: '7d', label: '7 dias' },
  { value: '30d', label: '30 dias' }
] as const
</script>

<style scoped>
.period { display: inline-flex; flex-wrap: wrap; gap: .15rem; padding: .2rem; border: 1px solid var(--dash-border); border-radius: .55rem; background: var(--dash-surface); }
.period button { min-width: 44px; min-height: 44px; padding: .46rem .65rem; border: 0; border-radius: .35rem; background: transparent; color: var(--dash-muted); font-size: .78rem; }
.period button:hover, .period button[aria-pressed="true"] { color: var(--dash-text); background: var(--dash-hover); }
</style>
