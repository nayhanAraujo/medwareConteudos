<script setup lang="ts">
import { computed, inject, ref, shallowRef, watch, onBeforeUnmount } from 'vue'
import { relativeMeasure } from '../../utils/mrdRelative'
import Btn from './DsButton.vue'
import { useSpeechRecognition } from '../../composables/useSpeechRecognition'
import type { MrdSource, MrdDocument } from '../../utils/mrdTypes'
import { marker, proposePrint, unknownMrd } from '../../utils/mrdActions'
import { printContext, reviewPrint, type Proposal } from '../../utils/mrdProposal'

const props=defineProps<{visible?:boolean;source:MrdSource;doc:MrdDocument;pageIndex:number;index:number;row:number;col:number}>()
const emit=defineEmits<{apply:[doc:MrdDocument];measures:[]}>()
const request=inject<(input:unknown)=>Promise<Proposal>>('mrdProposal')
const { isSupported,isListening,transcript,start,stop,reset,error:speechError }=useSpeechRecognition()
const instruction=ref('')
const pending=ref(false)
const feedback=ref('')
const bindings=ref<MrdSource['fields']>([])
const choices=ref<string[]>([])
const review=shallowRef<ReturnType<typeof reviewPrint>>()
const missing=computed(()=>unknownMrd(props.doc,props.source))
const selection=computed(()=>({page:props.doc.pages[props.pageIndex]?.number,index:props.index,row:props.row,col:props.col}))
let revision=0
let beforeVoice=''
let accepting=false

function clear() {
  revision++
  pending.value=false
  feedback.value=''
  bindings.value=[]; choices.value=[]
  review.value=undefined
}
watch([instruction,selection,()=>props.source.fields,()=>props.doc],clear,{deep:true,flush:'sync'})
watch(transcript,text=>{
  if (accepting) instruction.value=[beforeVoice,text].filter(Boolean).join(' ')
})
function record() {
  if(isListening.value) { stop();return }
  clear()
  accepting=false
  reset()
  beforeVoice=instruction.value.trim()
  accepting=true
  start()
}
function cancelRecording() {
  accepting=false
  reset()
  instruction.value=beforeVoice
}
watch(()=>props.visible, visible=>{ if (!visible && isListening.value) stop() })
onBeforeUnmount(()=>{ accepting=false; revision++; stop() })
const promptInput = ref<HTMLTextAreaElement>()
const selected = computed(()=>props.doc.pages[props.pageIndex]?.elements[props.index])
const contextLabel = computed(()=>{
  if (selected.value?.cells) return 'na célula da linha '+(props.row+1)+', coluna '+(props.col+1)+' da tabela selecionada'
  if (selected.value) return 'no elemento selecionado'
  return 'na página atual'
})
const actions = [
  {icon:'bi-file-earmark-plus',label:'Inserir variável',detail:'Adiciona uma variável no local desejado'},
  {icon:'bi-pencil-square',label:'Ajustar texto',detail:'Reescreve ou padroniza um texto'},
  {icon:'bi-file-earmark-text',label:'Gerar seção',detail:'Cria uma seção, como Conclusão ou Observações'},
  {icon:'bi-search',label:'Analisar modelo',detail:'Verifica vínculos e variáveis do impresso'}
]
function quickAction(index:number) {
  if (index===3) return generate(true)
  accepting=false
  const prompts=['Insira a variável [nome]', 'Ajuste o texto [instrução]', 'Crie a seção [nome]']
  instruction.value=prompts[index]+' '+contextLabel.value+'.'
  const start=instruction.value.indexOf('[')
  promptInput.value?.focus()
  requestAnimationFrame(()=>promptInput.value?.setSelectionRange(start,instruction.value.indexOf(']')+1))
}
const tip=computed(()=>{
  if (selected.value?.cells) return 'Vincule uma variável à célula selecionada ou solicite ajustes nas linhas e colunas da tabela.'
  if (selected.value?.kind==='text') return 'Descreva como deseja revisar ou substituir o texto selecionado.'
  return 'Selecione um texto, tabela ou elemento do modelo e use o assistente para editá-lo.'
})

async function generate(audit=false,binding='') {
  if(pending.value||isListening.value) return
  accepting=false
  clear()
  const id=revision
  const text=audit?'Revise os vínculos do impresso. Sugira apenas equivalências comprovadas pelo catálogo. Para ambiguidades, apresente alternativas.':instruction.value.trim()
  if(!text) return
  pending.value=true
  try {
    const {doc,source,pageIndex}=props
    const local=!audit && relativeMeasure(text,doc,source,selection.value,binding)
    if(local) {
      feedback.value=local.summary
      if(local.proposal) review.value=reviewPrint(doc,source,local.proposal)
      else bindings.value=local.options || []
      return
    }
    const context=printContext(doc,source,selection.value,text)
    let result:Proposal
    try {
      if(!request) throw Error('IA indisponível.')
      result=await request({instruction:text,context})
    } catch (err) {
      if(id!==revision) return
      const fallback=proposePrint(text,doc,source,doc.pages[pageIndex]!)
      if(fallback.action==='table') {emit('measures');return}
      if(fallback.action==='audit') {feedback.value=fallback.label;return}
      if(fallback.action!=='insert' || !/^\s*(inclua|insira|adicione|coloque)\s+(VR_\w+|o nome do paciente|a assinatura)( no (cabeçalho|rodapé))?\s*[.!]?$/i.test(text)) throw err
      result={summary:'Proposta local · '+fallback.label,operations:[{action:'insert',page:doc.pages[fallback.page]!.number,value:marker(fallback.field.name)}]}
    }
    if(id!==revision) return
    feedback.value=result.summary
    choices.value=result.alternatives || []
    if(!choices.value.length && result.operations?.length) review.value=reviewPrint(doc,source,result)
    else if(!feedback.value) feedback.value='Detalhe a alteração desejada.'
  } catch(err) {
    if(id===revision) feedback.value=err instanceof Error?err.message:'Falha ao gerar proposta.'
  } finally {
    if(id===revision) pending.value=false
  }
}
function apply() {
  if(!review.value) return
  emit('apply',review.value.next)
  clear()
}
</script>
<template>
  <section class="assistant" aria-label="Assistente de impressão">
    <div class="composer">
    <h2><i class="bi bi-stars" aria-hidden="true"/> Assistente de Impressão</h2>
    <p>Edite, otimize e gere conteúdo para o modelo.</p>
    <div class="prompt">
      <textarea ref="promptInput" v-model="instruction" aria-label="Instrução para a IA" rows="3" maxlength="4000"
        placeholder="Ex. Adicione o volume do AE abaixo do átrio esquerdo" :readonly="isListening"
        @input="accepting=false" @keydown.ctrl.enter.prevent="generate()"/>
      <button type="button" :disabled="!isSupported||pending" :aria-pressed="isListening"
        :aria-label="isListening?'Parar ditado':'Ditar instrução'" @click="record">
        <i class="bi" :class="isListening?'bi-stop-fill':'bi-mic-fill'" aria-hidden="true"/>
      </button>
    </div>
    <div role="status">
      <span v-if="isListening">Ouvindo… <button type="button" @click="cancelRecording">Cancelar ditado</button></span>
      <span v-else-if="speechError">Confira a permissão do microfone ou digite a instrução.</span>
      <span v-else-if="!isSupported">Ditado indisponível neste navegador.</span>
      <p v-if="pending">Analisando o impresso…</p>
      <p v-else-if="feedback">{{ feedback }}</p>
    </div>
    <select v-if="bindings.length" class="w-full rounded border border-ds-divider bg-ds-surface p-2" aria-label="Vincular medida" @change="generate(false,($event.target as HTMLSelectElement).value)">
      <option disabled selected value="">Selecione a variável</option>
      <option v-for="field in bindings" :key="field.name" :value="field.name">{{ field.label }} · {{ field.name }} {{ field.unit }}</option>
    </select>
    <button v-for="choice in choices" :key="choice" class="choice" type="button" @click="instruction=choice">{{ choice }}</button>
    <template v-if="review">
      <ul><li v-for="(change,i) in review.changes" :key="i">{{ change }}</li></ul>
      <div class="buttons"><Btn @click="apply">Aplicar alteração</Btn><Btn variant="secondary" @click="clear">Cancelar</Btn></div>
    </template>
    <div v-else class="buttons">
      <Btn :loading="pending" :disabled="isListening||!instruction.trim()" @click="generate()">Gerar proposta</Btn>
      <Btn v-if="pending" variant="secondary" @click="clear">Cancelar</Btn>
      <Btn v-else variant="secondary" :disabled="isListening" @click="generate(true)">Revisar vínculos{{ missing.length?' ('+missing.length+')':'' }}</Btn>
    </div>
    </div>
    <div class="quick">
      <h3>Ações rápidas</h3>
      <button v-for="(action,i) in actions" :key="action.label" type="button" :disabled="pending || isListening || !!review" @click="quickAction(i)">
        <i class="bi" :class="action.icon" aria-hidden="true"/>
        <span><strong>{{action.label}}</strong><small>{{action.detail}}</small></span>
        <i class="bi bi-chevron-right" aria-hidden="true"/>
      </button>
    </div>
    <div class="tip"><i class="bi bi-lightbulb" aria-hidden="true"/><div><strong>Dica</strong><p>{{tip}}</p></div></div>
  </section>
</template>
<style scoped>
.assistant{display:grid;gap:16px;overflow-wrap:anywhere}
.composer,.quick,.tip{padding:14px;border-radius:12px;border:1px solid var(--color-ds-border);background:var(--color-ds-surface)}
h2,h3{font:650 17px Manrope,sans-serif;margin:0 0 6px}
h2 i,.quick i:first-child{color:var(--color-ds-primary-accent);font-size:20px}
p,small{font-size:13px;color:var(--color-ds-text-secondary);margin:0}
.composer>p{margin-bottom:14px}
.quick{display:grid;gap:8px}
.quick button,.tip{display:flex;align-items:center;gap:12px;text-align:left}
.quick button{cursor:pointer;border-radius:12px;padding:9px;border:1px solid var(--color-ds-border);background:var(--color-ds-surface-elevated);color:inherit;font:inherit}
.quick button:hover{border-color:var(--color-ds-primary)}
.quick button:disabled{opacity:.6;cursor:default}
.quick i:first-child{background:var(--color-ds-primary-light);padding:8px;border-radius:10px}
.quick span{flex:1}
.quick small{display:block}
.tip{background:color-mix(in srgb,var(--color-ds-surface-elevated),#8260ff 12%);align-items:flex-start;border:0}
.tip i{font-size:20px}
.tip strong,.tip i{color:var(--color-ds-primary-accent)}
.prompt{position:relative}
textarea{display:block;width:100%;resize:vertical;min-height:94px;box-sizing:border-box;border-radius:10px;padding:10px 50px 10px 12px;border:1px solid var(--color-ds-field-border);background:var(--color-ds-surface-elevated);color:inherit;font:inherit}
.prompt button{position:absolute;right:6px;bottom:8px;width:44px;height:44px;cursor:pointer;border:0;border-radius:50%;color:white;background:var(--color-ds-primary);font-size:18px}
.prompt button[aria-pressed=true]{background:var(--color-ds-danger)}
.prompt button:disabled{opacity:.5}
.buttons{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.buttons :deep(button){flex:1;line-height:1.2;font-size:13px;padding-inline:5px}
[role=status],ul{font-size:13px;margin-top:6px}
ul{list-style:disc;padding-left:17px}
.choice,[role=status] button{display:block;color:var(--color-ds-primary-accent);text-align:left;cursor:pointer;text-decoration:underline;padding:5px}
</style>
