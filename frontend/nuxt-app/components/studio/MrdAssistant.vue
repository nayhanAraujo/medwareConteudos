<script setup lang="ts">
import { computed, inject, ref, shallowRef, watch, onBeforeUnmount } from 'vue'
import Btn from './DsButton.vue'
import { useSpeechRecognition } from '../../composables/useSpeechRecognition'
import type { MrdSource, MrdDocument } from '../../utils/mrdTypes'
import { marker, proposePrint, unknownMrd } from '../../utils/mrdActions'
import { printContext, reviewPrint, type Proposal } from '../../utils/mrdProposal'

const props=defineProps<{source:MrdSource;doc:MrdDocument;pageIndex:number;index:number;row:number;col:number}>()
const emit=defineEmits<{apply:[doc:MrdDocument];measures:[]}>()
const request=inject<(input:unknown)=>Promise<Proposal>>('mrdProposal')
const { isSupported,isListening,transcript,start,stop,reset,error:speechError }=useSpeechRecognition()
const instruction=ref('')
const pending=ref(false)
const feedback=ref('')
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
  choices.value=[]
  review.value=undefined
}
watch([instruction,selection,()=>props.doc],clear,{deep:true,flush:'sync'})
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
onBeforeUnmount(()=>{ accepting=false; revision++ })

async function generate(audit=false) {
  if(pending.value||isListening.value) return
  accepting=false
  clear()
  const id=revision
  const text=audit?'Revise os vínculos do impresso. Sugira apenas equivalências comprovadas pelo catálogo. Para ambiguidades, apresente alternativas.':instruction.value.trim()
  if(!text) return
  pending.value=true
  try {
    const {doc,source,pageIndex}=props
    const context=printContext(doc,source,selection.value)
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
    <h2><i class="bi bi-stars" aria-hidden="true"/> Assistente de impressão</h2>
    <div class="prompt">
      <textarea v-model="instruction" aria-label="Instrução para a IA" rows="3" maxlength="4000"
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
  </section>
</template>
<style scoped>
.assistant{flex:none;max-height:58%;overflow:auto;padding:14px;background:var(--color-ds-primary-light);border-bottom:1px solid var(--color-ds-border);overflow-wrap:anywhere}
h2{display:flex;gap:8px;align-items:center;font:650 17px Manrope,sans-serif;margin:0 0 12px}
h2 i{color:var(--color-ds-primary-accent)}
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
