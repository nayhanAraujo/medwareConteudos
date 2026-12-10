<template>
  <div class="chart-canvas">
    <canvas ref="canvas" role="img" :aria-label="label" />
    <p v-if="failed" class="dash-muted" role="status">Gráfico indisponível.</p>
  </div>
</template>

<script setup lang="ts">
import type { Chart, ChartConfiguration, Plugin } from 'chart.js'
import { dashboardNumber } from '~/composables/useDashboardInsights'

const props = defineProps<{
  kind: 'bar' | 'line' | 'doughnut'
  label: string
  labels: string[]
  datasets: { label: string; data: number[]; color: string | string[] }[]
}>()

const canvas = ref<HTMLCanvasElement>()
const failed = ref(false)
const theme = useDashboardTheme()

const columnLabels = (color: string): Plugin => ({
  id: 'dashboardColumnLabels',
  afterDatasetsDraw(chart) {
    const { ctx } = chart
    ctx.save()
    ctx.font = '600 11px Inter, sans-serif'
    ctx.fillStyle = color
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    chart.getDatasetMeta(0).data.forEach((bar, index) => {
      ctx.fillText(dashboardNumber.format(Number(chart.data.datasets[0]!.data[index])), bar.x, bar.y - 4)
    })
    ctx.restore()
  }
})

watch([canvas, () => props.kind, () => props.labels, () => props.datasets, theme], async (_, __, onCleanup) => {
  const element = canvas.value
  const { kind, labels, datasets } = props
  if (!element) return
  let chart: Chart | undefined
  let active = true
  onCleanup(() => { active = false; chart?.destroy() })

  try {
    const { default: ChartJs } = await import('chart.js/auto')
    if (!active) return
    const styles = getComputedStyle(element)
    const token = (name: string) => styles.getPropertyValue(name).trim()
    const text = token('--dash-text')
    const muted = token('--dash-muted')
    const surface = token('--dash-surface')
    failed.value = false
    const circular = kind === 'doughnut'
    const configuration: ChartConfiguration = {
      type: kind,
      data: {
        labels: [...labels],
        datasets: datasets.map(({ label, data, color }) => {
          const resolved = Array.isArray(color) ? color.map(token) : token(color)
          return {
            label,
            data: [...data],
            backgroundColor: resolved,
            borderColor: circular ? surface : resolved,
            borderWidth: kind === 'bar' ? 0 : 2,
            borderRadius: kind === 'bar' ? 4 : 0,
            tension: .24,
            pointRadius: 0,
            pointHoverRadius: 4
          }
        })
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        color: muted,
        layout: { padding: kind === 'bar' ? { top: 20, right: 8, left: 8 } : 4 },
        interaction: circular ? { mode: 'nearest', intersect: true } : { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: { backgroundColor: surface, titleColor: text, bodyColor: text, borderColor: token('--dash-button-border'), borderWidth: 1 }
        },
        scales: circular ? undefined : {
          x: { grid: { display: false }, ticks: { color: muted, maxRotation: kind === 'bar' ? 45 : 0, maxTicksLimit: kind === 'line' ? 8 : undefined } },
          y: { beginAtZero: true, grid: { color: token('--dash-grid') }, ticks: { color: muted, precision: 0 } }
        }
      },
      plugins: kind === 'bar' ? [columnLabels(text)] : []
    }
    chart = new ChartJs(element, configuration)
  }
  catch (error) {
    if (active) {
      failed.value = true
      console.error('Falha ao renderizar gráfico do dashboard', error)
    }
  }
}, { flush: 'post' })
</script>

<style scoped>
.chart-canvas { position: relative; height: 100%; min-width: 0; }
.chart-canvas p { position: absolute; inset: 1rem; }
</style>
