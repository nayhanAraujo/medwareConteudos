<script setup lang="ts">
import { compareImportedRows } from '~/utils/studioImportedLayout'
import StudioMrdEntry from './MrdEntry.vue'
import { uxMrdSource } from '~/utils/mrdSources'
import { describeVoiceChange, type VoiceChangeSection } from '~/utils/voiceChange'
import type {VoiceSessionResponse} from '~/types/voice'
import type {RemovalBlock} from '~/utils/studioDependencies'
import type {ChatCommand,ChatField} from '../../utils/studioConversation'
import {normalitySeed,isNormalityInstruction,normalitySummary} from '~/utils/studioNormality'
import type {StudioNormality,StudioSection,StudioVariable,StudioItem} from '~/types/studioDraft'
import { canMoveMeasureGroup, type GestureSelection, type MeasureGroupMove, type MeasureMove } from '~/utils/studioGesture'
const props=defineProps<{realtimeAvailable:boolean;busy:boolean;applying?:boolean;listening:boolean;speechSupported:boolean;speechError:string|null;transcript:string;download:()=>Promise<boolean>;measureNotice?:string;normalities?:boolean;gesturesEnabled?:boolean}>()
const emit=defineEmits<{started:[response:VoiceSessionResponse];speak:[];stop:[];apply:[selection: typeof voiceSelection.value];upload:[file:File];blocked:[block:RemovalBlock];'update:transcript':[text:string]}>()
const store=useVoiceSessionStore(),api=useApi(),voiceApi=useVoiceApi()
const source=ref<'new'|'open'|'json'|'image'>('new'),sourceOpen=ref(false),creating=ref(false),error=ref(''),mode=ref('steps')
const normalCatalog=ref<StudioVariable[]>([])
const normalEdit=ref<{session:string; id:string; code?:number|null; section:string; name:string; unit:string; summary:string; item:StudioItem; current:StudioNormality|null; revision:number; hash:string; instruction?:string}|null>(null)
const normalSpeech=ref('')
const normalUndo=ref<number|null>(null)
const normalTargets=computed(()=>snapshot(store.camposScript.camposScript).flatMap(s=>s.items.map((i,position)=>({...i,section:s.name,sectionId:s.id,position}))))
const chatEdit=ref<typeof normalEdit.value>(null)
async function chatField(id:string):Promise<ChatField> {
  await openNormality(id,undefined,true)
  const edit=chatEdit.value
  if(!edit || edit.id!==id || edit.revision!==store.revision) throw Error(error.value||'Confira a medida selecionada.')
  const seed=normalitySeed(edit.item,normalCatalog.value.find(v=>v.codVariavel===edit.code))
  return {id,name:edit.name,section:edit.section,unit:edit.unit,summary:edit.summary,rows:seed.rows,
    complex:!!(seed.blocked || seed.comment || seed.rows.some(r=>r.classe) || new Set(seed.rows.map(r=>r.sexo)).size!==seed.rows.length)}
}
async function executeChat(command:ChatCommand){
  const before=store.revision
  const id=String(command.payload.itemId)
  if(command.type==='setNormality'){
    if(!chatEdit.value || chatEdit.value.id!==id || chatEdit.value.revision!==before) await chatField(id)
    if(before!==store.revision) throw Error('O modelo mudou. Revise os limites novamente.')
    await applyNormality(command.payload.normality as StudioNormality|null,undefined,chatEdit.value)
  } else if(command.type==='moveItem'){
    const section=snapshot(store.camposScript.camposScript).find(s=>s.id===command.payload.sectionId)
    if(!section) throw Error('Confira a seção de destino.')
    const target=section.items.filter(item=>item.id!==id)[Number(command.payload.position)]
    await manual(id,'move',{sectionId:section.id,beforeItemId:target?.id??null})
  } else if(command.type==='deleteItem') await manual(id)
  else if(command.type==='undo'||(command.type==='redo' && store.isImported)) await manual(null,command.type)
  else throw Error('Use o painel de edição por etapas para este ajuste.')
  if(before===store.revision) throw Error(error.value || 'Revise a operação no modo voz.')
}
async function openNormality(id:string,instruction?:string,forChat=false){
  if(forChat) chatEdit.value=null
  const session=store.sessionId
  if(!session || normalEdit.value || creating.value || !props.normalities)return
  creating.value=true;error.value=''
  try {
    await pane.value?.stop()
    const current=await api.get<{revision:number;normality:StudioNormality|null;codVariavel?:number}>(`/api/voice/sessions/${session}/manual/normalidade/${encodeURIComponent(id)}`)
    const [latest,variables]=await Promise.all([voiceApi.getSession(session),api.get<{data:StudioVariable[]}>('/api/web/modelos/variaveis')])
    if(store.sessionId!==session || latest.revision!==current.revision)throw Error('O trabalho mudou. Abra a normalidade novamente.')
    store.applySession(latest)
    normalCatalog.value=variables.data
    const node=latest.dependencies?.find(n=>n.itemId===id || n.sourceId===id)
    const field=store.camposScript.camposScript.find(f=>String(f.id)===id)
    if(!field || !latest.documentHash)throw Error('Medida indisponível.')
    const variable = variables.data.find(v => v.codVariavel === (current.codVariavel ?? node?.codVariavel))
    const item:StudioItem = { id, codVariavel:variable?.codVariavel ?? null, exibirGrafico:false, normality:current.normality,
      imported:store.isImported || !variable ? { position:0, properties:{...field} } : undefined }
    const target=forChat?chatEdit:normalEdit
    target.value={session,id,item,name:field.descricao || field.nome || 'Medida',unit:field.medida||'',section:node?.sectionName||'',code:current.codVariavel??node?.codVariavel,current:current.normality,revision:current.revision,hash:latest.documentHash,instruction,
      summary:normalitySummary(item,variable)}
  }catch(e){error.value=e instanceof Error?e.message:'Falha ao consultar normalidade.'}finally{creating.value=false}
}
async function applyNormality(normality:StudioNormality|null,codVariavel?:number,edit=normalEdit.value){
  if(!edit || creating.value || edit.session!==store.sessionId || edit.revision!==store.revision)return
  creating.value=true;error.value=''
  try{
    pendingManual.value??={commandId:crypto.randomUUID(),expectedHash:edit.hash,expectedRevision:edit.revision,operation:'setNormality',itemIds:[edit.id],normality,codVariavel}
    const result=await api.post<VoiceSessionResponse>(`/api/voice/sessions/${edit.session}/manual`,pendingManual.value)
    store.applySession(result);normalUndo.value=store.revision;pendingManual.value=null;normalEdit.value=null;manualMessage.value='Normalidade atualizada.';feedback.show([edit.id],'Normalidade atualizada em '+edit.name+'.')
  }catch(e){if([400,403,409].includes((e as {status?:number}).status??0))pendingManual.value=null;error.value=e instanceof Error?e.message:'Falha ao aplicar normalidade.'}finally{creating.value=false}
}
function requestNormality(text:string){
  if(props.normalities && !normalSpeech.value && !normalEdit.value)normalSpeech.value=text
}
function chooseNormalTarget(id:string){const text=normalSpeech.value;normalSpeech.value='';void openNormality(id,text)}
async function forwardChat(text:string){
  if(props.normalities && isNormalityInstruction(text)){
    requestNormality(text)
    return 'Escolha a medida e revise os intervalos no editor de normalidades.'
  }
  emit('update:transcript',text)
  return 'Instrução pronta no modo por etapas. Confira e use Aplicar alteração.'
}
function applySteps(){
  if (isStudioPositionCommand(props.transcript)) { gestureControls.value?.confirmPositions(); return }
  if(props.normalities && isNormalityInstruction(props.transcript))requestNormality(props.transcript)
  else emit('apply', voiceSelection.value)
}
const pane=ref<{stop:()=>Promise<void>;start:()=>Promise<void>;listening:boolean;wakeState:string;enableWake:()=>Promise<void>}|null>(null),active=ref(false)
const models=ref<{codModelo:number;nome:string}[]>([]),model=ref<number|null>(null)
const column=ref(1),lastBlocked=ref('')
const manualMessage = ref('')
const pendingManual=ref<{commandId:string;expectedHash:string;expectedRevision?:number;normality?:StudioNormality|null;codVariavel?:number;moves?:MeasureMove[];operation:string;itemIds:string[];sectionId?:string;beforeItemId?:string|null}|null>(null)
const choice=ref<{token:string;revision:number;candidates:StudioVariable[];sections:StudioSection[]}|null>(null)
const choiceSection=ref<string|null>(null),choiceBusy=ref(false),choiceError=ref('')
const choiceRequest=ref<{token:string;codVariavel:number;sectionId:string;commandId:string}|null>(null)
const choiceStale=computed(()=>!!choice.value&&choice.value.revision!==store.revision)
const phase = ref<'edit' | 'review'>('edit')
const workspaceHeader = ref<{ reset: () => void; focus: () => void } | null>(null)
const { toast } = useStudioSwal()
const feedback = useVoiceFeedback()
function notifyVoiceChange(before: typeof store.camposScript.camposScript) {
  const change = describeVoiceChange(snapshot(before), snapshot(store.camposScript.camposScript))
  toast(change.message, 'success')
}
const highlights = feedback.highlighted
const lastChange = feedback.message
function snapshot(fields: typeof store.camposScript.camposScript): VoiceChangeSection[] {
  const compare = store.isImported ? compareImportedRows : (a: typeof fields[number], b: typeof fields[number]) => Number(a.ordem ?? 0) - Number(b.ordem ?? 0)
  return fields.filter(field => field.tipo === 'etiqueta').sort(compare).map(section => ({
    id: String(section.id), name: section.descricao || section.nome || 'Seção', column: Number(section.coluna ?? 1),
    items: fields.filter(field => field.tipo === 'numero' && field.etiquetaPai === section.nome && (!store.isImported || Number(field.coluna ?? 1) === Number(section.coluna ?? 1)))
      .sort(compare)
      .map(field => ({ id: String(field.id), name: field.descricao || field.nome || 'Medida' }))
  }))
}
const cannotLeave = computed(() => creating.value || active.value || props.busy || props.listening || !!pendingManual.value || !!choice.value)
const gestureSelection = ref<GestureSelection | null>(null)
const groupMoveActive = ref(false)
const markedMeasures = ref<string[]>([])
watch(() => store.sessionId, () => { gestureSelection.value = null; groupMoveActive.value = false; markedMeasures.value = [] })
watch(() => store.camposScriptJson, () => {
  const sections = snapshot(store.camposScript.camposScript)
  const ids = new Set(sections.flatMap(section => section.items.map(item => item.id)))
  markedMeasures.value = markedMeasures.value.filter(id => ids.has(id))
  const selection = gestureSelection.value
  if (!selection) return
  const section = sections.find(s => s.id === selection.sectionId)
  if (!section || (selection.itemId && !section.items.some(item => item.id === selection.itemId))) gestureSelection.value = null
})
const gestureControls = ref<{ confirmPositions: () => void } | null>(null)
function confirmGesturePositions() { gestureControls.value?.confirmPositions() }
const gestureModel = ref<HTMLElement | null>(null)
const voiceSelection = computed(() => ({
  revision: store.revision,
  sectionId: gestureSelection.value?.sectionId ?? null,
  itemId: gestureSelection.value?.itemId ?? null
}))
const voiceMutating = ref(false)
const gesturesSuspended = computed(() => {
  if (creating.value || props.busy || pendingManual.value || choice.value || props.applying) return 'Gestos pausados até concluir a ação em andamento.'
})
const moveDisabled = computed(() => !!gesturesSuspended.value || voiceMutating.value || props.listening || !!normalEdit.value || !!normalSpeech.value)
const destinations = computed(() => store.camposScript.camposScript
  .filter(field => field.tipo === 'etiqueta' && field.id != null && [1, 2].includes(Number(field.coluna ?? 1)))
  .map(field => ({ id: String(field.id), title: field.descricao || field.nome || 'Seção' })))
const recent = computed(() => store.transcriptHistory.filter(entry => entry.summary !== 'Fala recebida em tempo real').slice(0, 3))
function returnToModel() { sourceOpen.value = false; void nextTick(() => workspaceHeader.value?.focus()) }
function editing() { phase.value = 'edit'; workspaceHeader.value?.reset() }
watch(() => [store.sessionId, store.camposScript.camposScript] as const, ([id, fields], [previousId, oldFields]) => {
  if (id !== previousId) {
    column.value = 1
    mode.value = 'steps'
    feedback.clear()
    editing()
    if (id) void nextTick(() => workspaceHeader.value?.focus())
  } else if (id && JSON.stringify(fields) !== JSON.stringify(oldFields)) {
    const change = describeVoiceChange(snapshot(oldFields), snapshot(fields))
    feedback.show(change.ids, change.message)
    phase.value = 'review'
    workspaceHeader.value?.reset()
  }
})
function uploadAudio(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file && !cannotLeave.value) emit('upload', file)
}
function receiveChoice(value:any){if(choice.value||value.sessionId!==store.sessionId)return;choice.value=value;choiceSection.value=value.sections?.length===1?value.sections[0].id:null;choiceError.value='';choiceRequest.value=null}
async function includeChoice(code:number){
  if(!choice.value||!choiceSection.value||choiceBusy.value||(!choiceRequest.value&&choiceStale.value))return
  choiceRequest.value??={token:choice.value.token,codVariavel:code,sectionId:choiceSection.value,commandId:crypto.randomUUID()}
  choiceBusy.value=true;choiceError.value=''
  try{await pane.value?.stop();await api.post(`/api/voice/sessions/${store.sessionId}/manual/escolhas`,choiceRequest.value);store.applySession(await voiceApi.getSession(store.sessionId!));choice.value=null;choiceRequest.value=null}
  catch(e){choiceError.value=(e instanceof Error?e.message:'Não foi possível incluir.')+' As sugestões foram mantidas; tentar novamente usa a mesma operação.'}
  finally{choiceBusy.value=false}
}
async function cancelChoice(){if(!choice.value||choiceBusy.value)return;choiceBusy.value=true;try{if(choiceRequest.value)store.applySession(await voiceApi.getSession(store.sessionId!));await api.post(`/api/voice/sessions/${store.sessionId}/manual/escolhas/cancelar`,{token:choice.value.token});choice.value=null;choiceRequest.value=null;choiceError.value=''}catch(e){choiceError.value=e instanceof Error?e.message:'Não foi possível cancelar.'}finally{choiceBusy.value=false}}
onMounted(async()=>{try{models.value=(await api.get<{data:typeof models.value}>('/api/web/modelos?pageSize=100')).data}catch{}})
async function createSession(image?:File){creating.value=true;error.value='';try{const response=await voiceApi.createSession(image?'fromImage':'fromScratch',image,source.value==='open'?model.value??undefined:undefined);store.applySession(response);sourceOpen.value=false;emit('started',response)}catch(e){error.value=e instanceof Error?e.message:'Não foi possível abrir o modelo.'}finally{creating.value=false}}
function imported(result:{session?:VoiceSessionResponse}){if(result.session){store.applySession(result.session);sourceOpen.value=false;emit('started',result.session)}}
async function switchMode(value:string){if(value===mode.value||choice.value||pendingManual.value||creating.value||props.busy)return;await pane.value?.stop();emit('stop');active.value=false;mode.value=value;editing()}
async function image(event:Event){const input=event.target as HTMLInputElement,file=input.files?.[0];input.value='';if(file)await createSession(file)}
async function remove(sourceId: string) {
  const result = await useStudioSwal().confirm('Remover medida?', 'A medida será removida deste modelo.')
  if (result.isConfirmed) await manual(sourceId)
}
async function applyPositions(moves: MeasureMove[]) {
  if (moveDisabled.value) return false
  const resume = pane.value?.listening
  const wake = pane.value?.wakeState === 'waiting'
  await manual(null, 'applyPositions', undefined, moves)
  if (resume && !error.value) {
    if (wake) await pane.value?.enableWake()
    else await pane.value?.start()
  }
  return !error.value && !pendingManual.value
}
async function moveMeasure(value: MeasureMove | MeasureGroupMove) {
  if (moveDisabled.value) return
  const grouped = 'itemIds' in value
  if (grouped) {
    const sections = snapshot(store.camposScript.camposScript).sort((a, b) => (a.column ?? 1) - (b.column ?? 1))
      .map(section => ({ id: section.id, items: section.items.map(item => item.id) }))
    if (!canMoveMeasureGroup(sections, value)) return
  }
  const resume = pane.value?.listening === true
  const wake = pane.value?.wakeState === 'waiting'
  await manual(grouped ? value.itemIds : value.sourceId, 'move', value)
  if (resume && !error.value) {
    if (wake) await pane.value?.enableWake()
    else await pane.value?.start()
  }
}
async function manual(source: string | string[] | null, operation = 'remove', target?: {sectionId: string; beforeItemId: string | null}, moves?: MeasureMove[]) {
  if(creating.value||props.busy||props.listening||!store.sessionId)return
  creating.value=true;error.value=''
  try{
    await pane.value?.stop();emit('stop')
    if(!pendingManual.value){
      const latest=await voiceApi.getSession(store.sessionId)
      if(store.documentHash&&store.documentHash!==latest.documentHash){store.applySession(latest);throw new Error('O modelo foi atualizado. Confira o conteúdo antes de repetir a ação.')}
      store.applySession(latest)
      const sources = source === null ? [] : Array.isArray(source) ? source : [source]
      const itemIds = sources.map(id => latest.dependencies?.find(n => n.sourceId === id || n.itemId === id)?.itemId)
      if ((operation === 'remove' || operation === 'move') && (!itemIds.length || itemIds.some(id => !id)))
        throw new Error('Não foi possível identificar todas as medidas. Confira o modelo e tente novamente.')
      pendingManual.value={commandId:crypto.randomUUID(),expectedHash:latest.documentHash!,operation,moves,itemIds:itemIds.filter((id): id is string => !!id),...(target?{sectionId:target.sectionId,beforeItemId:target.beforeItemId}:{})}
    }
    const request = pendingManual.value
    const response=await api.post<VoiceSessionResponse>(`/api/voice/sessions/${store.sessionId}/manual`,request)
    store.applySession(response)
    const moved = request.operation === 'move'
    pendingManual.value = null
    if (moved) {
      const count = request.itemIds.length
      manualMessage.value = count > 1 ? `${count} medidas movidas.` : 'Medida movida.'
      if (count > 1) {
        feedback.show(markedMeasures.value, manualMessage.value)
        markedMeasures.value = []
      }
      const section = store.camposScript.camposScript.find(field => String(field.id) === request?.sectionId)
      if (section) column.value = Number(section.coluna ?? 1)
    }
  }catch(e){if((e as any)?.code==='measure_in_use'){lastBlocked.value='Alteração bloqueada: a medida necessária aos cálculos foi mantida.';emit('blocked',(e as any).details);pendingManual.value=null}else{if([400,404,409].includes((e as any)?.status))pendingManual.value=null;error.value=e instanceof Error?e.message:'Não foi possível aplicar a ação.'}}
  finally{creating.value=false}
}
function locate(block:RemovalBlock){const target=block.dependents[0]?.measure;if(!target)return;const fields=store.camposScript.camposScript;const field=fields.find(f=>String(f.id)===target.sourceId||String(f.id)===target.itemId);if(field?.coluna)column.value=Number(field.coluna);if(target.preserved){document.querySelector('[data-temporary-components]')?.parentElement?.setAttribute('open','');document.querySelector('[data-temporary-components]')?.setAttribute('open','');document.querySelector('[data-temporary-components]')?.scrollIntoView({behavior:'smooth'});return}nextTick(()=>{const element=[...document.querySelectorAll<HTMLElement>('[data-source-id]')].find(e=>e.dataset.sourceId===(target.sourceId??target.itemId));element?.classList.add('ring-2','ring-amber-500');element?.scrollIntoView({behavior:'smooth',block:'center'});element?.focus()})}
defineExpose({locate, receiveChoice})
</script>
<template>
  <div class="space-y-5">
    <StudioNormalityTarget :selected="gestureSelection?.itemId" v-if="normalSpeech" :items="normalTargets" :instruction="normalSpeech" @choose="chooseNormalTarget" @close="normalSpeech=''" />
    <StudioNormalityEditor v-if="normalEdit && normalEdit.session===store.sessionId" :name="normalEdit.name" :unit="normalEdit.unit" :section="normalEdit.section" :item="normalEdit.item" :summary="normalEdit.summary" :catalog="normalCatalog" :variable="normalCatalog.find(v=>v.codVariavel===normalEdit?.code)" :current="normalEdit.current" :suggestion="normalEdit.instruction" :imported="store.isImported" :stale="normalEdit.revision!==store.revision" :busy="creating" :error="error" @close="normalEdit=null" @apply="applyNormality" />
    <StudioVoiceStart v-if="!store.sessionId || sourceOpen" v-model="source" :disabled="cannotLeave" :can-cancel="!!store.sessionId" @cancel="returnToModel">
      <button v-if="source==='new'" class="rounded border border-ds-divider p-3" :disabled="creating||busy" @click="createSession()">Começar</button>
      <div v-if="source==='open'" class="flex flex-wrap gap-3"><select v-model="model" aria-label="Modelo para abrir" class="rounded border border-ds-divider bg-ds-surface p-3"><option :value="null">Selecione um modelo</option><option v-for="m in models" :key="m.codModelo" :value="m.codModelo">{{ m.nome }}</option></select><button class="rounded border border-ds-divider p-3" :disabled="!model||creating||busy" @click="createSession()">Abrir</button></div>
      <StudioJsonImport v-if="source==='json'" destination="conventional" :disabled="creating||active||busy" @confirmed="imported" />
      <label v-if="source==='image'" class="block rounded border border-ds-divider p-3">Selecione a imagem<input type="file" accept="image/*" :disabled="creating||busy" @change="image"></label>
      <details class="mt-4 text-sm"><summary>Opções avançadas</summary><slot name="advanced" :disabled="cannotLeave" /></details>
    </StudioVoiceStart>
    <p v-if="error" role="alert" class="text-ds-danger">{{ error }}</p>
    <StudioMeasureChoice v-if="choice" :token="choice.token" :candidates="choice.candidates" :sections="choice.sections" :section="choiceSection" :busy="choiceBusy" :error="choiceError" :stale="choiceStale" :retry-code="choiceRequest?.codVariavel??null" @section="choiceSection=$event" @choose="includeChoice" @cancel="cancelChoice" />
    <div v-if="store.sessionId" v-show="!sourceOpen" class="voice-workspace">
      <StudioVoiceWorkspaceHeader :key="store.sessionId" ref="workspaceHeader"
        :title="store.sourceFileName || 'Seu modelo'" temporary :imported="store.isImported" :phase="phase"
        storage-status="Trabalho temporário — baixe antes de sair" :download="download" :open-disabled="cannotLeave"
        :disabled="cannotLeave || !store.camposScript.camposScript.length" @open="sourceOpen = true">
        <template #actions>
          <StudioMrdEntry :disabled="cannotLeave || !store.camposScript.camposScript.length"
            :load="() => uxMrdSource(store.sourceFileName || 'Modelo',store.camposScriptJson,store.revision)" />
        </template>
      </StudioVoiceWorkspaceHeader>
      <section ref="gestureModel" class="voice-workspace-model space-y-4 rounded-xl border border-ds-divider bg-ds-surface-elevated p-3" aria-label="Seu modelo">
        <h2 class="text-lg font-semibold">Seu modelo</h2>
        <StudioMeasureGroupControls v-model="groupMoveActive" :count="markedMeasures.length" :disabled="moveDisabled" @clear="markedMeasures = []" />
        <div v-if="lastChange" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ds-divider p-3">
          <p role="status" class="text-sm">{{ lastChange }}</p>
          <button v-if="store.isImported" type="button" class="rounded border border-ds-divider px-3 py-2 text-sm"
            :disabled="cannotLeave" @click="manual(null, 'undo')">Desfazer última alteração</button>
        </div>
        <div class="flex gap-2 lg:hidden"><button v-for="col in [1,2]" :key="col" class="rounded border border-ds-divider p-2" :aria-pressed="column === col" @click="column = col">{{ col === 1 ? 'Coluna esquerda' : 'Coluna direita' }}</button></div>
        <div class="grid items-start gap-4 lg:grid-cols-2">
          <StudioVoiceModelPreview v-for="col in [1,2]" :key="col" friendly removable :normalities="normalities" @normality="openNormality" :title="col === 1 ? 'Coluna esquerda' : 'Coluna direita'"
            v-model:marked="markedMeasures" :group-move-active="groupMoveActive" :move-disabled="moveDisabled" :drag-revision="store.revision"
            :class="{ 'voice-hidden-column': column !== col }" :highlighted="highlights" :selection="gestureSelection" movable :drag-context="store.sessionId" :destinations="destinations"
            :campos="store.camposScript.camposScript.filter(f => Number(f.coluna ?? 1) === col)" :imported="store.isImported"
            :disabled="cannotLeave" @remove="remove" @move="moveMeasure" @move-group="moveMeasure" />
        </div>
      </section>
      <aside class="voice-workspace-assistant space-y-4 rounded-xl border border-ds-divider bg-ds-surface-elevated p-3" aria-label="Assistente de voz">
        <StudioGestureControls ref="gestureControls" :apply-positions="applyPositions" v-if="gesturesEnabled && !sourceOpen" :key="store.sessionId" :model="gestureModel" :revision="store.camposScriptJson" :suspended="gesturesSuspended" :pinch-suspended="voiceMutating || listening" @select="gestureSelection = $event" />
        <StudioRealtimeVoicePanel :confirm-positions="confirmGesturePositions" v-if="mode === 'continuous'" :key="store.sessionId" ref="pane" @temporary-change="notifyVoiceChange" @normality="requestNormality" friendly :audio-suspended="creating || !!normalEdit || !!normalSpeech" :item-name="normalTargets.find(item => item.id === voiceSelection.itemId)?.name" :section-name="snapshot(store.camposScript.camposScript).find(section => section.id === voiceSelection.sectionId)?.name" :context="voiceSelection" @mutating="voiceMutating = $event" :awaiting-choice="!!choice"
          @choice="receiveChoice" @active="value => { active = value; if (value) editing() }" @blocked="emit('blocked', $event)" @fallback="switchMode('steps')" />
        <StudioDsCard v-else title="Assistente de voz">
          <StudioChat :key="store.sessionId" :visible="!sourceOpen" title="Modo Voz" :fields="normalTargets" :normalities="normalities" :load-field="chatField" :execute="executeChat" :selected="voiceSelection.itemId" @advanced="openNormality" :revision="store.revision" :disabled="busy || listening || creating || !!normalEdit || !!pendingManual || !!choice" :forward="forwardChat"/>
          <StudioVoiceStepControls hands-free :model-value="transcript" :listening="listening" :supported="speechSupported" :busy="busy" :applying="applying"
            :disabled="creating || !!pendingManual || !!choice || !!normalEdit || !!normalSpeech || sourceOpen" @speak="editing(); emit('speak')" @stop="emit('stop')" @apply="applySteps"
            @update:model-value="value => { editing(); emit('update:transcript', value) }" />
          <p v-if="speechError" role="alert" class="mt-2 text-ds-danger">{{ speechError }}</p>
          <p v-if="measureNotice" role="alert" class="mt-2 rounded border border-amber-500 p-3 text-sm">{{ measureNotice }}</p>
        </StudioDsCard>
          <p v-if="lastBlocked" role="status" class="text-sm text-amber-500">{{ lastBlocked }}</p>
          <p v-if="manualMessage" role="status" class="text-sm">{{ manualMessage }}</p>
          <div v-if="pendingManual" class="rounded border border-amber-500 p-3 text-sm"><p>A confirmação desta ação ainda não chegou. Tentar novamente usa a mesma operação.</p><button class="mt-2 rounded border border-ds-divider p-2" :disabled="creating" @click="manual(null)">Tentar novamente</button></div>
          <div v-if="store.isImported || normalUndo===store.revision" class="flex gap-2"><button class="rounded border border-ds-divider p-2" :disabled="busy||creating||!!pendingManual||!!choice" @click="manual(null,'undo')">Desfazer</button><button class="rounded border border-ds-divider p-2" :disabled="busy||creating||!!pendingManual||!!choice" v-if="store.isImported" @click="manual(null,'redo')">Refazer</button></div>
        <section v-if="recent.length && mode !== 'continuous'" class="rounded-lg border border-ds-divider p-3 text-sm">
          <h2 class="mb-2 font-semibold">Últimas alterações</h2>
          <ul class="space-y-2"><li v-for="(entry, index) in recent" :key="index">{{ entry.summary }}</li></ul>
        </section>
        <details class="rounded border border-ds-divider p-4 text-sm">
          <summary>Opções avançadas</summary>
          <p v-if="realtimeAvailable" class="mt-2">Na conversação contínua, as alterações são aplicadas durante a fala. Sugestões ainda exigem sua confirmação.</p>
          <div class="mt-3 flex flex-wrap gap-2">
            <button v-if="realtimeAvailable" class="rounded border border-ds-divider p-2" :aria-pressed="mode === 'continuous'" :disabled="busy || creating || !!choice || !!pendingManual" @click="switchMode('continuous')">Conversação contínua</button>
            <button class="rounded border border-ds-divider p-2" :aria-pressed="mode === 'steps'" :disabled="busy || creating || !!choice || !!pendingManual" @click="switchMode('steps')">Gravação por etapas</button>
          </div>
          <label v-if="mode === 'steps'" class="mt-3 block">Enviar áudio <input type="file" accept="audio/*" :disabled="cannotLeave" @change="uploadAudio"></label>
          <details class="mt-3"><summary>Transcrição completa</summary><p v-for="(entry, index) in store.transcriptHistory" :key="index" class="mt-2">{{ entry.transcript }}</p></details>
          <details data-temporary-components class="mt-3"><summary>Componentes preservados e detalhes</summary><pre class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-xs">{{ store.camposScriptJson }}</pre></details>
          <slot name="advanced" :disabled="cannotLeave" />
        </details>
      </aside>
    </div>
  </div>
</template>
