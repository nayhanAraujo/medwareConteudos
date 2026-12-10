<template>
  <section class="dash-panel dash-chart-panel">
    <h3 class="dash-chart-title">Atividades recentes</h3>
    <ul class="feed" aria-label="Registros recentes" tabindex="0">
      <li v-for="(item, index) in items" :key="index">
        <i :class="`bi bi-${types[item.kind].icon}`" :style="{ color: `var(${types[item.kind].color})` }" aria-hidden="true" />
        <div>
          <p><strong>{{ item.user }}</strong> {{ item.action }} · {{ item.entity }}</p>
          <time :datetime="item.at">{{ displayDate(item.at) }}</time>
        </div>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { activityTypes, type DashboardActivityItem } from '~/composables/useDashboardInsights'

defineProps<{ items: DashboardActivityItem[] }>()
const types = {
  versoesScripts: activityTypes[0],
  alteracoesScripts: activityTypes[1],
  alteracoesPaineis: activityTypes[2]
}

function displayDate(value: string) {
  // The API returns Firebird wall-clock time. Keep it aligned with the chosen calendar period.
  const [date, time] = value.split('T')
  return `${date.split('-').reverse().join('/')} às ${time.slice(0, 8)}`
}
</script>

<style scoped>
.feed { list-style: none; margin: .55rem 0 0; padding: 0 .4rem 0 0; max-height: 16rem; overflow-y: auto; scrollbar-color: var(--dash-scroll) var(--dash-surface); scrollbar-gutter: stable; }
.feed li { display: flex; align-items: baseline; gap: .6rem; padding: .6rem .1rem; border-top: 1px solid var(--dash-border); font-size: .8rem; overflow-wrap: anywhere; }
.feed p { margin: 0; line-height: 1.4; }
.feed time { display: block; margin-top: .2rem; font-size: .72rem; color: var(--dash-muted); }
</style>
