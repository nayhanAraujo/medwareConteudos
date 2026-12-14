<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Btn from './DsButton.vue'
import { useSpeechRecognition } from '../../composables/useSpeechRecognition'
import { customize, findFields, localMove, interval, newThread, normalized, type ChatCommand, type ChatField, type Thread, type Task } from '../../utils/studioConversation'

const props=withDefaults(defineProps<{
  title:string
  visible?:boolean
  keepOpen?:boolean
  revision:number
  fields:ChatField[]
  selected?:string|null
  loadField?:(id:string)=>Promise<ChatField>
  normalities?:boolean
  disabled?:boolean
  execute?:(command:ChatCommand)=>Promise<void>
  prepare?:(text:string,itemId?:string,previous?:string)=>Promise<{commands:ChatCommand[];answer:string}>
  forward?:(text:string)=>Promise<string|{text:string;origin:string}>
  localOrigin?:string
  reviewReady?:boolean
  confirmReview?:()=>void
  declineReview?:()=>void
  archive?:{load:()=>Promise<{version:string;threads:Thread[]}>;save:(version:string,threads:Thread[])=>Promise<{version:string}>}
  history?:{revision:number;description:string}[]
}>(),{normalities:true,visible:true})
const emit=defineEmits<{locate:[id:string];advanced:[id:string]}>()
const threads=ref<Thread[]>([newThread()])
const index=ref(0)
const thread=computed(()=>threads.value[index.value]!)
const open=ref(false)
const expanded=ref(false)
const question=ref('')
const search=ref('')
const filter=ref('')
const savingError=ref('')
const busy=ref(false)
const loading=ref(!!props.archive)
const log=ref<HTMLElement>()
const pending=computed({
  get:()=>thread.value.proposal,
  set:(value:Thread['proposal'])=>{thread.value.proposal=value}
})
const speech=useSpeechRecognition()
const continuous=ref(false)
const read=ref(false)
const wake=ref('Olá assistente')
const proactive=ref(true)
let version=''
let queue=Promise.resolve()
let disposed=false
let timer:ReturnType<typeof setTimeout>
const current=computed(()=>props.fields.find(f=>f.id===(thread.value.task?.item||props.selected||thread.value.last)))
const matches=computed(()=>props.fields.filter(f=>normalized(f.name+' '+f.section).includes(normalized(filter.value))))
const needsAttention=computed(()=>props.fields.filter(f=>!f.unit || f.summary?.startsWith('Sem normalidade')))
const blocked=computed(()=>busy.value||props.disabled||loading.value)
const sexes:Record<string,string>={F:'feminino',M:'masculino',A:'geral'}
onMounted(async()=>{
  if(!props.archive) return
  try {
    const saved=await props.archive.load()
    version=saved.version
    if(saved.threads.length) threads.value=saved.threads
    for(const chat of threads.value){
      if(chat.task?.revision!==props.revision) chat.task=undefined
      if(chat.proposal?.revision!==props.revision) chat.proposal=undefined
    }
    restorePreferences()
  } catch { savingError.value='Histórico indisponível. Conversa temporária.' }
  finally { loading.value=false }
})
function save(){
  if(!props.archive||!version || loading.value) return
  const archive=props.archive
  const copy=JSON.parse(JSON.stringify(threads.value))
  queue=queue.then(async()=>{
    version=(await archive.save(version,copy)).version
    savingError.value=''
  }).catch(e=>{savingError.value=e.message || 'Falha ao salvar conversa.'})
}
function message(text:string,user=false,origin?:string){
  if(disposed) return
  if(user && !thread.value.messages.length) thread.value.title=text.slice(0,54)
  thread.value.messages.push({text,user,date:Date.now(),origin:user?undefined:(origin ?? props.localOrigin)})
  nextTick(()=>log.value?.scrollTo({top:log.value.scrollHeight}))
  if(!user && read.value && 'speechSynthesis' in window && open.value){
    speech.stop()
    window.speechSynthesis.cancel()
    const voice=new SpeechSynthesisUtterance(text)
    voice.lang='pt-BR'
    voice.onend=()=>{if(continuous.value && !disposed) speech.start()}
    window.speechSynthesis.speak(voice)
  }
}
function restorePreferences(){
  const prefs=thread.value.preferences
  wake.value=prefs?.wake||'Olá assistente'
  read.value=prefs?.read??false
  proactive.value=prefs?.proactive??true
}
function preferences(){
  thread.value.preferences={wake:wake.value,read:read.value,proactive:proactive.value}
  save()
}
function switchThread(i:number){
  stop()
  question.value=filter.value=''
  index.value=i
  restorePreferences()
  if((thread.value.task && thread.value.task.revision!==props.revision) || (pending.value && pending.value.revision!==props.revision)){
    pending.value=undefined
    thread.value.task=undefined
    message('O documento mudou. Solicite a alteração novamente.')
  }
  save()
}
function describe(command:ChatCommand){
  const p=command.payload
  const field=props.fields.find(item=>item.id===p.itemId)
  const section=props.fields.find(item=>item.sectionId===p.sectionId)?.section
  switch(command.type){
    case 'addMeasures':return 'Incluir medidas '+String(p.ids)+' em '+(section||'seção escolhida')
    case 'moveItem':return 'Mover '+field?.name+' para '+section+' · posição '+(Number(p.position)+1)
    case 'createSection':return 'Criar '+p.name+' na coluna '+p.column
    case 'editSection':return 'Seção '+section+' → '+p.name+' · coluna '+p.column
    case 'deleteItem':return 'Remover '+field?.name+' de '+field?.section
    case 'rename':return 'Renomear para '+p.name
    default:return pending.value?.summary
  }
}
async function copyMessage(text:string){
  try { await navigator.clipboard.writeText(text) }
  catch { savingError.value='Selecione o texto para copiá-lo.' }
}
function clearTask(){
  thread.value.task=undefined
  thread.value.previous=undefined
  pending.value=undefined
  filter.value=''
}
watch(()=>props.revision,()=>{
  if(!busy.value && (thread.value.task||pending.value)){
    clearTask()
    message('O documento mudou. Confira a revisão antes de continuar.')
    save()
  }
})
function review(commands:ChatCommand[],summary:string){
  pending.value={commands,summary,revision:props.revision}
  message(summary+' Confira a proposta antes de aplicar.')
}
async function commit(){
  const plan=pending.value
  if(!plan || !props.execute) return
  if(plan.revision!==props.revision){clearTask();throw Error('Proposta desatualizada.')}
  const first=plan.commands[0]
  if(!first || !plan.commands.every(c=>['setNormality','deleteItem','editItem','chatProperty','createSection','editSection','rename','moveItem','addMeasures','restore'].includes(c.type)))
    throw Error('Confira os comandos da proposta.')
  if(first.type==='setNormality' && first.payload.normality){
    const normality=first.payload.normality as {faixas:{min:number|null;max:number|null}[]}
    if(normality.faixas.some(row=>(row.min!=null && !Number.isFinite(row.min)) || (row.max!=null && !Number.isFinite(row.max)) || (row.min==null && row.max==null) || (row.min!=null && row.max!=null && row.min>row.max)))
      throw Error('Confira os limites antes de aplicar.')
  }
  const command=plan.commands.length===1?plan.commands[0]!:{type:'batch',payload:{commands:plan.commands}}
  await props.execute(command)
  clearTask()
  message('Alteração aplicada. Use Desfazer para voltar à revisão anterior.')
}
async function choose(field:ChatField){
  const intent=thread.value.task?.intent
  if(props.loadField && (!intent || intent==='read'||intent==='normality')) field=await props.loadField(field.id)
  thread.value.last=field.id
  emit('locate',field.id)
  if(intent && intent!=='normality'){
    clearTask()
    if(intent==='read'){message(field.name+' · '+field.summary);return}
    if(intent==='formula'){message(field.name+' · '+(field.formula||'Fórmula indisponível')+'\nDependências: '+(field.dependencies?.join(', ')||'nenhuma identificada'));return}
    if(intent==='delete'){review([{type:'deleteItem',payload:{itemId:field.id}}],'Excluir '+field.name+' de '+field.section);return}
    if(intent==='restore'){review([{type:'setNormality',payload:{itemId:field.id,normality:null}}],'Restaurar a referência original de '+field.name);return}
    if(intent==='graph'){
      review([field.imported?{type:'chatProperty',payload:{itemId:field.id,property:'geraGrafico',value:'true'}}:{type:'editItem',payload:{itemId:field.id,chart:true}}],'Habilitar gráfico de '+field.name)
      return
    }
  }
  if(field.complex){
    clearTask()
    message(field.name+' · '+field.summary+'. Confira os critérios no editor detalhado.')
    open.value=false
    emit('advanced',field.id)
    return
  }
  thread.value.task={stage:'population',revision:props.revision,item:field.id,populations:[],changes:[]}
  message(field.name+' · '+(field.unit||'unidade não informada')+'\n'+(field.summary||'Sem referência')+'\nQual população deseja alterar?')
}
function answerRange(text:string,field:ChatField){
  const task=thread.value.task!
  if(task.stage==='population'){
    const options:Record<string,string[]>={ambos:['F','M'],feminino:['F'],masculino:['M'],geral:['A']}
    const choice=options[normalized(text)]
    if(!choice) throw Error('Escolha feminino, masculino, ambos ou geral.')
    task.populations=choice
    task.stage='interval'
  } else {
    const value=interval(text,task.populations[0]!)
    task.changes.push(value)
    task.populations.shift()
  }
  if(task.populations.length){
    message('Qual o intervalo '+sexes[task.populations[0]!]+' para '+field.name+' ('+(field.unit||'unidade do modelo')+')?')
    return
  }
  clearTask()
  const normality=customize(field,task.changes)
  message('Novos intervalos sugeridos por você. '+normality.faixas!.map(r=>sexes[r.sexo]+' '+r.min+' a '+r.max).join(', '))
  review([{type:'setNormality',payload:{itemId:field.id,normality}}],field.name+' · Antes: '+field.summary+' · '+(field.unit||''))
}
async function respond(text:string){
  const value=normalized(text)
  if(props.reviewReady){
    if(value==='cancelar'){props.declineReview?.();message('Proposta descartada.');return}
    if(['sim','aplicar','confirmar'].includes(value)){
      props.confirmReview?.()
      message('Solicitação enviada ao editor. Confira o resultado na tela.')
      if(!props.keepOpen) open.value=false
      return
    }
    throw Error('Aplique ou cancele a proposta em revisão.')
  }
  if(value==='cancelar'){clearTask();message('Solicitação cancelada.');return}
  if(value==='pausar' && thread.value.task && !thread.value.suspended){
    thread.value.suspended=thread.value.task
    thread.value.task=undefined
    message('Tarefa pausada. Use Retomar quando quiser continuar.')
    return
  }
  if(value==='retomar' && thread.value.suspended && !thread.value.task && !pending.value){
    const resume=thread.value.suspended
    thread.value.suspended=undefined
    if(resume.revision!==props.revision) throw Error('O modelo mudou. Inicie novamente a tarefa.')
    thread.value.task=resume
    message(resume.stage==='choose'?'Qual medida?':resume.stage==='population'?'Qual população?':'Qual intervalo para o sexo '+sexes[resume.populations[0]!]+'?')
    return
  }
  if(pending.value){
    if(['sim','confirmar','aplicar'].includes(value)) return commit()
    throw Error('Confirme ou cancele a proposta atual.')
  }
  if(/sem (unidade|normalidade)/.test(value)){
    const list=props.fields.filter(f=>value.includes('unidade')?!f.unit:f.summary?.startsWith('Sem normalidade'))
    message(list.length+' medidas encontradas. '+list.map(f=>f.name).join(', ')+(thread.value.task?'\nContinue a tarefa pendente quando quiser.':''))
    return
  }
  const task=thread.value.task
  if(task && task.revision!==props.revision){clearTask();throw Error('A revisão mudou. Reinicie a solicitação.')}
  const hits=findFields(text,props.fields)
  const field=hits.length===1?hits[0]:hits.length?undefined:current.value
  if(task?.stage==='choose'){
    if(!hits.length || hits.length>1) throw Error('Escolha a medida e a seção na lista.')
    return choose(hits[0]!)
  }
  if(task && current.value) return answerRange(text,current.value)
  if(props.execute){
    if(['desfazer','refazer'].includes(value)){
      await props.execute({type:value==='desfazer'?'undo':'redo',payload:{}})
      message('Histórico atualizado.');return
    }
    if(props.normalities===false && /normalidade/.test(value)) throw Error('Edição de normalidades desativada neste ambiente.')
    const requests:Record<string,Task['intent']>={
      'exclua uma medida':'delete','remova uma medida':'delete','quero excluir uma medida':'delete',
      'habilite o grafico':'graph','mostre a formula':'formula','qual a formula':'formula',
      'consultar formula':'formula','consultar normalidade':'read','restaurar normalidade':'restore'
    }
    if(Object.hasOwn(requests,value)){
      thread.value.task={stage:'choose',intent:requests[value],revision:props.revision,populations:[],changes:[]}
      message('Qual medida?')
      return
    }
    const move=localMove(text,props.fields,current.value)
    if(move){
      await props.execute({type:'moveItem',payload:{itemId:move.item.id,sectionId:move.target.sectionId,position:move.position}})
      thread.value.last=move.item.id
      emit('locate',move.item.id)
      message('Movimentação aplicada. '+move.description)
      return
    }
    const section=/^crie (?:a |uma )?seção (.+?) na coluna ([12])$/i.exec(text)
    if(section){
      review([{type:'createSection',payload:{name:section[1],column:Number(section[2])}}],text)
      return
    }
    if(/normalidade/.test(value)){

      if(field && (hits.length || /dessa|desta|dela|selecionada/.test(value))){
        if(/^(qual|mostre|consulte)/.test(value)){
          const detail=props.loadField?await props.loadField(field.id):field
          message(detail.name+' · '+detail.summary)
          return
        }
        if(/restaur/.test(value)){review([{type:'setNormality',payload:{itemId:field.id,normality:null}}],'Restaurar a referência original de '+field.name);return}
        return choose(field)
      }
      thread.value.task={stage:'choose',intent:/^(qual|mostre|consulte)/.test(value)?'read':/restaur/.test(value)?'restore':'normality',revision:props.revision,populations:[],changes:[]}
      message('De qual medida deseja consultar ou alterar a normalidade?');return
    }
    const precision=/(\d+) casas? decima(?:is|l)/.exec(value)
    const unit=/unidade.*? para (.{1,24})$/i.exec(text)
    const replace=/substitua (VR_\w+) por (VR_\w+) na f[oó]rmula/i.exec(text)
    if(precision || unit || replace){
      if(!field || (!hits.length && !/dela|dele|dessa|selecionad|desta/.test(value))) throw Error('Informe o nome da medida ou selecione e diga “dessa medida”.')
      if(!field.imported) throw Error('Abra o JSON do modelo como trabalho importado para personalizar esta propriedade.')
      const property=precision?'casasDecimais':unit?'medida':'referenciaFormula'
      const next=precision?.[1] ?? unit?.[1] ?? replace!.slice(1).join(' ').toUpperCase()
      const before=precision?field.precision:unit?field.unit:field.formula
      const after=replace?before?.replace(new RegExp('\\b'+replace[1]+'\\b','g'),replace[2]!):next
      review([{type:'chatProperty',payload:{itemId:field.id,property,value:next}}],field.name+' · '+property+' · '+(before || 'sem valor')+' → '+after)
      return
    }
    if(field && /formula|dependencia/.test(value)){
      message(field.name+' · '+(field.formula||'Fórmula indisponível')+'\nDependências: '+(field.dependencies?.join(', ')||'nenhuma identificada'))
      return
    }
    if(field && /^(exclua|remova|habilite o grafico|desative o grafico)/.test(value)){
      if(!hits.length && !/dela|dele|dessa|selecionad|desta| ela$/.test(value)) throw Error('Indique a medida pelo nome ou confirme a seleção.')
      const remove=/^(exclua|remova)/.test(value)
      if(field.imported && !remove){
        review([{type:'chatProperty',payload:{itemId:field.id,property:'geraGrafico',value:String(value.startsWith('habilite'))}}],text+' · '+field.name)
        return
      }
      review([{type:remove?'deleteItem':'editItem',payload:{itemId:field.id,...(remove?{}:{chart:value.startsWith('habilite')})}}],text+' · '+field.name)
      return
    }
    if(props.prepare){
      const revision=props.revision
      const {commands,answer}=await props.prepare(text,field?.id,thread.value.previous)
      if(revision!==props.revision) throw Error('O documento mudou durante a interpretação.')
      if(!commands.length){
        thread.value.previous=answer?.includes('?')?text:undefined
        message(answer || 'Qual alteração deseja fazer?')
        return
      }
      thread.value.previous=undefined
      review(commands,answer || text)
      return
    }
  }
  if(props.forward){
    const reply=await props.forward(text)
    if(typeof reply==='string') message(reply)
    else message(reply.text,false,reply.origin)
    await nextTick()
    if(!props.reviewReady && !props.keepOpen) open.value=false
  }
}
async function submit(input=question.value,choice?:ChatField){
  if(blocked.value || !input.trim()) return
  busy.value=true
  question.value=''
  message(input.trim(),true)
  try { if(choice) await choose(choice);else await respond(input.trim()) }
  catch(e){message(e instanceof Error?e.message:'Confira a solicitação.')}
  finally{busy.value=false;save()}
}
function stop(){
  continuous.value=false
  clearTimeout(timer)
  speech.stop()
  if(typeof window!=='undefined') window.speechSynthesis?.cancel()
}
watch(open,value=>{if(!value) stop()})
watch(()=>props.visible,visible=>{if(!visible) open.value=false})
function pauseHidden(){
  if(document.hidden) stop()
}
onMounted(()=>document.addEventListener('visibilitychange',pauseHidden))
onBeforeUnmount(()=>document.removeEventListener('visibilitychange',pauseHidden))
onBeforeUnmount(()=>{disposed=true;stop()})
watch(speech.transcript,text=>{
  if(!text || !open.value || busy.value) return
  clearTimeout(timer)
  if(!continuous.value){question.value=text;return}
  timer=setTimeout(()=>{
    const phrase=normalized(text).replace(/,/g,'')
    const keyword=normalized(wake.value).replace(/,/g,'')
    const active=thread.value.task || pending.value || props.reviewReady || thread.value.previous
    if(active || (keyword && phrase.startsWith(keyword+' '))){
      const request=phrase.startsWith(keyword+' ')?phrase.slice(keyword.length).trim():text
      void submit(request)
    }
    speech.stop()
  },1400)
})
watch(speech.isListening,listening=>{
  if(!listening && continuous.value && !speech.error.value){
    setTimeout(()=>{
      if(continuous.value && !disposed && !window.speechSynthesis?.speaking){speech.reset();speech.start()}
    },450)
  }
})
</script>
<template>
  <div class="studio-conversation">
    <Btn variant="secondary" icon="bi-chat-dots" :aria-expanded="open" @click="open=!open">Assistente Studio</Btn>
    <section v-if="open" @keydown.esc.stop.prevent="open=false" @keydown.stop class="conversation" :class="{expanded}" aria-label="Conversa do Studio">
      <div class="toolbar">
        <strong>{{ title }}</strong>
        <Btn variant="ghost" :disabled="blocked || reviewReady" @click="threads.unshift(newThread());switchThread(0)">Nova conversa</Btn>
        <Btn variant="ghost" :icon="expanded?'bi-arrows-angle-contract':'bi-arrows-angle-expand'" :aria-label="expanded?'Reduzir':'Expandir'" @click="expanded=!expanded"/>
        <Btn variant="ghost" icon="bi-x-lg" aria-label="Fechar conversa" @click="open=false"/>
      </div>
      <p v-if="loading" role="status">Abrindo conversas…</p>
      <p v-if="savingError" role="alert">{{ savingError }}</p>
      <div class="scroll" ref="log">
        <details :inert="loading">
          <summary>Conversas e histórico · {{ archive?'Trabalho salvo':'Sessão temporária' }}</summary>
          <input v-model="search" type="search" placeholder="Pesquisar conversas" aria-label="Pesquisar conversas">
          <div v-for="(chat,i) in threads" :key="i">
            <Btn v-if="normalized(chat.title+' '+chat.messages.map(m=>m.text).join(' ')).includes(normalized(search))" :disabled="blocked || reviewReady" variant="ghost" @click="switchThread(i)">{{ chat.title }}</Btn>
          </div>
          <input :disabled="blocked || reviewReady" v-model="thread.title" aria-label="Título da conversa" maxlength="80" @change="save">
          <Btn variant="secondary" :disabled="blocked || reviewReady" @click="threads.splice(index,1);if(!threads.length)threads.push(newThread());switchThread(0)">Excluir conversa atual</Btn>
          <button v-for="h in history" :key="h.revision" class="choice" :disabled="blocked" @click="review([{type:'restore',payload:{revision:h.revision}}],'Restaurar revisão '+h.revision)">
            Restaurar {{ h.revision }} · {{ h.description }}
          </button>
        </details>
        <details :inert="loading">
          <summary>Voz e preferências</summary>
          <label><input v-model="proactive" @change="preferences" type="checkbox"> Sugerir revisões</label>
          <label><input v-model="read" @change="preferences" type="checkbox"> Ler respostas em voz alta</label>
          <label>Ativação <input v-model="wake" @change="preferences" :disabled="continuous"></label>
          <Btn variant="secondary" :disabled="!speech.isSupported.value || !wake.trim()" @click="continuous?stop():(continuous=true,speech.reset(),speech.start())">{{ continuous?'Encerrar conversa por voz':'Conversação contínua' }}</Btn>
          <Btn variant="ghost" @click="stop">Interromper</Btn>
        </details>
        <p v-if="current">Contexto · {{ current.name }} · {{ current.section }}</p>
        <details v-if="execute">
          <summary>O que posso fazer?</summary>
          <button class="choice" @click="question='Crie a seção Observações na coluna 1'">Criar uma seção</button>
          <button class="choice" v-if="fields.length>1" @click="question='Mova '+fields[0]?.name+' abaixo de '+fields[1]?.name">Mover medidas</button>
          <button class="choice" v-if="current" @click="question='Mostre a fórmula de '+current.name">Consultar fórmula</button>
          <button class="choice" v-if="current?.imported" @click="question='Configure 2 casas decimais para '+current.name">Ajustar precisão</button>
          <button class="choice" v-if="current?.imported" @click="question='Altere a unidade de '+current.name+' para '">Alterar unidade</button>
        </details>
        <div v-if="execute && normalities!==false && !thread.messages.length" class="suggestions">
          <button class="choice" @click="submit('Quero alterar uma normalidade')">Alterar normalidade</button>
          <button v-if="proactive && needsAttention.length" class="choice" @click="submit('Quais medidas estão sem unidade?')">Conferir unidades</button>
          <button class="choice" @click="submit('Quais medidas estão sem normalidade?')">Conferir normalidades</button>
        </div>
        <p v-if="forward && !thread.messages.length">Descreva a alteração. Revise e confirme a proposta pelo chat.</p>
        <div role="log" aria-live="polite">
          <article v-for="(entry,i) in thread.messages" :key="i" :class="{mine:entry.user}">
            <small v-if="entry.origin" class="response-origin"><i class="bi bi-info-circle" aria-hidden="true"/> {{ entry.origin }}</small>
            <div>{{ entry.text }}</div>
            <div class="message-actions"><button type="button" class="copy" @click="copyMessage(entry.text)">Copiar</button>
            <button v-if="entry.user" type="button" @click="question=entry.text">Editar e reenviar</button>
            <button v-if="entry.user && !pending && !thread.task" type="button" :disabled="blocked" @click="submit(entry.text)">Repetir</button></div>
          </article>
        </div>
        <div v-if="thread.task?.stage==='choose'">
          <input v-model="filter" type="search" aria-label="Buscar medida" placeholder="Buscar medida">
          <button class="choice" v-for="field in matches" :key="field.id" @click="submit(field.name,field)">{{ field.name }} · {{ field.section }}</button>
        </div>
        <div v-if="thread.task?.stage==='population'">
          <button class="choice" v-for="option in ['Feminino','Masculino','Ambos','Geral']" :key="option" @click="submit(option)">{{ option }}</button>
        </div>
        <div v-if="pending">
          <p>{{ pending.summary }}</p>
          <template v-if="pending.commands[0]?.type==='setNormality' && pending.commands[0].payload.normality">
            <div class="range" v-for="row in (pending.commands[0].payload.normality as {faixas:{sexo:string;min:number|null;max:number|null}[]}).faixas" :key="row.sexo">
              <strong>{{ sexes[row.sexo] }}</strong>
              <label>Mínimo<input type="number" step="any" v-model.number="row.min" @change="save"></label>
              <label>Máximo<input type="number" step="any" v-model.number="row.max" @change="save"></label>
            </div>
          </template>
          <details open><summary>Ver detalhes</summary>
            <p v-for="(command,i) in pending.commands" :key="i">{{ describe(command) }}</p>
          </details>
          <Btn :disabled="blocked" @click="submit('Confirmar')">Aplicar alterações</Btn>
        </div>
        <button v-if="thread.task && !thread.suspended" class="choice" @click="submit('Pausar')">Pausar</button>
        <button v-if="thread.suspended && !thread.task && !pending" class="choice" @click="submit('Retomar')">Retomar</button>
        <div v-if="reviewReady">
          <Btn :disabled="blocked" @click="submit('Confirmar')">Aplicar proposta</Btn>
          <Btn variant="secondary" :disabled="blocked" @click="submit('Cancelar')">Cancelar proposta</Btn>
        </div>
        <Btn v-if="thread.task||pending" variant="secondary" :disabled="blocked" @click="submit('Cancelar')">Cancelar</Btn>
        <div v-else-if="execute && thread.messages.length">
          <button class="choice" @click="submit('Desfazer')">Desfazer</button>
          <button class="choice" @click="submit('Refazer')">Refazer</button>
        </div>
      </div>
      <p v-if="speech.isListening.value || busy || speech.error.value" role="status">{{ busy?'Processando…':speech.error.value||'Ouvindo…' }}</p>
      <form @submit.prevent="submit()">
        <textarea v-model="question" maxlength="1200" rows="2" aria-label="Mensagem do assistente" placeholder="Digite ou fale sua mensagem" @keydown.enter.exact.prevent="submit()"/>
        <Btn variant="secondary" icon="bi-mic" :disabled="!speech.isSupported.value || blocked" :aria-pressed="speech.isListening.value" aria-label="Ditar mensagem" @click="speech.isListening.value?stop():(speech.reset(),speech.start())"/>
        <Btn type="submit" icon="bi-send" aria-label="Enviar mensagem" :disabled="blocked || !question.trim()"/>
      </form>
    </section>
  </div>
</template>
<style scoped>
.conversation,.conversation *{box-sizing:border-box}
.conversation{position:fixed;inset:5vh 16px auto auto;width:min(460px,96vw);height:90dvh;max-width:98vw;max-height:96dvh;min-width:min(320px,95vw);min-height:300px;resize:both;overflow:hidden;z-index:1500;display:flex;flex-direction:column;gap:10px;padding:14px;background:var(--color-ds-surface);color:var(--color-ds-text);border:1px solid var(--color-ds-border);border-radius:16px;box-shadow:0 16px 60px #10244938;font-size:14px}
.conversation.expanded{inset:2vh auto auto 50%;transform:translateX(-50%);width:min(920px,98vw)!important;height:96dvh!important}
.range{display:grid;grid-template-columns:1fr 1fr 1fr;gap:4px;align-items:center}.range label{min-width:0}
.toolbar,form{display:flex;gap:6px;align-items:center}
.toolbar strong,textarea{flex:1;min-width:0;overflow-wrap:anywhere}
.scroll{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain}
article,details,.choice,input:not([type=checkbox]),textarea{padding:10px;border-radius:10px;border:1px solid var(--color-ds-border);margin:4px 0}
article,pre{white-space:pre-wrap;overflow-wrap:anywhere}
article{background:var(--color-ds-surface-elevated);margin-right:8%}
.mine{background:var(--color-ds-primary-light);margin:10px 0 10px 8%}
.response-origin{display:block;font-weight:600;font-size:11px;color:var(--color-ds-text-secondary);margin-bottom:4px}
.message-actions{display:flex;flex-wrap:wrap;gap:4px;margin-top:5px}
.message-actions button{appearance:none;background:transparent;border:1px solid transparent;border-radius:7px;padding:4px 8px;min-height:32px;font:inherit;font-size:12px;color:var(--color-ds-primary-accent)}
.message-actions button:hover{background:var(--color-ds-surface);border-color:var(--color-ds-border)}
.conversation article{width:fit-content;max-width:94%;line-height:1.45;margin-block:8px}
.conversation article.mine{margin-left:auto;margin-right:0}
.conversation form{border-top:1px solid var(--color-ds-border);padding-top:6px}
.conversation textarea{resize:vertical;min-height:54px;max-height:140px}
.conversation :deep(.toolbar button){flex-shrink:0}
.choice{min-height:44px;margin-right:4px;text-align:left}
summary,.choice,.mine button{cursor:pointer}
.choice:hover{border-color:var(--color-ds-primary)}
input:not([type=checkbox]),textarea{background:var(--color-ds-surface);color:inherit;width:100%}
label{display:block;margin:6px}
@media(max-width:600px){.conversation{inset:1dvh 1vw;width:98vw;height:98dvh}.toolbar{flex-wrap:wrap}}
</style>
