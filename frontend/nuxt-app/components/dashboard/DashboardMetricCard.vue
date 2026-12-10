<template>
  <article class="dash-panel metric" :style="{ '--metric-color': `var(${color})` }">
    <div class="metric-heading">
      <h3>{{ label }}</h3>
      <i :class="`bi bi-${icon}`" aria-hidden="true" />
    </div>
    <p :class="{ unavailable: value == null }">
      {{ loading ? '—' : value == null ? 'Indisponível' : dashboardNumber.format(value) }}
    </p>
  </article>
</template>

<script setup lang="ts">
import { dashboardNumber } from '~/composables/useDashboardInsights'

defineProps<{ label: string; icon: string; color: string; value: number | null; loading: boolean }>()
</script>

<style scoped>
.metric { min-width: 0; padding: .8rem 1rem .9rem; border-top-color: color-mix(in srgb, var(--metric-color) 50%, var(--dash-border)); }
.metric-heading { display: flex; justify-content: space-between; align-items: center; gap: .45rem; min-height: 2.25rem; }
.metric h3 { margin: 0; color: var(--dash-muted); font-size: .8rem; font-weight: 600; overflow-wrap: anywhere; }
.metric i { display: grid; place-items: center; width: 1.85rem; height: 1.85rem; flex: none; border-radius: .5rem; color: var(--metric-color); background: color-mix(in srgb, var(--metric-color) 13%, transparent); }
.metric p { margin: .35rem 0 0; font-size: 1.65rem; line-height: 1; font-weight: 700; font-variant-numeric: tabular-nums; }
.metric p.unavailable { font-size: .83rem; line-height: 1.95rem; color: var(--dash-muted); }
</style>
