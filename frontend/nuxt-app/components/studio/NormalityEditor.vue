<script setup lang="ts">
import type { NormalityRange, StudioNormality, StudioVariable } from '~/types/studioDraft'
import { dictatedRange } from '~/utils/studioNormality'
const props = defineProps<{ name:string; unit?:string; section:string; summary:string; variable?:StudioVariable; catalog?:StudioVariable[]; current?:StudioNormality|null; imported?:boolean; stale:boolean; busy:boolean; error?:string; suggestion?:string }>()
const emit = defineEmits<{ apply:[value:StudioNormality|null,code?:number]; close:[] }>()
const dialog = ref<HTMLDialogElement|null>(null)
const source = ref<StudioNormality['origem']|'padrao'>(props.current?.origem ?? 'padrao')
const format = ref<StudioNormality['formato']>(props.current?.formato ?? 'faixas')
const reference = ref(props.current?.referencia ?? null)
const comment = ref(props.current?.comentario ?? '')
const blank = () => ({sexo:'A', min:'', max:'', classe:''})
const rows = ref((props.current?.faixas ?? []).map(r => ({sexo:r.sexo, min:String(r.min ?? ''), max:String(r.max ?? ''), classe:r.classe || ''})))
if (!rows.value.length) rows.value.push(blank())
const bind=ref<number|null>(null)
const variable=computed(()=>props.variable ?? props.catalog?.find(v=>v.codVariavel===bind.value))
const spoken=props.suggestion && dictatedRange(props.suggestion)
if(spoken) {source.value='personalizada'; format.value='faixas'; rows.value=[{...blank(),sexo:'',...spoken}]}
const references = computed(() => [...new Map((variable.value?.referencias ?? []).map(r => [r.referencia, r] as const)).values()])
const referenceRows = computed(() => (variable.value?.referencias ?? []).filter(r => r.referencia === reference.value && (format.value==='comentario'?!!r.nota:!r.nota && (format.value === 'classes') === !!r.classe)))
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
    if (source.value === 'referencia') {
      if (!referenceRows.value.length) throw Error('Selecione uma referência com faixas compatíveis.')
      if (referenceRows.value.some(r => (r.idadeMin ?? 0)>0 || (r.idadeMax ?? 0)>0)) throw Error('Este formato não representa os limites de idade dessa referência.')
      ranges = format.value==='comentario'?[]:referenceRows.value
    } else if (format.value !== 'comentario') {
      ranges = rows.value.map(r => ({sexo:r.sexo,min:number(r.min),max:number(r.max),classe:format.value==='classes'?r.classe.trim():null}))
    }
    if (source.value==='personalizada' && format.value==='comentario' && !comment.value.trim()) throw Error('Escreva o comentário.')
    ranges.forEach((r,i) => {
      if (!r.sexo) throw Error("Selecione a população da faixa ditada.")
      if ((r.min===null && r.max===null) || (r.min!==null && r.max!==null && r.min>r.max)) throw Error('Confira os limites da faixa '+(i+1)+'.')
      if (format.value==='classes' && !r.classe) throw Error('Dê um nome a cada classe.')
      for (const other of ranges.slice(0,i)) {
        if (r.sexo!==other.sexo && r.sexo!=='A' && other.sexo!=='A') continue
        if (format.value==='faixas' || ((r.min??-Infinity)<=(other.max??Infinity) && (other.min??-Infinity)<=(r.max??Infinity))) throw Error('Confira a sobreposição de faixas para a mesma população.')
      }
    })
    const note = source.value==='personalizada'?comment.value.trim() || null:format.value==='comentario'?referenceRows.value.map(r=>[r.sexo,r.nota].filter(Boolean).join(' · ')).join('; '):null
    const text = [...ranges.map(r => [r.sexo==='A'?'Geral':r.sexo, r.classe, (r.min??'…')+' a '+(r.max??'…'),props.unit].filter(Boolean).join(' · ')), note].filter(Boolean).join('; ')
    const value:StudioNormality={origem:source.value,formato:format.value,referencia:source.value==='referencia'?reference.value:null,faixas:source.value==='personalizada'?ranges:null,comentario:source.value==='personalizada'?note:null}
    return {value,text,error:''}
  } catch(e) {return {value:null,text:'',error:(e as Error).message}}
})
function copyReference() {
  rows.value = referenceRows.value.map(r => ({sexo:r.sexo || 'A',min:String(r.min??''),max:String(r.max??''),classe:r.classe||''}))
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
    <form class="mt-4 space-y-4" @submit.prevent="!stale && !busy && !proposal.error && emit('apply',proposal.value, bind ?? undefined)">
      <fieldset :disabled="busy || stale" class="space-y-3">
        <label v-if="!props.variable && catalog?.length">Associar a medida do catálogo<select v-model="bind" class="field"><option :value="null">Sem associação</option><option v-for="v in catalog" :value="v.codVariavel" :key="v.codVariavel">{{ v.nome }} · {{ v.unidade }}</option></select></label>
        <label>Origem<select v-model="source" class="field"><option value="padrao">{{ imported?'Original do arquivo':'Padrão da medida' }}</option><option value="referencia" :disabled="!references.length">Referência do banco</option><option value="personalizada">Personalizar neste modelo</option></select></label>
        <label v-if="source==='referencia'">Referência<select v-model="reference" class="field"><option :value="null">Selecione</option><option v-for="r in references" :key="r.referencia" :value="r.referencia">{{ r.titulo }} {{ r.ano }}</option></select></label>
        <label v-if="source!=='padrao'">Formato<select v-model="format" class="field"><option value="faixas">Faixa simples</option><option value="classes">Por classificação</option><option value="comentario">Somente comentário</option></select></label>
        <button v-if="source==='referencia'" type="button" :disabled="!!proposal.error" @click="copyReference">Usar como base para personalizar</button>
        <template v-if="source==='personalizada' && format!=='comentario'">
          <div v-for="(r,i) in rows" :key="i" class="grid grid-cols-2 gap-2 rounded border border-ds-divider p-2">
            <label>População<select v-model="r.sexo" class="field"><option disabled value="">Selecione</option><option value="A">Geral</option><option value="M">Masculino</option><option value="F">Feminino</option></select></label>
            <label v-if="format==='classes'">Classe<input v-model="r.classe" maxlength="120" class="field"></label>
            <label>Mínimo<input v-model="r.min" inputmode="decimal" class="field"></label><label>Máximo<input v-model="r.max" inputmode="decimal" class="field"></label>
            <button type="button" :disabled="rows.length===1" @click="rows.splice(i,1)">Remover faixa</button>
          </div><button type="button" :disabled="rows.length>=64" @click="rows.push(blank())">Adicionar faixa</button>
        </template>
        <label v-if="source==='personalizada'">Comentário<textarea v-model="comment" maxlength="2048" class="field"/></label>
      </fieldset>
      <div class="rounded bg-ds-surface p-3 text-sm"><p><strong>Atual</strong> · {{ summary }}</p><p><strong>Proposta</strong> · {{ proposal.text || proposal.error }}</p></div>
      <p v-if="stale || error" role="alert">{{ stale?'O modelo mudou. Feche e abra a revisão novamente.':error }}</p>
      <div class="flex justify-end gap-2"><button type="button" :disabled="busy" @click="emit('close')">Cancelar</button><button :disabled="busy || stale || !!proposal.error" class="rounded bg-ds-primary-accent px-4 py-2 text-white disabled:opacity-50">Aplicar normalidade</button></div>
    </form>
  </dialog></Teleport>
</template>
<style scoped>
.field { display:block; width:100%; padding:.5rem; border:1px solid var(--color-ds-divider); border-radius:.375rem; background:var(--color-ds-surface); color:inherit }
</style>
