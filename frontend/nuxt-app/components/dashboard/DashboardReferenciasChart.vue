<template>
  <section class="dash-panel dash-chart-panel references">
    <div class="references-heading">
      <h2 class="dash-chart-title">Referências por ano de publicação</h2>
      <div v-if="items.length && !loading && !error" class="references-actions">
        <button type="button" class="dash-button" :aria-pressed="showTable" @click="showTable = !showTable">
          {{ showTable ? 'Ver gráfico' : 'Ver dados' }}
        </button>
        <button ref="focusButton" type="button" class="dash-button" aria-label="Abrir modo de foco" title="Modo de foco" @click="openFocus">
          <i class="bi bi-arrows-fullscreen" aria-hidden="true" />
        </button>
      </div>
    </div>

    <p v-if="loading" class="dash-muted" role="status">Carregando referências…</p>
    <div v-else-if="error" class="dash-state">
      <p role="alert">Não foi possível consultar as referências.</p>
      <button type="button" class="dash-button" @click="$emit('retry')">Tentar novamente</button>
    </div>
    <p v-else-if="!items.length" class="dash-muted" role="status">Nenhuma referência cadastrada.</p>
    <div v-else-if="showTable" class="reference-content reference-table">
      <table>
        <thead><tr><th scope="col">Ano de publicação</th><th scope="col">Referências</th></tr></thead>
        <tbody><tr v-for="item in items" :key="item.year"><th scope="row">{{ item.year }}</th><td>{{ dashboardNumber.format(item.total) }}</td></tr></tbody>
      </table>
    </div>
    <div v-else class="reference-content chart-scroll" tabindex="0" aria-label="Gráfico de referências por ano">
      <div class="bars" :style="barWidth">
        <DashboardChart kind="bar" label="Referências por ano de publicação. Use Ver dados para consultar as contagens."
          :labels="labels" :datasets="datasets" />
      </div>
    </div>

    <dialog ref="dialog" class="dash-panel focus-dialog" aria-labelledby="references-focus-title" @close="closeFocus">
      <div class="references-heading">
        <h2 id="references-focus-title" class="dash-chart-title">Referências por ano de publicação</h2>
        <div class="references-actions">
          <DashboardThemeToggle />
          <button type="button" class="dash-button" autofocus @click="dialog?.close()">Fechar</button>
        </div>
      </div>
      <div v-if="focused" class="focus-chart chart-scroll" tabindex="0" aria-label="Gráfico ampliado de referências">
        <div class="bars" :style="barWidth">
          <DashboardChart kind="bar" label="Referências por ano de publicação" :labels="labels" :datasets="datasets" />
        </div>
      </div>
    </dialog>
  </section>
</template>

<script setup lang="ts">
import { dashboardNumber, type DashboardReferenciasAnoItem } from '~/composables/useDashboardInsights'

const props = defineProps<{ items: DashboardReferenciasAnoItem[]; loading: boolean; error: boolean }>()
defineEmits<{ retry: [] }>()

const showTable = ref(false)
const focused = ref(false)
const dialog = ref<HTMLDialogElement>()
const focusButton = ref<HTMLButtonElement>()
const labels = computed(() => props.items.map(item => item.year))
const datasets = computed(() => [{ label: 'Referências', data: props.items.map(item => item.total), color: '--dash-bars' }])
const barWidth = computed(() => ({ minWidth: `${props.items.length * 48 + 38}px` }))

function openFocus() {
  dialog.value?.showModal()
  focused.value = true
}

function closeFocus() {
  focused.value = false
  focusButton.value?.focus()
}
</script>

<style scoped>
.references { min-width: 0; }
.references-heading { display: flex; justify-content: space-between; align-items: start; gap: .5rem; flex-wrap: wrap; }
.references-actions { display: flex; flex-wrap: wrap; gap: .35rem; }
.reference-content { height: 19rem; margin-top: .65rem; }
.chart-scroll { overflow-x: auto; scrollbar-color: var(--dash-scroll) var(--dash-surface); }
.bars { height: 100%; }
.reference-table { overflow: auto; }
.reference-table table { border-collapse: collapse; width: 100%; font-size: .8rem; }
.reference-table th, .reference-table td { text-align: left; padding: .45rem; border-bottom: 1px solid var(--dash-border); }
.reference-table thead { position: sticky; top: 0; background: var(--dash-surface); }
.focus-dialog { color: var(--dash-text); width: min(960px, 94vw); max-height: 90dvh; margin: auto; }
.focus-dialog::backdrop { background: #070e1bba; }
.focus-chart { height: clamp(12rem, 60dvh, 32rem); margin-top: .65rem; }
@media (min-width: 1280px) {
  .references { display: flex; flex-direction: column; }
  .reference-content { flex: 1 1 19rem; min-height: 19rem; }
  .reference-table { height: 0; }
}
</style>
