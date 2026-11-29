<script setup lang="ts">
import type { NormalityRange, StudioNormality, StudioVariable, StudioItem } from '~/types/studioDraft'
import { dictatedRange, formatNormalityLimit, normalitySeed } from '~/utils/studioNormality'
const props = defineProps<{ name:string; unit?:string; section:string; summary:string; item:StudioItem; variable?:StudioVariable; catalog?:StudioVariable[]; current?:StudioNormality|null; imported?:boolean; stale:boolean; busy:boolean; error?:string; suggestion?:string }>()
const emit = defineEmits<{ apply:[value:StudioNormality|null,code?:number]; close:[] }>()
const dialog = ref<HTMLDialogElement|null>(null)
const bind = ref<number|null>(null)
const variable = computed(() => props.variable ?? props.catalog?.find(v => v.codVariavel === bind.value))
const seed = normalitySeed(props.item, props.variable)
const source = ref<'referencia'|'padrao'|'personalizada'>('personalizada')
const comment = ref(seed.comment)
const blank = () => ({ sexo:'A', min:'', max:'', classe:'' })
function editable(row: NormalityRange) {
  return { sexo: row.sexo?.trim().toUpperCase() || 'A', min: formatNormalityLimit(row.min),
    max: formatNormalityLimit(row.max), classe: row.classe || '' }
}
const rows = ref(seed.rows.length ? seed.rows.map(editable) : [blank()])
const format = ref<StudioNormality['formato']>(props.current?.formato ??
  (seed.rows.some(r => r.classe) ? (seed.rows.some(r => !r.classe) ? 'mista' : 'classes')
    : !seed.rows.length && seed.comment ? 'comentario' : 'faixas'))
const reference = ref(props.current?.referencia ?? null)
const edited = ref(false)
const blocked = ref(seed.blocked)
const spoken = props.suggestion && dictatedRange(props.suggestion)
if (spoken && !seed.rows.length && !seed.comment && !seed.blocked) {
  rows.value = [{ ...blank(), sexo:'', ...spoken }]
}
const references = computed(() => [...new Map((variable.value?.referencias ?? []).map(r => [r.referencia, r] as const)).values()])
const referenceFormats = computed(() => [...new Set((variable.value?.referencias ?? [])
  .filter(row => row.referencia === reference.value)
  .map(row => row.nota ? 'comentario' : row.classe ? 'classes' : 'faixas'))])
const referenceFormat = ref<'comentario'|'classes'|'faixas'>(format.value === 'mista' ? 'faixas' : format.value)
watch(referenceFormats, choices => {
  if (choices.length && !choices.includes(referenceFormat.value)) referenceFormat.value = choices[0]!
}, { immediate:true })
const referenceRows = computed(() => (variable.value?.referencias ?? []).filter(r => r.referencia === reference.value &&
  (referenceFormat.value === 'comentario' ? !!r.nota : !r.nota && (referenceFormat.value === 'classes') === !!r.classe)))
function number(value:string) {
  if (!value.trim()) return null
  if (!/^[+-]?\d+(?:[.,]\d+)?$/.test(value.trim())) throw Error('Informe limites numéricos, por exemplo 1,5.')
  const result = Number(value.replace(',', '.'))
  if (!Number.isFinite(result)) throw Error('Limite inválido.')
  return result
}
const proposal = computed(() => {
  try {
    if (source.value === 'padrao') return {value:null, text:props.imported?'Restaurar a normalidade original do arquivo':'Usar o padrão atual da medida', error:''}
    let ranges:NormalityRange[] = []
    const selectedFormat = source.value === 'referencia' ? referenceFormat.value : format.value
    if (source.value === 'personalizada' && blocked.value) throw Error(blocked.value)
    if (source.value === 'referencia') {
      if (!referenceRows.value.length) throw Error('Selecione uma referência com faixas compatíveis.')
      if (referenceRows.value.some(r => (r.idadeMin ?? 0)>0 || (r.idadeMax ?? 0)>0)) throw Error('Este formato não representa os limites de idade dessa referência.')
      ranges = selectedFormat==='comentario'?[]:referenceRows.value.map(r => ({ ...r, sexo:r.sexo?.trim().toUpperCase() || 'A' }))
    } else if (format.value !== 'comentario') {
      ranges = rows.value.map(r => ({sexo:r.sexo,min:number(r.min),max:number(r.max),classe:format.value==='faixas'?null:r.classe.trim() || null}))
    }
    if (ranges.length > 64) throw Error('O editor aceita até 64 faixas.')
    if (source.value==='personalizada' && format.value==='comentario' && !comment.value.trim()) throw Error('Escreva o comentário.')
    ranges.forEach((r,i) => {
      if (!['A', 'M', 'F'].includes(r.sexo)) throw Error('Selecione a população da faixa ' + (i + 1) + '.')
      if ((r.min===null && r.max===null) || (r.min!==null && r.max!==null && r.min>r.max)) throw Error('Confira os limites da faixa '+(i+1)+'.')
      if (selectedFormat==='classes' && !r.classe) throw Error('Dê um nome a cada classe.')
      for (const other of ranges.slice(0,i)) {
        if (r.sexo!==other.sexo && r.sexo!=='A' && other.sexo!=='A') continue
        if (!!r.classe !== !!other.classe) continue
        if (!r.classe || ((r.min??-Infinity)<=(other.max??Infinity) && (other.min??-Infinity)<=(r.max??Infinity))) throw Error('Confira a sobreposição de faixas para a mesma população.')
      }
    })
    const note = source.value==='personalizada'?comment.value.trim() || null:selectedFormat==='comentario'?referenceRows.value.map(r=>[r.sexo,r.nota].filter(Boolean).join(' · ')).join('; '):null
    const text = [...ranges.map(r => [r.sexo==='A'?'Geral':r.sexo, r.classe, (formatNormalityLimit(r.min)||'…')+' a '+(formatNormalityLimit(r.max)||'…'),props.unit].filter(Boolean).join(' · ')), note].filter(Boolean).join('; ')
    const value:StudioNormality={origem:source.value,formato:selectedFormat,referencia:source.value==='referencia'?reference.value:null,faixas:source.value==='personalizada'?ranges:null,comentario:source.value==='personalizada'?note:null}
    return {value,text,error:''}
  } catch(e) {return {value:null,text:'',error:(e as Error).message}}
})
function copyReference() {
  format.value = referenceFormat.value
  rows.value = referenceRows.value.filter(r => !r.nota).map(editable)
  blocked.value = ''
  edited.value = true
  comment.value=format.value==='comentario'?referenceRows.value.map(r=>[r.sexo,r.nota].filter(Boolean).join(' · ')).join('; '):''
  source.value='personalizada'
}
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>
<template>
  <Teleport to="body"><dialog ref="dialog" aria-labelledby="normality-title" class="m-auto max-h-[90dvh] w-[min(42rem,95vw)] overflow-auto rounded-xl border border-ds-divider bg-ds-surface-elevated p-5 text-ds-text backdrop:bg-black/50" @cancel.prevent="!busy && emit('close')">
    <h2 id="normality-title" class="text-xl font-semibold">Editar normalidade de {{ name }}</h2>
    <p>{{ section }} · {{ unit || 'Unidade não informada' }}</p>
    <p v-if="suggestion" class="mt-3">Instrução recebida: {{ suggestion }}</p>
    <form class="mt-4 space-y-4" @submit.prevent="!stale && !busy && !proposal.error && (source !== 'personalizada' || edited) && emit('apply',proposal.value, bind ?? undefined)">
      <fieldset :disabled="busy || stale" class="space-y-3">
        <label v-if="!props.variable && catalog?.length">Associar a medida do catálogo<select v-model="bind" class="field"><option :value="null">Sem associação</option><option v-for="v in catalog" :value="v.codVariavel" :key="v.codVariavel">{{ v.nome }} · {{ v.unidade }}</option></select></label>
        <label>Modo de edição<select v-model="source" class="field"><option value="padrao">{{ imported?'Restaurar original do arquivo':'Restaurar padrão' }}</option><option value="referencia" :disabled="!references.length">Escolher referência do banco</option><option value="personalizada">Editar valores neste modelo</option></select></label>
        <label v-if="source==='referencia'">Referência<select v-model="reference" class="field"><option :value="null">Selecione</option><option v-for="r in references" :key="r.referencia" :value="r.referencia">{{ r.titulo }} {{ r.ano }}</option></select></label>
        <label v-if="source==='referencia'">Formato da referência<select v-model="referenceFormat" class="field">
          <option v-for="choice in referenceFormats" :key="choice" :value="choice">{{ choice === 'classes' ? 'Por classificação' : choice === 'comentario' ? 'Comentário' : 'Faixas' }}</option>
        </select></label>
        <div v-if="source==='personalizada'" class="space-y-3" @input="edited=true" @change="edited=true">
        <label>Formato<select v-model="format" class="field" :disabled="!!blocked"><option value="faixas">Faixa simples</option><option value="classes">Por classificação</option><option value="mista">Faixas e classificações</option><option value="comentario">Somente comentário</option></select></label>
        <template v-if="!blocked && format!=='comentario'">
          <div v-for="(r,i) in rows" :key="i" class="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded border border-ds-divider p-2">
            <label>População<select v-model="r.sexo" class="field"><option disabled value="">Selecione</option><option value="A">Geral</option><option value="M">Masculino</option><option value="F">Feminino</option></select></label>
            <label v-if="format==='classes' || format==='mista'">Classe<input v-model="r.classe" maxlength="120" class="field"></label>
            <label>Mínimo<input v-model="r.min" inputmode="decimal" class="field"></label><label>Máximo<input v-model="r.max" inputmode="decimal" class="field"></label>
            <StudioDsButton variant="secondary" :disabled="rows.length===1" @click="rows.splice(i,1); edited=true">Remover faixa</StudioDsButton>
          </div><StudioDsButton variant="secondary" :disabled="rows.length>=64" @click="rows.push(blank()); edited=true">Adicionar faixa</StudioDsButton>
        </template>
        <label v-if="!blocked" class="block">Comentário<textarea v-model="comment" maxlength="2048" class="field"/></label>
        </div>
        <StudioDsButton v-if="source==='referencia'" variant="secondary" :disabled="!!proposal.error" @click="copyReference">Editar uma cópia desta referência</StudioDsButton>
      </fieldset>
      <div class="rounded bg-ds-surface p-3 text-sm"><p><strong>Atual</strong> · {{ summary }}</p><p aria-live="polite"><strong>Proposta</strong> · {{ proposal.text || proposal.error }}</p></div>
      <p v-if="stale || error" role="alert">{{ stale?'O modelo mudou. Feche e abra a revisão novamente.':error }}</p>
      <div class="flex flex-wrap justify-end gap-2"><StudioDsButton variant="secondary" :disabled="busy" @click="emit('close')">Cancelar</StudioDsButton><StudioDsButton type="submit" :disabled="busy || stale || !!proposal.error || (source==='personalizada' && !edited)">Aplicar normalidade</StudioDsButton></div>
    </form>
  </dialog></Teleport>
</template>
<style scoped>
.field { display:block; width:100%; padding:.5rem; border:1px solid var(--color-ds-divider); border-radius:.375rem; background:var(--color-ds-surface); color:inherit }
:where(.field, button):focus-visible { outline: 2px solid var(--color-ds-primary-accent); outline-offset: 2px }
</style>
