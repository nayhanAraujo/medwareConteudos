<script setup lang="ts">
import { flexFieldKeys, flexValueTypes, type FlexFieldPatch, type FlexFieldValues,
  type readFlexFieldProperties } from '~/utils/laudosFlexFieldProperties'
import type { FlexOptions } from '~/utils/laudosFlexRecords'

type Field = ReturnType<typeof readFlexFieldProperties>['fields'][number]
const props = defineProps<{
  data: { field: Field, linked: Field[], units: string[], formats: string[], options: FlexOptions[] }
  apply: (patches: FlexFieldPatch[]) => void
}>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const selected = reactive({ ...props.data.field.values })
const unit = ref('')
const format = ref('')
const linkedId = ref<number>()
const error = ref('')
const labels = { TVVARIAVEL: 'Tipo de valor', UNIMED: 'Unidade', FORMAT: 'Formato', NOPC: 'Lista vinculada' }
const hasList = ['TX', 'TG'].includes(props.data.field.type)
const validIndex = (value: string, max: number) => /^\d+$/.test(value) && Number(value) <= Math.min(255, max)
const hasIndexOption = (value: string, max: number) => validIndex(value, max) && String(Number(value)) === value
const mask = computed(() => selected.FORMAT === 'new' ? format.value.trim() : props.data.formats[Number(selected.FORMAT)] ?? '')
const example = computed(() => {
  if (selected.TVVARIAVEL === 'T-DATA' && /^(dd\/MM\/yyyy|DD\/mm\/YYYY)$/.test(mask.value)) return '17/10/2026'
  const match = /^0(?:\.([0#]{1,12}))?$/.exec(mask.value)
  if (selected.TVVARIAVEL !== 'T-REAL' || !match) return ''
  const fraction = match[1] ?? ''
  const digits = { minimumFractionDigits: (fraction.match(/0/g) ?? []).length, maximumFractionDigits: fraction.length }
  const number = new Intl.NumberFormat('pt-BR', digits)
  return [53.5, 53.05, 53].map(value => number.format(value)).join(' · ')
})
const valueLabel = (key: keyof FlexFieldValues, value: string) => {
  if (key === 'TVVARIAVEL') return flexValueTypes[value as keyof typeof flexValueTypes] ?? value
  if (key === 'NOPC') return value === '0' ? 'Sem lista' :
    props.data.options.find(item => String(item.position) === value)?.title || `Índice ${value}`
  const catalog = key === 'FORMAT' ? props.data.formats : props.data.units
  return value === 'new' ? (key === 'FORMAT' ? format.value : unit.value) || 'A preencher'
    : validIndex(value, catalog.length - 1) ? catalog[Number(value)] || 'Nenhum' : `Índice ${value}`
}
const changes = computed(() => flexFieldKeys.filter(key => selected[key] !== props.data.field.values[key]))
const functionChanges = computed(() => changes.value.filter(key => key !== 'NOPC'))
const companion = computed(() => props.data.linked.find(item => item.id === linkedId.value))

onMounted(() => dialog.value?.showModal())

function submit() {
  try {
    if (!changes.value.length) return
    if (selected.UNIMED === 'new' && !unit.value.trim()) throw new Error('Informe a nova unidade.')
    if (selected.FORMAT === 'new' && !/^(?:0(?:\.0*#{1,12}|\.0{1,12})?|dd\/MM\/yyyy|DD\/mm\/YYYY)$/.test(mask.value)) {
      throw new Error('Use uma máscara como 0, 0.00, 0.## ou dd/MM/yyyy.')
    }
    const patch = (item: Field, keys: readonly (keyof FlexFieldValues)[]): FlexFieldPatch => {
      const values: Partial<FlexFieldValues> = {}
      for (const key of keys) {
        if (key !== 'FORMAT' && key !== 'UNIMED') values[key] = selected[key]
      }
      return {
        id: item.id, variable: item.variable, values,
        newFormat: keys.includes('FORMAT') ? mask.value : undefined,
        preferredFormat: selected.FORMAT === 'new' ? undefined : Number(selected.FORMAT),
        preferredUnit: selected.UNIMED === 'new' ? undefined : Number(selected.UNIMED),
        newUnit: keys.includes('UNIMED') ? (selected.UNIMED === 'new' ? unit.value.trim() : props.data.units[Number(selected.UNIMED)]) : undefined,
      }
    }
    const patches = [patch(props.data.field, changes.value)]
    if (companion.value && functionChanges.value.length) patches.push(patch(companion.value, functionChanges.value))
    props.apply(patches)
    dialog.value?.close()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Não foi possível aplicar as propriedades.'
  }
}
</script>

<template>
  <dialog ref="dialog" class="field-modal" aria-labelledby="flex-field-values-title" @close="emit('close')">
    <form class="grid gap-4" @submit.prevent="submit">
      <h2 id="flex-field-values-title" class="font-manrope text-lg font-semibold">Valor, unidade e formato</h2>
      <p class="break-words text-sm">{{ data.field.title || data.field.variable }}</p>
      <label>Tipo de valor
        <select v-model="selected.TVVARIAVEL" autofocus>
          <option v-if="!(data.field.values.TVVARIAVEL in flexValueTypes)" :value="data.field.values.TVVARIAVEL">Importado · {{ data.field.values.TVVARIAVEL }}</option>
          <option v-for="(name, value) in flexValueTypes" :key="value" :value="value">{{ name }}</option>
        </select>
      </label>
      <label>Unidade
        <select v-model="selected.UNIMED">
          <option v-if="!hasIndexOption(data.field.values.UNIMED, data.units.length - 1)" :value="data.field.values.UNIMED">Importada · {{ data.field.values.UNIMED }}</option>
          <option v-for="(name, index) in data.units.slice(0, 256)" :key="index" :value="String(index)">{{ name || 'Sem unidade' }} ({{ index }})</option>
          <option value="new">Adicionar unidade…</option>
        </select>
      </label>
      <label v-if="selected.UNIMED === 'new'">Nova unidade<input v-model="unit" maxlength="60"></label>
      <label>Formato
        <select v-model="selected.FORMAT">
          <option v-if="!hasIndexOption(data.field.values.FORMAT, data.formats.length - 1)" :value="data.field.values.FORMAT">Importado · {{ data.field.values.FORMAT }}</option>
          <option v-for="(name, index) in data.formats.slice(0, 256)" :key="index" :value="String(index)">{{ name || 'Sem máscara' }} ({{ index }})</option>
          <option value="new">Adicionar formato…</option>
        </select>
      </label>
      <label v-if="selected.FORMAT === 'new'">Nova máscara<input v-model="format" placeholder="0.##" maxlength="20"></label>
      <p v-if="example" class="text-sm">Exemplo · {{ example }}</p>
      <p v-if="mask === 'dd/MM/yyyy' || mask === 'DD/mm/YYYY'" class="text-sm">Máscara de data do desktop: dd/MM/yyyy. Padrão de fábrica do Laudos UX: DD/mm/YYYY.</p>
      <label v-if="hasList">Lista vinculada
        <select v-model="selected.NOPC">
          <option value="0" :disabled="data.field.multiple">Sem lista</option>
          <option v-if="!hasIndexOption(data.field.values.NOPC, data.options.length)" :value="data.field.values.NOPC">Importada · {{ data.field.values.NOPC }}</option>
          <option v-for="item in data.options" :key="item.id" :value="String(item.position)">{{ item.position }} · {{ item.title || 'Lista sem título' }}</option>
        </select>
        <span v-if="data.field.multiple" class="text-sm">Este campo permite seleção múltipla e exige uma lista.</span>
      </label>
      <label v-if="data.linked.length && functionChanges.length">Função com a mesma variável
        <select v-model="linkedId">
          <option :value="undefined">Alterar apenas o campo</option>
          <option v-for="item in data.linked" :key="item.id" :value="item.id">{{ item.title || item.variable }} · {{ item.variable }} ({{ item.id }})</option>
        </select>
      </label>
      <div v-if="changes.length" class="review" aria-live="polite">
        <h3 class="font-semibold">Antes → depois</h3>
        <ul>
          <li v-for="key in changes" :key="key">{{ labels[key] }} · {{ valueLabel(key, data.field.values[key]) }} → {{ valueLabel(key, selected[key]) }}</li>
        </ul>
        <template v-if="companion && functionChanges.length">
          <h3 class="mt-2 font-semibold">Função · {{ companion.title || companion.variable }}</h3>
          <ul><li v-for="key in functionChanges" :key="key">{{ labels[key] }} · {{ valueLabel(key, companion.values[key]) }} → {{ valueLabel(key, selected[key]) }}</li></ul>
        </template>
      </div>
      <p v-if="error" role="alert" class="text-ds-danger">{{ error }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <StudioDsButton variant="secondary" @click="dialog?.close()">Cancelar</StudioDsButton>
        <StudioDsButton type="submit" :disabled="!changes.length">Aplicar propriedades</StudioDsButton>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.field-modal {
  margin: auto; width: min(33rem, calc(100vw - 1.5rem)); max-height: calc(100dvh - 1.5rem); overflow: auto;
  padding: 1rem; border: 1px solid var(--ds-divider); border-radius: .75rem;
  background: var(--ds-surface, Canvas); color: var(--ds-text, CanvasText); overflow-wrap: anywhere;
}
.field-modal::backdrop { background: #0008; }
.field-modal label { display: grid; gap: .25rem; font-size: .875rem; }
.field-modal :is(input, select) {
  width: 100%; min-width: 0; min-height: 44px; border: 1px solid var(--ds-divider);
  border-radius: .4rem; padding: .4rem .6rem; background: var(--ds-surface-elevated, Canvas); color: inherit;
}
.field-modal :is(input, select):focus-visible { outline: 2px solid var(--ds-primary, Highlight); outline-offset: 2px; }
.review { padding: .75rem; border: 1px solid var(--ds-divider); border-radius: .4rem; font-size: .875rem; }
</style>
