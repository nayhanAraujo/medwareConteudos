<script setup lang="ts">
import { checkFlexNormal, type FlexNormal, type FlexOptions, type FlexRecords } from '~/utils/laudosFlexRecords'

const props = defineProps<{
  mode: 'normals' | 'options'
  records: FlexRecords
  variables: string[]
  validate: (next: FlexRecords) => void
}>()
const emit = defineEmits<{ update: [FlexRecords], pending: [boolean] }>()
const normal = ref<FlexNormal>()
const options = ref<FlexOptions>()
const error = ref('')
const notice = ref('')
const results = ref<string[]>([])
const search = ref('')
let nextId = -1
const filter = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const listed = computed(() => (props.mode === 'normals' ? props.records.normals : props.records.options)
  .filter(item => filter(item.title + ('variable' in item ? ' ' + item.variable : '')).includes(filter(search.value.trim()))))

function open(id: number) {
  error.value = notice.value = ''
  results.value = []
  const table = props.records.normals.find(item => item.id === id)
  const list = props.records.options.find(item => item.id === id)
  normal.value = table && { ...table, rows: table.rows.map(row => ({ ...row })) }
  options.value = list && { ...list, rows: list.rows.map(row => ({ ...row })) }
}

watch(() => {
  const draft = props.mode === 'normals' ? normal.value : options.value
  if (!draft) return false
  const records = props.mode === 'normals' ? props.records.normals : props.records.options
  return JSON.stringify(draft) !== JSON.stringify(records.find(item => item.id === draft.id))
}, pending => emit('pending', pending))

function create() {
  open(Number.NaN)
  if (props.mode === 'normals') {
    normal.value = { id: nextId--, title: '', variable: '', origin: '', destination: '', rows: [] }
  } else {
    options.value = { id: nextId--, position: props.records.options.length + 1, title: '', width: '3195', legend: true, first: '1', format: '00', rows: [] }
  }
}

function submit(next: FlexRecords) {
  results.value = []
  try {
    props.validate(next)
    emit('update', next)
    error.value = ''
    notice.value = 'Alterações aplicadas ao modelo.'
    return true
  } catch (cause) {
    notice.value = ''
    error.value = cause instanceof Error ? cause.message : 'Falha ao aplicar a edição.'
    return false
  }
}

function save() {
  if (props.mode === 'normals' && normal.value) {
    const item = { ...normal.value, rows: normal.value.rows.map(row => ({ ...row })) }
    if (item.id < 0) item.variable = item.variable.trim().toUpperCase()
    const norms = props.records.normals
    if (submit({ ...props.records, normals: norms.some(old => old.id === item.id)
      ? norms.map(old => old.id === item.id ? item : old) : [...norms, item] })) normal.value.variable = item.variable
  } else if (props.mode === 'options' && options.value) {
    const item = { ...options.value, rows: options.value.rows.map(row => ({ ...row })) }
    const lists = props.records.options
    submit({ ...props.records, options: lists.some(old => old.id === item.id)
      ? lists.map(old => old.id === item.id ? item : old) : [...lists, item] })
  }
}

function remove() {
  const item = props.mode === 'normals' ? normal.value : options.value
  if (!item || !window.confirm('Excluir este item do modelo em edição?')) return
  const next = props.mode === 'normals'
    ? { ...props.records, normals: props.records.normals.filter(old => old.id !== item.id) }
    : { ...props.records, options: props.records.options.filter(old => old.id !== item.id) }
  if (submit(next)) {
    normal.value = undefined
    options.value = undefined
  }
}

function move(rows: unknown[], index: number, delta: number) {
  const target = index + delta
  if (target < 0 || target >= rows.length) return
  const [row] = rows.splice(index, 1)
  rows.splice(target, 0, row)
}

const linkedOptions = (value: string) => value && !props.variables.includes(value)
</script>

<template>
  <section class="records-layout">
    <StudioDsCard :title="mode === 'normals' ? 'Tabelas de valores normais' : 'Listas de opções'">
      <label class="field">Buscar<input v-model="search" type="search"></label>
      <StudioDsButton class="mt-2" variant="secondary" icon="bi-plus-lg" :disabled="mode === 'options' && records.options.length >= 255" @click="create">
        {{ mode === 'normals' ? 'Criar tabela' : 'Criar lista' }}
      </StudioDsButton>
      <ul class="item-list">
        <li v-for="item in listed" :key="item.id">
          <button type="button" class="item-link" :aria-pressed="item.id === (mode === 'normals' ? normal?.id : options?.id)" @click="open(item.id)">
            {{ 'position' in item ? item.position + ' · ' : '' }}{{ item.title || 'Sem título' }}
            <small v-if="'variable' in item">{{ item.variable }}</small>
          </button>
        </li>
      </ul>
    </StudioDsCard>
    <StudioDsCard v-if="mode === 'normals' && normal" title="Editar tabela">
      <div class="fields">
        <label class="field">Título<input v-model="normal.title"></label>
        <label class="field">Variável<input v-model="normal.variable" :readonly="normal.id >= 0"></label>
        <label class="field">Valor por
          <select v-model="normal.origin">
            <option disabled value="">Escolha o campo de origem</option>
            <option v-if="linkedOptions(normal.origin)" :value="normal.origin">{{ normal.origin }}</option>
            <option v-for="variable in variables" :key="variable">{{ variable }}</option>
          </select>
        </label>
        <label class="field">Valor para
          <select v-model="normal.destination">
            <option disabled value="">Escolha o campo de destino</option>
            <option v-if="linkedOptions(normal.destination)" :value="normal.destination">{{ normal.destination }}</option>
            <option v-for="variable in variables" :key="variable">{{ variable }}</option>
          </select>
        </label>
      </div>
      <p class="mt-3 text-sm">O intervalo do campo de origem inclui o mínimo e exclui o máximo.</p>
      <div v-for="(row, index) in normal.rows" :key="index" class="record-row">
        <div class="fields">
          <label class="field">Mín.<input v-model="row.min" inputmode="decimal"></label>
          <label class="field">Máx.<input v-model="row.max" inputmode="decimal"></label>
          <label class="field">Val. mín.<input v-model="row.destMin" inputmode="decimal"></label>
          <label class="field">Val. máx.<input v-model="row.destMax" inputmode="decimal"></label>
          <label class="field">Texto<input v-model="row.text"></label>
        </div>
        <div class="buttons">
          <StudioDsButton variant="secondary" :disabled="index === 0" @click="move(normal.rows, index, -1)">Subir</StudioDsButton>
          <StudioDsButton variant="secondary" :disabled="index === normal.rows.length - 1" @click="move(normal.rows, index, 1)">Descer</StudioDsButton>
          <StudioDsButton variant="ghost" @click="normal.rows.splice(index, 1)">Remover faixa</StudioDsButton>
        </div>
      </div>
      <div class="buttons">
        <StudioDsButton variant="secondary" @click="normal.rows.push({ min: '', max: '', text: '', destMin: '', destMax: '', extended: false })">Adicionar faixa</StudioDsButton>
        <StudioDsButton variant="secondary" @click="results = checkFlexNormal(normal); notice = results.length ? '' : 'Nenhum problema encontrado nas faixas.'; error = ''">Verificar</StudioDsButton>
        <StudioDsButton @click="save">Aplicar tabela</StudioDsButton>
        <StudioDsButton v-if="records.normals.some(item => item.id === normal?.id)" variant="ghost" @click="remove">Excluir tabela</StudioDsButton>
      </div>
      <ul v-if="results.length" role="alert" class="text-ds-danger">
        <li v-for="issue in results" :key="issue">{{ issue }}</li>
      </ul>
    </StudioDsCard>
    <StudioDsCard v-else-if="mode === 'options' && options" :title="'Editar lista ' + options.position">
      <div class="fields">
        <label class="field">Título<input v-model="options.title"></label>
        <label class="field">Largura<input v-model="options.width" inputmode="decimal"></label>
        <label class="field">Índice inicial<input v-model="options.first" inputmode="numeric"></label>
        <label class="field">Dígitos da legenda
          <input type="number" min="0" max="30" step="1" :value="options.format.length"
            @change="options.format = '0'.repeat(Math.min(30, Math.max(0, Math.floor(Number(($event.target as HTMLInputElement).value) || 0))))">
        </label>
        <label><input v-model="options.legend" type="checkbox"> Exibir legenda numérica</label>
      </div>
      <div v-for="(row, index) in options.rows" :key="index" class="record-row">
        <div class="fields">
          <label class="field">Título da opção<input v-model="row.title"></label>
          <label class="field">Resposta<select v-model="row.mode">
            <option value="default">Padrão da opção</option>
            <option value="empty">Vazia</option>
            <option value="custom">Personalizada</option>
          </select></label>
        </div>
        <label v-if="row.mode === 'custom'" class="field mt-2">Texto da resposta<textarea v-model="row.response" rows="3" /></label>
        <div class="buttons">
          <StudioDsButton variant="secondary" :disabled="index === 0" @click="move(options.rows, index, -1)">Subir</StudioDsButton>
          <StudioDsButton variant="secondary" :disabled="index === options.rows.length - 1" @click="move(options.rows, index, 1)">Descer</StudioDsButton>
          <StudioDsButton variant="ghost" @click="options.rows.splice(index, 1)">Remover opção</StudioDsButton>
        </div>
      </div>
      <div class="buttons">
        <StudioDsButton variant="secondary" @click="options.rows.push({ title: '', mode: 'default', response: '' })">Adicionar opção</StudioDsButton>
        <StudioDsButton @click="save">Aplicar lista</StudioDsButton>
        <StudioDsButton v-if="records.options.at(-1)?.id === options.id" variant="ghost" @click="remove">Excluir lista</StudioDsButton>
      </div>
    </StudioDsCard>
    <StudioDsCard v-else><p>{{ mode === 'normals' ? 'Selecione ou crie uma tabela.' : 'Selecione ou crie uma lista.' }}</p></StudioDsCard>
    <p v-if="error" role="alert" class="text-ds-danger">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
  </section>
</template>

<style scoped>
.records-layout { display: grid; gap: .8rem; grid-template-columns: minmax(0, 1fr); }
.item-list { max-height: 65vh; overflow: auto; margin-top: .65rem; }
.item-link { width: 100%; padding: .55rem; text-align: start; overflow-wrap: anywhere; border-radius: .35rem; }
.item-link[aria-pressed="true"] { background: var(--ds-surface-elevated, Canvas); outline: 1px solid var(--ds-primary, Highlight); outline-offset: -1px; }
.item-link small { display: block; }
.fields { display: grid; gap: .65rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); }
.field { display: grid; gap: .2rem; font-size: .875rem; }
.field :is(input, select, textarea) { width: 100%; border: 1px solid var(--ds-divider, #87929c); border-radius: .35rem; padding: .4rem; color: inherit; background: var(--ds-surface, Canvas); }
.record-row { margin-top: .7rem; padding: .65rem; border: 1px solid var(--ds-divider, #87929c); border-radius: .5rem; }
.buttons { display: flex; flex-wrap: wrap; gap: .4rem; margin-top: .65rem; }
@media (min-width: 900px) { .records-layout { grid-template-columns: 18rem minmax(0, 1fr); } }
</style>
