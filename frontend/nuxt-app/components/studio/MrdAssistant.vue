<script setup lang="ts">
import { computed, inject, nextTick, ref, shallowRef, watch, onBeforeUnmount } from 'vue'
import { printExamples } from '../../utils/mrdHelp'
import { namedMeasureEdit, relativeMeasure } from '../../utils/mrdRelative'
import type { LinkedMove } from '../../utils/studioConversation'
import StudioChat from './StudioChat.vue'
import Btn from './DsButton.vue'
import { useSpeechRecognition } from '../../composables/useSpeechRecognition'
import type { MrdSource, MrdDocument } from '../../utils/mrdTypes'
import { fold, marker, proposePrint, unknownMrd } from '../../utils/mrdActions'
import { printContext, reviewPrint, type Proposal } from '../../utils/mrdProposal'

const props=defineProps<{visible?:boolean;source:MrdSource;doc:MrdDocument;pageIndex:number;index:number;row:number;col:number}>()
const emit=defineEmits<{apply:[doc:MrdDocument,linked?:LinkedMove];measures:[]}>()
const linkMove=inject<((text:string,revision:number)=>LinkedMove)|null>('studioLinkedMove',null)
let linked:LinkedMove|undefined
const request=inject<(input:unknown)=>Promise<Proposal>>('mrdProposal')
const { isSupported,isListening,transcript,start,stop,reset,error:speechError }=useSpeechRecognition()
const localOrigin='Regras locais'
let replyOrigin=localOrigin
let lastSubmitted:string|undefined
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
  linked=undefined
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

const helpOpen=ref(false)
const helpQuery=ref('')
const helpSearch=ref<HTMLInputElement>()
const helpTrigger=ref<HTMLElement>()
const examples=computed(()=>printExamples(props.doc,props.source,selection.value)
  .sort((a,b)=>Number(!!b.relevant)-Number(!!a.relevant)))
const helpGroups=computed(()=>{
  const query=fold(helpQuery.value.trim())
  const groups=new Map<string,ReturnType<typeof printExamples>>()
  for(const example of examples.value) {
    if(!fold([example.category,example.title,example.prompt,example.mode].join(' ')).includes(query)) continue
    if(!groups.has(example.category)) groups.set(example.category,[])
    groups.get(example.category)!.push(example)
  }
  return [...groups]
})
const dictationExample=computed(() => examples.value.find(example=>example.spoken)?.spoken ?? (selected.value?.kind==='text'
  ? 'Centralize o texto selecionado e coloque em negrito.'
  : selected.value?.cells
    ? 'Use a variável do nome do paciente na célula selecionada.'
    : 'Revise os vínculos do impresso.'))
function toggleHelp() {
  helpOpen.value=!helpOpen.value
  if(helpOpen.value) helpQuery.value=''
  nextTick(()=>helpOpen.value ? helpSearch.value?.focus() : helpTrigger.value?.querySelector('button')?.focus())
}
function useExample(prompt:string) {
  accepting=false
  instruction.value=prompt
  helpOpen.value=false
  nextTick(()=>promptInput.value?.focus())
}
async function generate(audit=false,binding='',submitted?:string) {
  if(pending.value||isListening.value) return
  accepting=false
  clear()
  replyOrigin=localOrigin
  const id=revision
  const text=audit?'Revise os vínculos do impresso. Sugira apenas equivalências comprovadas pelo catálogo. Para ambiguidades, apresente alternativas.':(submitted ?? instruction.value).trim()
  if(!text) return
  lastSubmitted=submitted
  pending.value=true
  try {
    const {doc,source,pageIndex}=props
    const combined=/\s+no modelo e na impress[aã]o[.!]?$/i.test(text)
    const operation=combined?text.replace(/\s+no modelo e na impress[aã]o[.!]?$/i,''):text
    if(combined){
      if(!linkMove || typeof source.revision!=='number') throw Error('Abra a impressão pelo trabalho salvo para mover nos dois documentos.')
      linked=linkMove(operation,source.revision)
    }
    const named=!audit && namedMeasureEdit(operation,doc,source,selection.value)
    if(combined && !named) throw Error('Use “Mova X abaixo de Y no modelo e na impressão”.')
    if(named) {
      review.value=reviewPrint(doc,source,named)
      if(linked) review.value.changes.unshift(linked.summary)
      feedback.value=named.summary
      return
    }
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
      if(id!==revision) return
      replyOrigin=result.model==='composer-2.5'?'Composer 2.5':result.model?'IA · '+result.model:'IA do Studio'
    } catch (err) {
      if(id!==revision) return
      replyOrigin='IA indisponível ou proposta rejeitada'
      const fallback=proposePrint(text,doc,source,doc.pages[pageIndex]!)
      if(fallback.action==='table') {replyOrigin='Alternativa local após falha da IA';emit('measures');return}
      if(fallback.action==='audit') {replyOrigin='Alternativa local após falha da IA';feedback.value=fallback.label;return}
      if(fallback.action!=='insert' || !/^\s*(inclua|insira|adicione|coloque)\s+(VR_\w+|o nome do paciente|a assinatura)( no (cabeçalho|rodapé))?\s*[.!]?$/i.test(text)) throw err
      replyOrigin='Alternativa local após falha da IA'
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
let offerColumn=false
async function forwardChat(text:string){
  replyOrigin=localOrigin
  const add=/^adicionar coluna de normalidade[.!?]?$/i.test(text) ||
    offerColumn && /^sim[.!?]?$/i.test(text)
  if(offerColumn && /^(não|nao|cancelar)[.!?]?$/i.test(text)){
    offerColumn=false
    return 'Tudo bem. A tabela foi preservada.'
  }
  offerColumn=false
  if(add || /normalidades?|valores? de refer[eê]ncia/i.test(text)){
    const table=selected.value
    const cells=table?.cells
    if(cells?.some(row=>row.some(cell=>/^(normalidades?|(?:valores? de )?refer[eê]ncia)$/i.test(cell.trim()) ||
      /^\(?\s*\d+(?:[,.]\d+)?\s*(?:[-–]|a)\s*\d+(?:[,.]\d+)?\s*[\p{L}%²³/ ]*\)?$/iu.test(cell.trim())))){
      return 'A tabela selecionada já exibe valores de referência. Para mudar a normalidade do laudo, edite o modelo de laudo. Para mudar somente o valor impresso, selecione a célula e edite em Propriedades.'
    }
    if(props.source.target==='flex' && (!table || table.raw))
      return 'A estrutura da tabela Flex importada é protegida. Use uma tabela editável para adicionar a coluna.'
    if(!add){
      offerColumn=true
      return (cells?'A tabela selecionada ainda não tem uma coluna de normalidades.':'Ainda preciso saber qual tabela você quer usar.')+
        ' Gostaria de adicionar uma coluna para exibir normalidades? Selecione a tabela e diga “Adicionar coluna de normalidade”.'
    }
    if(!cells?.[0]?.length){offerColumn=true;return 'Selecione a tabela do impresso antes de adicionar a coluna.'}
    clear()
    const {page,index}=selection.value
    const col=cells[0].length
    try{
      review.value=reviewPrint(props.doc,props.source,{summary:'Adicionar coluna de normalidades',operations:[
        {action:'after',axis:'col',page,index,col:col-1},
        {action:'set',page,index,row:0,col,value:'Normalidade'}
      ]})
      return 'Confira a proposta para adicionar a coluna “Normalidade”. As células de valores ficarão vazias.'
    }catch(error){
      return error instanceof Error?error.message:'Não foi possível inserir a coluna.'
    }
  }
  if(/(?:alterar|mudar|renomear|trocar).*(?:nome|r[oó]tulo)/i.test(text) && !/\bpara\b/i.test(text))
    return 'Posso alterar o rótulo exibido no impresso. Selecione a célula e informe o novo texto, por exemplo “Altere o texto desta célula para Novo nome”.'
  await generate(false,'',text)
  const answer=[feedback.value,...(review.value?.changes || []),review.value?'Confira as alterações e confirme a proposta.':''].filter(Boolean).join('\n') || 'Confira as opções no editor.'
  return {text:answer,origin:replyOrigin}
}
function apply() {
  if(!review.value) return
  emit('apply',review.value.next,linked)
  clear()
}
</script>
<template>
  <section class="assistant" aria-label="Assistente de impressão">
    <div class="composer">
    <h2><i class="bi bi-stars" aria-hidden="true"/> Assistente de Impressão</h2>
    <p>Edite, otimize e gere conteúdo para o modelo.</p>
    <StudioChat :local-origin="localOrigin" keep-open v-show="visible" :visible="visible" title="Impressão" :revision="0" :fields="[]" :disabled="pending || isListening" :review-ready="!!review" :confirm-review="apply" :decline-review="clear" :forward="forwardChat"/>
    <div class="help-trigger" ref="helpTrigger">
      <Btn variant="secondary" icon="bi-question-circle" :aria-expanded="helpOpen" aria-controls="mrd-command-help" @click="toggleHelp">O que posso fazer?</Btn>
    </div>
    <div v-if="helpOpen" id="mrd-command-help" class="command-help" role="region" aria-label="Guia de comandos"
      @keydown.esc.stop.prevent="toggleHelp">
      <label>Buscar comandos
        <input ref="helpSearch" v-model="helpQuery" type="search" placeholder="Ex. tabelas, medidas ou local">
      </label>
      <p>Escolha um exemplo para preencher a instrução. Depois, gere e revise a proposta.</p>
      <p><strong>Para ditar</strong>, use o microfone e diga “{{ dictationExample }}”.</p>
      <template v-for="[category, examples] in helpGroups" :key="category">
        <h3>{{ category }}</h3>
        <button v-for="example in examples" :key="example.prompt" type="button" class="example"
          :disabled="pending || isListening || !!review" @click="useExample(example.prompt)">
          <strong>{{ example.title }}</strong>
          <span>{{ example.prompt }}</span>
          <small>{{ example.mode }}</small>
        </button>
      </template>
      <p v-if="!helpGroups.length" role="status">Nenhum comando encontrado.</p>
    </div>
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
    <select v-if="bindings.length" class="w-full rounded border border-ds-divider bg-ds-surface p-2" aria-label="Vincular medida" @change="generate(false,($event.target as HTMLSelectElement).value,lastSubmitted)">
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
.command-help{display:grid;gap:7px;margin:8px 0;padding:10px;border:1px solid var(--color-ds-border);border-radius:10px;background:var(--color-ds-surface-elevated)}
.help-trigger{margin:8px 0}
.command-help label{display:grid;gap:4px;font-size:13px}
.command-help input{min-height:44px;border:1px solid var(--color-ds-border);border-radius:7px;padding:6px 9px;background:var(--color-ds-surface);color:inherit}
.command-help h3{font-size:13px;font-weight:700;margin-top:4px}
.example{display:grid;min-height:44px;gap:3px;padding:8px;text-align:left;overflow-wrap:anywhere;border:1px solid var(--color-ds-border);border-radius:7px;font-size:13px;color:inherit}
.example:not(:disabled):hover{background:var(--color-ds-primary-light)}
.example:disabled{opacity:.6}
.example small{color:var(--color-ds-primary-accent)}
</style>
