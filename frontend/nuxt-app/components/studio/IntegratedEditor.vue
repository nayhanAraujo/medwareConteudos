<script setup lang="ts">
import StudioMrdEntry from './MrdEntry.vue'
import { uxMrdSource } from '~/utils/mrdSources'
import type { StudioNormality, StudioDraft, StudioSection, StudioItem, StudioVariable } from '~/types/studioDraft'
import { describeVoiceChange, type VoiceChangeSection } from '~/utils/voiceChange'
import { localMove, type LinkedMove, type ChatCommand, type Thread } from '../../utils/studioConversation'
import {normalitySeed,normalitySummary,normalityOrigin} from '~/utils/studioNormality'
import type {RemovalBlock} from '~/utils/studioDependencies'
import { canMoveMeasureGroup, resolveMeasureMove, type MeasureGroupMove, type MeasureMove } from '~/utils/studioGesture'
const props=defineProps<{normalities?:boolean;guided?:boolean;realtimeAvailable?:boolean;gesturesEnabled?:boolean}>()
const { api, draft, entries, history, catalog, problems, busy, error, blocked, sync, pending, selectedSection, selectedItem, preview, outdated, accept, refreshDetails, list, open, create, send, reconcile, discardPending, generate } = useStudioDraft()
const { confirm, toast, chooseConversionFormat } = useStudioSwal()
const { downloadText, downloadJson, downloadHtml } = useHtmlPreview()
const normalEdit = ref<{item:StudioItem; section:string; revision:number; draftId:string; instruction?:string}|null>(null)
const normalSpeech=ref('')
const normalTargets=computed(()=>draft.value?.document.secoes.flatMap(s=>s.itens.map(i=>({id:i.id,name:label(i),section:s.nome}))) ?? [])
function requestNormality(text:string){ if(props.normalities && !normalEdit.value && !normalSpeech.value) normalSpeech.value=text }
function chooseNormalTarget(id:string){
  const section=draft.value?.document.secoes.find(s=>s.itens.some(i=>i.id===id))
  const item=section?.itens.find(i=>i.id===id)
  if(section && item) openNormality(item,section.nome,normalSpeech.value)
  normalSpeech.value=''
}
function openNormality(item:StudioItem,section:string,instruction?:string) {
  if (draft.value && !normalEdit.value) normalEdit.value={item,section,revision:draft.value.revision,draftId:draft.value.id,instruction}
}
async function applyNormality(normality:StudioNormality|null,codVariavel?:number) {
  const edit=normalEdit.value
  if (!edit || draft.value?.id!==edit.draftId || draft.value.revision!==edit.revision) return
  await send('setNormality',{itemId:edit.item.id,normality,codVariavel})
  if (!error.value && !pending.value && draft.value.revision>edit.revision) {
    normalEdit.value=null
    feedback.show([edit.item.id], 'Normalidade atualizada em '+label(edit.item)+'.')
  }
}
const voiceSession = useVoiceSessionStore()
const voiceActive = ref(false)
const enableVoice = ref(false)
const archived = ref(false)
const models = ref<Array<{codModelo: number; nome: string}>>([])
const resumeSearch = ref('')
const resumeLimit = ref(5)
const expandedGroups = reactive(new Set<string>())
watch(resumeSearch, () => { resumeLimit.value = 5; expandedGroups.clear() })
const normalizeName = (name: string) => name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR')
const resumeGroups = computed(() => {
  const modelNames = new Map(models.value.map(model => [model.codModelo, model.nome]))
  const sorted = [...entries.value].filter(entry => !entry.archived)
    .sort((a,b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id))
  const groups = new Map<string, { key:string; name:string; kind:string; drafts:typeof sorted }>()
  for (const entry of sorted) {
    const origin = entry.document.modeloOrigem
    const key = origin == null ? entry.id : 'modelo-' + origin
    const name = (origin == null ? undefined : modelNames.get(origin)) ?? entry.document.nome
    const kind = origin != null ? '' : entry.document.importedJson ? 'Importado' : 'Novo modelo'
    if (!groups.has(key)) groups.set(key, { key, name, kind, drafts:[] })
    groups.get(key)!.drafts.push(entry)
  }
  const query = normalizeName(resumeSearch.value.trim())
  return [...groups.values()].flatMap(group => {
    if (normalizeName(group.name).includes(query)) return [group]
    const drafts = group.drafts.filter(entry => normalizeName(entry.document.nome).includes(query))
    return drafts.length ? [{ ...group, drafts }] : []
  })
})
const modelId = ref<number | null>(null)
const newName = ref('Novo modelo')
const sectionName = ref('Nova seção')
const search = ref('')
const group = ref('')
const selectedMeasures = ref<number[]>([])
const selectedVersion = ref<number | null>(null)
const editingSection = ref<StudioSection | null>(null)
const editingItem = ref<StudioItem | null>(null)
const proposal = ref<{proposalId: string; nome: string; modeloId: number | null; revision: number; sections: number; items: number} | null>(null)
const publishing = ref(false)
const imageReview = ref<{revision: number; sections: StudioSection[]} | null>(null)
const { choices, choiceSection, choiceBusy, choiceError, choiceStale, choiceCode, receiveChoice, resolveChoice, cancelChoice } = useStudioChoice({draft, selectedSection, api, accept})
const found = ref<StudioVariable[] | null>(null)
const bank = ref(false)
const bankPosition = reactive({x: 20, y: 100})
const drag = ref<{sectionId?: string; itemIds?: string[]; revision?: number; ids?: number[]} | null>(null)
const groupMoveActive = ref(false)
const markedMeasures = ref<string[]>([])
const moveDisabled = computed(() => busy.value || !!pending.value || !!draft.value?.archived || voiceMutating.value || !!choices.value || (voiceMode.value === 'steps' && voiceActive.value))
const feedback = useVoiceFeedback()
const highlight = feedback.highlighted
const lastChange = feedback.message
const dropTarget = ref<string | null>(null)
function selectByGesture(selection: { sectionId:string; itemId?:string }) {
  const section = draft.value?.document.secoes.find(s => s.id === selection.sectionId)
  if (!section || (selection.itemId && !section.itens.some(item => item.id === selection.itemId))) return
  selectedSection.value = section.id
  selectedItem.value = selection.itemId ?? null
}
watch(() => draft.value?.document, document => {
  const section = document?.secoes.find(s => s.id === selectedSection.value)
  if (!section) selectedSection.value = null
  if (!section?.itens.some(item => item.id === selectedItem.value)) selectedItem.value = null
  const ids = new Set(document?.secoes.flatMap(section => section.itens.map(item => item.id)))
  markedMeasures.value = markedMeasures.value.filter(id => ids.has(id))
})
watch(() => draft.value?.id, () => { groupMoveActive.value = false; markedMeasures.value = []; endDrag() })

const gestureControls = ref<{ confirmPositions: () => void } | null>(null)
function confirmGesturePositions() { gestureControls.value?.confirmPositions() }
const gestureModel = ref<HTMLElement | null>(null)
const voiceMutating = ref(false)
const gesturesSuspended = computed(() => {
  if (draft.value?.archived) return 'Reabra o trabalho arquivado para editar com gestos.'
  if (busy.value || pending.value || stepPanel.value?.hasPending || choices.value || editingSection.value || editingItem.value || proposal.value || imageReview.value || blocked.value || bank.value) {
    return 'Gestos pausados até concluir a ação em andamento.'
  }
})
function startMeasureDrag(event: DragEvent, itemId: string) {
  if (moveDisabled.value || !draft.value || !event.dataTransfer) { event.preventDefault(); return }
  const itemIds = groupMoveActive.value && markedMeasures.value.includes(itemId) ? [...markedMeasures.value] : [itemId]
  drag.value = { itemIds, revision: draft.value.revision }
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('application/x-studio-measure', itemId)
}
function markDrop(section: StudioSection, position: number) {
  const payload = drag.value
  if (!payload || busy.value || pending.value) return
  const before = section.itens[position]?.id
  const valid = payload.ids || (payload.itemIds && !moveDisabled.value && draft.value?.revision === payload.revision && (!before || !payload.itemIds.includes(before)))
  dropTarget.value = valid ? section.id + ':' + position : null
}
function endDrag() { drag.value = null; dropTarget.value = null }
function snapshot(document: StudioDraft['document']): VoiceChangeSection[] {
  return document.secoes.map(section => ({ id: section.id, name: section.nome, column: section.coluna, items: section.itens.map(item => ({
    id: item.id, name: item.descricao || String(item.imported?.properties.descricao || '') || catalog.value.find(variable => variable.codVariavel === item.codVariavel)?.nome || 'Medida'
  })) }))
}
const source=ref<'new'|'open'|'json'|'image'>('new'),sourceOpen=ref(false)
const voiceMode=ref<'continuous'|'steps'>('steps')
const voicePanel=ref<{stop:()=>Promise<void>}|null>(null),stepPanel=ref<{stop:()=>void;hasPending:boolean}|null>(null)
const mobileColumn=ref(1),preservedOpen=ref(false),reviewOpen=ref(false),lastBlocked=ref('')
const sectionLabel=computed(()=>draft.value?.document.secoes.find(s=>s.id===selectedSection.value)?.nome)
const phase = ref<'edit' | 'review'>('edit')
const workspaceHeader = ref<{ reset: () => void; focus: () => void } | null>(null)
const recent = computed(() => history.value.filter(item => item.revision > 0 && item.revision <= (draft.value?.revision ?? 0)).slice(-3).reverse())
function returnToModel() { sourceOpen.value = false; void nextTick(() => workspaceHeader.value?.focus()) }
function editing() { phase.value = 'edit'; workspaceHeader.value?.reset() }
watch(() => [draft.value?.id, draft.value?.revision] as const, ([id, revision], [previousId, previousRevision]) => {
  if (id !== previousId) { sourceOpen.value = false; mobileColumn.value = 1; voiceMode.value = 'steps'; editing(); if (props.guided && id) void nextTick(() => workspaceHeader.value?.focus()) }
  else if (id && revision !== previousRevision) { phase.value = 'review'; workspaceHeader.value?.reset() }
})
watch(()=>draft.value?.document,doc=>{if(props.guided&&!selectedSection.value&&doc?.secoes.length)selectedSection.value=doc.secoes[0]!.id})
watch(blocked,block=>{if(block)lastBlocked.value='Alteração bloqueada: as medidas necessárias aos cálculos foram mantidas.'})
async function switchVoice(mode: 'continuous' | 'steps') {
  if (mode === voiceMode.value) return
  if (choices.value || pending.value || stepPanel.value?.hasPending) {
    toast('Resolva a operação pendente antes de trocar de modo.', 'warning')
    return
  }
  await voicePanel.value?.stop()
  stepPanel.value?.stop()
  voiceActive.value = false
  voiceMode.value = mode
  editing()
}
function locateDependents(block:RemovalBlock){highlight.value=block.dependents.map(d=>d.measure.itemId);const target=block.dependents[0]?.measure;if(!target)return;if(target.preserved){reviewOpen.value=true;preservedOpen.value=true;nextTick(()=>document.querySelector('[data-preserved-components]')?.scrollIntoView({behavior:'smooth',block:'center'}));return}const section=draft.value?.document.secoes.find(s=>s.id===target.sectionId);if(section)mobileColumn.value=section.coluna;nextTick(()=>{const element=[...document.querySelectorAll<HTMLElement>('[data-studio-id]')].find(e=>e.dataset.studioId===target.itemId);element?.scrollIntoView({behavior:'smooth',block:'center'});element?.focus()})}
async function loadMrd() {
  const current = draft.value
  if (!current || !(await generate('json'))) throw new Error(error.value || 'Não foi possível gerar a revisão atual.')
  const result = preview.value
  if (!result || result.format !== 'json' || result.revision !== current.revision || outdated.value ||
      draft.value?.id !== current.id || pending.value || voiceActive.value)
    throw new Error('A revisão mudou. Abra o editor MRD novamente.')
  return uxMrdSource(current.document.nome, result.content, result.revision)
}
async function downloadModel() {
  const current = draft.value
  if (!current) return false
  const selection = current.document.importedJson ? 'jsonStudio' : await chooseConversionFormat()
  if (!selection || draft.value?.id !== current.id || draft.value.revision !== current.revision) return false
  const format = { jsonStudio: 'json', modoTexto: 'txt', html: 'html' }[selection]
  return await generate(format) && await downloadPreview()
}
async function startImage(event:Event){const input=event.target as HTMLInputElement,file=input.files?.[0];input.value='';if(!file)return;await create(newName.value);const data=new FormData();data.append('image',file);imageReview.value=await api.postForm(`/api/voice/rascunhos/${draft.value!.id}/imagem`,data)}
const byId = computed(() => new Map(catalog.value.map(v => [v.codVariavel, v])))
const groups = computed(() => [...new Set(catalog.value.map(v => v.grupo || 'Sem grupo'))].sort())
const visible = computed(() => (found.value ?? catalog.value).filter(v => !group.value || (v.grupo || 'Sem grupo') === group.value))
const used = computed(() => new Set(draft.value?.document.secoes.flatMap(s => s.itens.map(i => i.codVariavel)) || []))
const context = computed(() => ({revision: draft.value?.revision || 0, sectionId: selectedSection.value, itemId: selectedItem.value}))
const compared = ref<{revision: number; document: import('~/types/studioDraft').StudioDocument} | null>(null)
watch(selectedVersion, async revision => {
  compared.value = null
  if (revision == null || !draft.value) return
  const id = draft.value.id
  try { const value = await api.get<typeof compared.value>(`/api/voice/rascunhos/${id}/historico/${revision}`); if (draft.value?.id === id && selectedVersion.value === revision) compared.value = value } catch {}
})
const publicationHistory = ref<Array<{id: string; nome: string; modeloId: number | null}>>([])
const publicationId = ref('')
let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(search, value => {
  clearTimeout(searchTimer)
  if (!value.trim()) { found.value = null; return }
  searchTimer = setTimeout(async () => { try { const matches = await api.get<StudioVariable[]>(`/api/voice/rascunhos/catalogo?term=${encodeURIComponent(value)}`); if (search.value === value) found.value = matches } catch {} }, 250)
})
watch(() => draft.value?.revision, () => { proposal.value = null })
function acceptVoiceUpdate(value: StudioDraft, applied = true) {
  const before = draft.value
  if (!before || before.id !== value.id) return
  accept(value)
  if (!applied || value.revision <= before.revision || JSON.stringify(value.document) === JSON.stringify(before.document)) return
  const change = describeVoiceChange(snapshot(before.document), snapshot(value.document))
  toast(change.message, 'success')
}
let observedDraft: string | undefined
watch(() => draft.value?.document, (current, before) => {
  if (!current || !before || draft.value?.id !== observedDraft) {
    observedDraft = draft.value?.id
    feedback.clear()
    return
  }
  if (JSON.stringify(current) === JSON.stringify(before)) return
  const change = describeVoiceChange(snapshot(before), snapshot(current))
  feedback.show(change.ids, change.message)
})
onMounted(async () => { try { models.value = (await api.get<{data: typeof models.value}>('/api/web/modelos?pageSize=100')).data; publicationHistory.value = await api.get('/api/voice/rascunhos/publicacoes') } catch {} })
onBeforeUnmount(() => clearTimeout(searchTimer))
const label = (item: StudioItem) => item.imported ? item.descricao || String(item.imported.properties.descricao || item.imported.properties.nome || 'Campo importado') : byId.value.get(item.codVariavel || 0)?.nome || item.descricao || 'Campo pendente'
async function guarded(action: () => Promise<unknown>) { try { await action() } catch(e) { error.value = e instanceof Error ? e.message : 'Falha na operação.' } }
async function add(ids: number[], sectionId = selectedSection.value) {
  if (!sectionId) { toast('Selecione uma seção de destino.', 'warning'); return }
  const unique = ids.filter(id => !used.value.has(id))
  if (!unique.length) { toast('Essas medidas já estão no rascunho.', 'info'); return }
  const dependencyIds = new Set<number>()
  function dependencies(id: number, seen = new Set<number>()) { if (seen.has(id)) return; seen.add(id); for (const next of byId.value.get(id)?.dependencias || []) { if (!used.value.has(next) && !unique.includes(next)) dependencyIds.add(next); dependencies(next, seen) } }
  unique.forEach(id => dependencies(id))
  if (unique.length > 1 || dependencyIds.size) {
    const result = await confirm('Incluir medidas?', `${unique.length} selecionadas e ${dependencyIds.size} dependências serão incluídas na seção selecionada.`)
    if (!result.isConfirmed) return
  }
  await send('addMeasures', {sectionId, ids: unique}); selectedMeasures.value = []
}
async function removeItem(item: StudioItem) {
  if (props.guided && !(await confirm('Remover medida?', 'A medida será removida deste modelo.')).isConfirmed) return
  await send('deleteItem', { itemId: item.id })
}
async function drop(section: StudioSection, position: number) {
  const payload = drag.value; endDrag()
  if (!payload) return
  if (payload.ids) { await add(payload.ids, section.id); return }
  if (!payload.itemIds || draft.value?.revision !== payload.revision) return
  const target = { sectionId: section.id, beforeItemId: section.itens[position]?.id ?? null }
  if (payload.itemIds.length === 1) await moveMeasure({ sourceId: payload.itemIds[0]!, ...target })
  else await moveMeasureGroup({ itemIds: payload.itemIds, ...target })
}
async function applyPositions(moves: MeasureMove[]) {
  if (moveDisabled.value || !draft.value) return false
  const revision = draft.value.revision
  await send('applyPositions', { moves })
  return !pending.value && !error.value && draft.value.revision > revision
}
async function moveMeasure(move: MeasureMove) {
  if (!draft.value || moveDisabled.value) return
  const sections = draft.value.document.secoes.map(section => ({ id: section.id, items: section.itens.map(item => item.id) }))
  const position = resolveMeasureMove(sections, move)
  if (position !== null) await send('moveItem', { itemId: move.sourceId, sectionId: move.sectionId, position })
}
async function moveMeasureGroup(move: MeasureGroupMove) {
  const current = draft.value
  if (!current || moveDisabled.value) return
  const sections = [1, 2].flatMap(column => current.document.secoes.filter(section => section.coluna === column))
    .map(section => ({ id: section.id, items: section.itens.map(item => item.id) }))
  if (!canMoveMeasureGroup(sections, move)) return
  await send('moveItems', move)
  if (!pending.value && !error.value && draft.value?.id === current.id && draft.value.revision > current.revision) {
    markedMeasures.value = []
    feedback.show(move.itemIds, `${move.itemIds.length} medidas movidas.`)
  }
}
async function deleteDraft() {
  if (!draft.value) return
  const value = draft.value
  const result = await confirm('Excluir rascunho?', 'Todo o histórico de trabalho deste rascunho será removido. Modelos e publicações serão preservados.')
  if (!result.isConfirmed) return
  await api.del(`/api/voice/rascunhos/${value.id}?revision=${value.revision}&confirm=true`); draft.value = null; await list(archived.value)
}
async function prepare(copy: boolean) {
  if (!draft.value) return
  proposal.value = await api.post(`/api/voice/rascunhos/${draft.value.id}/publicacoes`, {expectedRevision: draft.value.revision, modeloId: copy ? null : draft.value.document.modeloOrigem, nome: draft.value.document.nome})
}
async function publish() {
  if (!draft.value || !proposal.value) return
  publishing.value = true
  try { await api.post(`/api/voice/rascunhos/${draft.value.id}/publicacoes/confirmar`, {proposalId: proposal.value.proposalId}); proposal.value = null; await open(draft.value.id); toast('Modelo publicado.', 'success') }
  catch(e) { error.value = e instanceof Error ? e.message : 'Não foi possível publicar.' }
  finally { publishing.value = false }
}
async function downloadPreview() {
  if (!(await refreshDetails()) || outdated.value || !preview.value) { toast('Confira a revisão e gere novamente o preview antes de baixar.', 'warning'); return false }
  const value = preview.value
  if (value.format === 'txt') downloadText(value.content, 'laudo.txt')
  else if (value.format === 'json') downloadJson(value.content, 'laudo.json')
  else downloadHtml(value.content, 'laudo.html')
  return true
}
async function importImage(event: Event) {
  const input = event.target as HTMLInputElement; const file = input.files?.[0]; input.value = ''
  if (!file || !draft.value) return
  const data = new FormData(); data.append('image', file)
  imageReview.value = await api.postForm(`/api/voice/rascunhos/${draft.value.id}/imagem`, data)
}
async function importLocalOverrides() {
  const model = draft.value?.document.modeloOrigem
  if (!model) return
  // Legacy keys are read only, never removed on import failure.
  const key = `studio-modelos-norm-overrides:v1:${model}`
  const raw = localStorage.getItem(key)
  if (!raw) { toast('Nenhum ajuste local identificado para este modelo.', 'info'); return }
  const values = JSON.parse(raw) as Record<string,string>
  if (!(await confirm('Importar ajustes locais?', `${Object.keys(values).length} ajustes serão copiados. O armazenamento antigo será preservado.`)).isConfirmed) return
  for (const item of draft.value!.document.secoes.flatMap(s => s.itens)) if (item.codVariavel && typeof values[item.codVariavel] === 'string') {
    await send('editItem', {itemId: item.id, normality: values[item.codVariavel]}); if (pending.value) break
  }
}
function moveBank(event: PointerEvent) {
  const element = event.currentTarget as HTMLElement; element.setPointerCapture(event.pointerId)
  const start = {x: event.clientX - bankPosition.x, y: event.clientY - bankPosition.y}
  const move = (e: PointerEvent) => { bankPosition.x = Math.max(0, Math.min(window.innerWidth - 250, e.clientX - start.x)); bankPosition.y = Math.max(0, Math.min(window.innerHeight - 60, e.clientY - start.y)) }
  element.addEventListener('pointermove', move)
  element.addEventListener('pointerup', () => element.removeEventListener('pointermove', move), {once: true})
}
function keyboard(event: KeyboardEvent) {
  if (choices.value||blocked.value) return
  if ((event.target as HTMLElement)?.matches('input,textarea,select,[contenteditable]') || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return
  event.preventDefault(); void send(event.shiftKey ? 'redo' : 'undo', {})
}
function scrollToItem(id?: string) { if (id) document.querySelector(`[data-studio-id='${id}']`)?.scrollIntoView({behavior: 'smooth'}) }
onMounted(() => window.addEventListener('keydown', keyboard))
onBeforeUnmount(() => window.removeEventListener('keydown', keyboard))
const chatFields=computed(()=>draft.value?.document.secoes.flatMap(section=>section.itens.map((item,position)=>{
  const variable=byId.value.get(item.codVariavel || 0)
  const seed=normalitySeed(item,variable)
  return {
    id:item.id,name:label(item),section:section.nome,sectionId:section.id,position,graph:item.exibirGrafico,
    imported:!!item.imported,precision:String(item.imported?.properties.casasDecimais ?? ''),
    unit:String(item.imported?.properties.medida || variable?.unidade || ''),
    summary:normalitySummary(item,variable),rows:seed.rows,
    complex:!!(seed.blocked || seed.comment || new Set(seed.rows.map(r=>r.sexo)).size!==seed.rows.length || seed.rows.some(r=>r.classe || !['A','M','F'].includes(r.sexo))),
    formula:variable?.formula || String(item.imported?.properties.formula || item.imported?.properties.funcao || ''),
    dependencies:variable?.dependencias?.map(code=>byId.value.get(code)?.nome || String(code))
  }
})) ?? [])
const chatArchive=computed(()=>{
  const path='/api/studio/assistente/'+draft.value?.id
  return {
    load:()=>api.get<{version:string;threads:Thread[]}>(path),
    save:(version:string,threads:Thread[])=>api.post<{version:string}>(path,{version,threads})
  }
})
async function prepareChat(instruction:string,itemId?:string,previous?:string){
  const result=await api.post<{commands:ChatCommand[];answer:string}>('/api/studio/assistente/'+draft.value!.id+'/proposta',
    {instruction,itemId,previous,revision:draft.value!.revision})
  return result
}
async function executeChat(command:ChatCommand){
  const before=draft.value!
  if(voiceActive.value || busy.value || pending.value || before.archived) throw Error('Conclua a edição em andamento.')
  await send(command.type,command.payload)
  if(draft.value?.id!==before.id || draft.value.revision<=before.revision)
    throw Error(error.value || 'Confira as dependências e o estado do rascunho.')
  if(typeof command.payload.itemId==='string') feedback.show([command.payload.itemId],'Alteração aplicada.')
}
provide('studioLinkedMove',(text:string,revision:number):LinkedMove=>{
  const id=draft.value?.id
  if(!id || draft.value?.revision!==revision) throw Error('Reabra o impresso pela revisão atual do modelo.')
  const move=localMove(text,chatFields.value)
  if(!move) throw Error('Use “Mova X abaixo de Y no modelo e na impressão”.')
  let expected=revision
  return {
    summary:'Modelo · '+move.description,
    async apply(action){
      if(draft.value?.id!==id || draft.value.revision!==expected)
        throw Error('O modelo mudou. Confira o histórico antes de continuar.')
      const command=action==='move'
        ? {type:'moveItem',payload:{itemId:move.item.id,sectionId:move.target.sectionId,position:move.position}}
        : {type:action,payload:{}}
      await executeChat(command)
      expected=draft.value.revision
    }
  }
})
function chatDetail(id:string){
  const section=draft.value?.document.secoes.find(s=>s.itens.some(item=>item.id===id))
  if(section) openNormality(section.itens.find(item=>item.id===id)!,section.nome)
}
</script>

<template>
  <div class="space-y-4" :class="{'guided-editor':guided}">
    <StudioNormalityTarget v-if="normalSpeech" :instruction="normalSpeech" :items="normalTargets" :selected="selectedItem" @choose="chooseNormalTarget" @close="normalSpeech=''" />
    <StudioNormalityEditor v-if="normalEdit && normalEdit.draftId===draft?.id" :catalog="catalog" :name="label(normalEdit.item)" :section="normalEdit.section" :unit="byId.get(normalEdit.item.codVariavel || 0)?.unidade || String(normalEdit.item.imported?.properties.medida || '')" :item="normalEdit.item" :summary="normalitySummary(normalEdit.item, byId.get(normalEdit.item.codVariavel || 0))" :current="normalEdit.item.normality" :variable="byId.get(normalEdit.item.codVariavel || 0)" :imported="!!draft?.document.importedJson" :stale="draft?.revision!==normalEdit.revision" :busy="busy" :error="error" :suggestion="normalEdit.instruction" @close="normalEdit=null" @apply="applyNormality" />
    <StudioDependencyNotice :block="blocked" @close="blocked=null" @locate="locateDependents" />
    <StudioMeasureChoice v-if="draft && choices" :token="choices.token" :candidates="choices.candidates" :sections="draft.document.secoes" :section="choiceSection" :busy="choiceBusy" :error="choiceError" :stale="choiceStale" :retry-code="choiceCode" @section="choiceSection=$event" @choose="resolveChoice" @cancel="cancelChoice" />
    <StudioVoiceStart v-if="guided && (!draft || sourceOpen)" v-model="source" :disabled="voiceActive || busy || !!pending"
      :can-cancel="!!draft" @cancel="returnToModel">
      <StudioJsonImport v-if="source === 'json'" destination="integrated" :disabled="voiceActive || busy || !!pending"
        @confirmed="result => { if (result.draft) { accept(result.draft); list() } }" />
      <label v-else-if="source === 'image'" class="block text-sm">
        Selecione uma imagem do modelo
        <input type="file" accept="image/png,image/jpeg,image/webp" :disabled="busy || voiceActive || !!pending" @change="guarded(() => startImage($event))">
      </label>
      <div v-else class="flex flex-wrap items-end gap-3">
        <label v-if="source === 'new'" class="text-sm">Nome do modelo<input v-model="newName" class="field mt-1 block" maxlength="120"></label>
        <label v-else class="text-sm">Modelo cadastrado<select v-model="modelId" class="field mt-1 block"><option :value="null">Selecione um modelo</option><option v-for="m in models" :key="m.codModelo" :value="m.codModelo">{{ m.nome }}</option></select></label>
        <StudioDsButton :disabled="voiceActive || busy || !!pending || (source === 'open' && !modelId)"
          @click="guarded(() => create(source === 'new' ? newName : (models.find(model => model.codModelo === modelId)?.nome || newName), source === 'open' ? modelId : null))">{{ source === 'new' ? 'Começar' : 'Abrir' }}</StudioDsButton>
      </div>
      <template #resume>
        <section v-if="entries.length && !archived" class="mt-6 border-t border-ds-divider pt-4">
          <h2 class="mb-2 font-semibold">Continuar de onde parou</h2>
          <label class="mb-3 block text-sm">Buscar trabalhos
            <input v-model="resumeSearch" type="search" class="field block w-full" placeholder="Nome do modelo ou rascunho">
          </label>
          <p v-if="!resumeGroups.length">Nenhum trabalho encontrado.</p>
          <ul class="space-y-2">
            <li v-for="group in resumeGroups.slice(0,resumeLimit)" :key="group.key" class="rounded-lg border border-ds-divider px-3 py-2">
              <h3 class="font-medium">{{ group.name }} <span v-if="group.kind" class="text-xs text-ds-text-secondary">· {{ group.kind }}</span></h3>
              <ul>
                <li v-for="entry in group.drafts.slice(0, expandedGroups.has(group.key) ? undefined : 1)" :key="entry.id" class="flex flex-wrap items-center justify-between gap-2 py-1">
                  <div><span v-if="entry.document.nome!==group.name" class="block text-sm">{{ entry.document.nome }}</span><time :datetime="entry.updatedAt" class="text-xs text-ds-text-secondary">{{ new Date(entry.updatedAt).toLocaleString('pt-BR') }}</time></div>
                  <StudioDsButton variant="secondary" :disabled="voiceActive || busy || !!pending" :aria-label="`Retomar ${entry.document.nome}`"
                    @click="guarded(async () => { await open(entry.id); if (draft?.id === entry.id) returnToModel() })">Retomar</StudioDsButton>
                </li>
              </ul>
              <StudioDsButton v-if="group.drafts.length>1" variant="ghost" :aria-expanded="expandedGroups.has(group.key)"
                @click="expandedGroups.has(group.key) ? expandedGroups.delete(group.key) : expandedGroups.add(group.key)">
                {{ expandedGroups.has(group.key) ? 'Recolher rascunhos' : 'Ver outros rascunhos (' + (group.drafts.length-1) + ')' }}
              </StudioDsButton>
            </li>
          </ul>
          <StudioDsButton v-if="resumeGroups.length>resumeLimit" variant="secondary" class="mt-3" @click="resumeLimit+=5">Mostrar mais</StudioDsButton>
        </section>
        <details class="mt-4 text-sm">
          <summary>Opções avançadas</summary>
          <label class="mt-2 block"><input v-model="archived" type="checkbox" @change="guarded(() => list(archived))"> Mostrar arquivados</label>
          <select v-if="archived && entries.length" class="field mt-2" aria-label="Trabalho arquivado" :disabled="voiceActive || busy || !!pending"
            @change="guarded(() => open(($event.target as HTMLSelectElement).value))"><option value="" disabled selected>Selecione um trabalho arquivado</option><option v-for="entry in entries" :key="entry.id" :value="entry.id">{{ entry.document.nome }}</option></select>
          <StudioDsButton v-if="voiceSession.sessionId" variant="secondary" :disabled="voiceActive || busy || !!pending"
            @click="guarded(() => create(newName, null, voiceSession.sessionId!))">Importar sessão de voz aberta</StudioDsButton>
          <div v-if="publicationHistory.length" class="mt-2 flex flex-wrap gap-2">
            <select v-model="publicationId" class="field" aria-label="Publicação preservada"><option value="">Selecione uma publicação</option><option v-for="publication in publicationHistory" :key="publication.id" :value="publication.id">{{ publication.nome }}</option></select>
            <StudioDsButton variant="secondary" :disabled="!publicationId || voiceActive || busy || !!pending"
              @click="guarded(async () => { accept(await api.post('/api/voice/rascunhos', { nome: newName, publicacaoId: publicationId })); await list() })">Abrir publicação</StudioDsButton>
          </div>
          <slot name="advanced" :disabled="voiceActive || busy || !!pending" />
        </details>
      </template>
    </StudioVoiceStart>
    <StudioDsCard v-if="!guided" title="Studio integrado · rascunhos privados">
      <StudioJsonImport destination="integrated" :disabled="voiceActive || busy || !!pending"
        @confirmed="result => { if (result.draft) { accept(result.draft); list() } }" />
      <div class="flex flex-wrap gap-2">
        <input v-model="newName" aria-label="Nome do novo rascunho" class="field" maxlength="120">
        <select v-model="modelId" class="field" aria-label="Modelo de origem"><option :value="null">Selecione um modelo</option><option v-for="m in models" :key="m.codModelo" :value="m.codModelo">{{ m.nome }}</option></select>
        <StudioDsButton :disabled="voiceActive || busy || !!pending" @click="guarded(() => create(newName, modelId))">Criar rascunho</StudioDsButton>
        <StudioDsButton v-if="voiceSession.sessionId" variant="secondary" :disabled="voiceActive || busy || !!pending" @click="guarded(() => create(newName, null, voiceSession.sessionId!))">Importar sessão de voz aberta</StudioDsButton>
      </div>
      <label class="mt-4 block font-semibold">Continuar um trabalho</label>
      <select :value="draft?.id || ''" aria-label="Continuar um trabalho" class="field mt-2 w-full" :disabled="voiceActive || busy || !!pending" @change="guarded(() => open(($event.target as HTMLSelectElement).value))">
        <option value="" disabled>Escolha um trabalho salvo</option><option v-for="d in entries" :key="d.id" :value="d.id">{{ d.document.nome }} · {{ new Date(d.updatedAt).toLocaleString('pt-BR') }}</option>
      </select>
      <details class="mt-3 text-sm"><summary>Outras opções</summary><label class="mt-3 block"><input v-model="archived" type="checkbox" @change="guarded(() => list(archived))"> Mostrar arquivados</label>
      <div v-if="publicationHistory.length" class="mt-3 flex flex-wrap gap-2"><select v-model="publicationId" class="field"><option value="">Versões publicadas preservadas</option><option v-for="p in publicationHistory" :key="p.id" :value="p.id">{{ p.nome }} · {{ p.id.slice(0,8) }}</option></select><button class="action" :disabled="!publicationId || voiceActive || busy || !!pending" @click="guarded(async () => {accept(await api.post('/api/voice/rascunhos', {nome: newName, publicacaoId: publicationId})); await list()})">Abrir publicação como novo rascunho</button></div>
      </details>
    </StudioDsCard>
    <p v-if="error" role="alert" class="text-ds-danger">{{ error }}</p>
    <div v-if="pending" class="rounded border border-amber-500 p-3 text-sm">
      Comando pendente: {{ pending.type }}. O estado exibido é o último confirmado.
      <button class="action" :disabled="busy" @click="reconcile(true)">Consultar resultado e tentar novamente</button>
      <button class="action" :disabled="busy" @click="discardPending">Conferir estado e descartar tentativa</button>
    </div>
    <div v-if="draft" v-show="!guided || !sourceOpen" :class="guided ? 'voice-workspace' : 'space-y-4'">
      <StudioChat :key="'chat-'+draft.id" :title="draft.document.nome" :archive="chatArchive" :revision="draft.revision" :visible="!sourceOpen"
        :fields="chatFields" :selected="selectedItem" :history="history" :prepare="prepareChat" :execute="executeChat"
        :disabled="voiceActive || busy || !!pending || !!choices || !!normalEdit || draft.archived"
        @locate="id=>{selectedItem=id;scrollToItem(id)}" @advanced="chatDetail"/>
      <StudioVoiceWorkspaceHeader v-if="guided" :key="draft.id" ref="workspaceHeader" :title="draft.document.nome"
        :storage-status="sync" :imported="!!draft.document.importedJson" :phase="phase"
        :open-disabled="voiceActive || busy || !!pending || !!choices"
        :disabled="voiceActive || busy || !!pending || !!choices || (!draft.document.importedJson && problems.length > 0)"
        :download="downloadModel" @open="sourceOpen = true">
        <template #actions>
          <StudioMrdEntry :load="loadMrd" :disabled="voiceActive || busy || !!pending || !!choices || (!draft.document.importedJson && problems.length > 0)" />
          <StudioDsButton v-if="!draft.document.importedJson" variant="secondary"
            :disabled="voiceActive || busy || !!pending || !!choices || problems.length > 0"
            @click="guarded(() => prepare(!draft!.document.modeloOrigem))">Salvar modelo</StudioDsButton>
        </template>
      </StudioVoiceWorkspaceHeader>
      <StudioDsCard v-if="!guided" :title="draft.document.nome">
        <p role="status" class="mb-3 text-sm">{{ sync }} · revisão {{ draft.revision }}</p>
        <div class="flex flex-wrap gap-2">
          <input :value="draft.document.nome" class="field" aria-label="Nome do rascunho" :disabled="busy || !!pending" @change="send('rename', {name: ($event.target as HTMLInputElement).value})">
          <button class="action" :disabled="busy || !!pending" @click="send('undo', {})">Desfazer</button><button class="action" :disabled="busy || !!pending" @click="send('redo', {})">Refazer</button>
          <button class="action" @click="bank = !bank">Banco de medidas</button>
          <button class="action" :disabled="voiceActive || busy || !!pending" @click="send(draft.archived ? 'unarchive' : 'archive', {}).then(() => list(archived))">{{ draft.archived ? 'Desarquivar' : 'Arquivar' }}</button>
          <button class="action" :disabled="voiceActive || busy || !!pending" @click="guarded(deleteDraft)">Excluir rascunho e histórico</button>
          <button v-if="draft.document.modeloOrigem" class="action" :disabled="busy || !!pending" @click="guarded(importLocalOverrides)">Importar normalidades locais</button>
        </div>
        <label class="mt-3 block text-sm"><input v-model="enableVoice" type="checkbox" :disabled="voiceActive"> Editar este rascunho por voz</label>
        <StudioRealtimeVoicePanel :confirm-positions="confirmGesturePositions" v-if="enableVoice" :key="draft.id" :draft-id="draft.id" :context="context" @active="voiceActive = $event" @mutating="voiceMutating = $event" @updated="acceptVoiceUpdate" @choice="receiveChoice" @blocked="blocked=$event" />
      </StudioDsCard>
      <aside v-if="guided" class="voice-workspace-assistant space-y-4 rounded-xl border border-ds-divider bg-ds-surface-elevated p-3" aria-label="Assistente de voz">
        <StudioGestureControls ref="gestureControls" :apply-positions="applyPositions" v-if="gesturesEnabled && !sourceOpen" :key="draft.id" :model="gestureModel" :revision="draft.revision" :suspended="gesturesSuspended" :pinch-suspended="voiceMutating || (voiceMode === 'steps' && voiceActive)" @select="selectByGesture" />
        <StudioRealtimeVoicePanel :confirm-positions="confirmGesturePositions" v-if="voiceMode==='continuous'" @normality="requestNormality" ref="voicePanel" :key="draft.id" friendly :draft-id="draft.id" :context="context" :catalog="catalog" :section-name="sectionLabel" :item-name="normalTargets.find(item => item.id === selectedItem)?.name" :audio-suspended="busy || !!pending || !!normalEdit || !!normalSpeech" :awaiting-choice="!!choices" @active="value => { voiceActive = value; if (value) editing() }" @mutating="voiceMutating = $event" @updated="acceptVoiceUpdate" @choice="receiveChoice" @blocked="blocked=$event" @fallback="switchVoice('steps')" />
        <StudioDraftVoiceSteps :confirm-positions="confirmGesturePositions" v-else :normalities="normalities" @normality="requestNormality" ref="stepPanel" :key="draft.id" :draft="draft" :selection="context" :disabled="busy || !!pending || !!choices || !!normalEdit || !!normalSpeech || sourceOpen || draft.archived" @choice="receiveChoice" @editing="editing" @updated="acceptVoiceUpdate" @blocked="blocked=$event" @active="voiceActive=$event" />
        <div class="rounded-xl border border-ds-divider p-4 text-sm"><p>Seção selecionada: <strong>{{ sectionLabel||'selecione uma seção no modelo' }}</strong></p><div class="mt-2 flex flex-wrap gap-2"><button class="action" :disabled="busy||!!pending||!!choices" @click="send('undo',{})">Desfazer</button><button class="action" :disabled="busy||!!pending||!!choices" @click="send('redo',{})">Refazer</button></div><p v-if="lastBlocked" role="status" class="mt-2 text-amber-500">{{ lastBlocked }}</p></div>
        <details class="rounded-xl border border-ds-divider p-4 text-sm"><summary>Opções avançadas</summary><p v-if="realtimeAvailable" class="mt-2">Na conversação contínua, as alterações são aplicadas durante a fala. Sugestões ainda exigem sua confirmação.</p><div class="mt-3 space-y-2"><button v-if="realtimeAvailable!==false" class="action" :aria-pressed="voiceMode==='continuous'" @click="switchVoice('continuous')">Conversação contínua</button><button class="action" :aria-pressed="voiceMode==='steps'" @click="switchVoice('steps')">Gravação por etapas</button><label class="block">Nome do modelo<input :value="draft.document.nome" class="field w-full" :disabled="busy||!!pending" @change="send('rename',{name:($event.target as HTMLInputElement).value})"></label><button v-if="!draft.document.importedJson&&draft.document.modeloOrigem" class="action" :disabled="busy||!!pending||problems.length>0" @click="guarded(()=>prepare(true))">Salvar como cópia</button><button class="action" :disabled="voiceActive||busy||!!pending" @click="send(draft!.archived?'unarchive':'archive',{}).then(()=>list(archived))">{{ draft.archived?'Desarquivar':'Arquivar' }}</button><button class="action" :disabled="voiceActive||busy||!!pending" @click="guarded(deleteDraft)">Excluir trabalho e histórico</button></div><slot name="advanced" :disabled="voiceActive || busy || !!pending || !!choices" /></details>
        <section v-if="recent.length && voiceMode !== 'continuous'" class="rounded-xl border border-ds-divider p-3 text-sm" aria-label="Últimas alterações">
          <h2 class="mb-2 font-semibold">Últimas alterações</h2>
          <ul class="space-y-2"><li v-for="entry in recent" :key="entry.revision">{{ entry.description }}</li></ul>
        </section>
        <details class="rounded-xl border border-ds-divider p-4 text-sm"><summary>Transcrição completa</summary><p v-for="(entry,n) in voiceSession.transcriptHistory" :key="n" class="mt-2">{{ entry.transcript }}</p><p v-if="!voiceSession.transcriptHistory.length" class="mt-2">Nenhuma fala registrada nesta sessão.</p></details>
      </aside>
      <div ref="gestureModel" :class="guided?'voice-workspace-model space-y-4 rounded-xl border border-ds-divider bg-ds-surface-elevated p-3':'space-y-4'">
      <div v-if="guided" class="flex flex-wrap items-center justify-between gap-2"><h2 class="text-lg font-semibold">Seu modelo</h2><button class="action" @click="bank=!bank">Adicionar medida</button></div>
      <StudioMeasureGroupControls v-model="groupMoveActive" :count="markedMeasures.length" :disabled="moveDisabled" @clear="markedMeasures = []" />
      <div class="flex flex-wrap gap-2"><input v-model="sectionName" class="field" aria-label="Nome da nova seção"><button v-for="col in [1,2]" :key="col" class="action" :disabled="busy || !!pending || draft.archived" @click="send('createSection', {name: sectionName, column: col})">Criar seção na coluna {{ col }}</button></div>
      <div v-if="guided" class="flex gap-2 lg:hidden"><button v-for="col in [1,2]" :key="col" class="action" :aria-pressed="mobileColumn===col" @click="mobileColumn=col">Coluna {{ col }}</button></div>
      <div v-if="lastChange" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ds-divider px-3 py-2">
        <p role="status" class="text-sm">{{ lastChange }}</p>
        <button class="action" :disabled="busy || !!pending || !!choices || draft.archived" @click="send('undo', {})">Desfazer última alteração</button>
      </div>
      <div class="grid gap-4 lg:grid-cols-2">
        <div v-for="column in [1,2]" :key="column" class="min-h-32 rounded border border-ds-divider p-3" :class="{'voice-hidden-column':guided&&mobileColumn!==column}" @dragover.prevent @drop.prevent="drag?.sectionId && send('editSection', {sectionId: drag.sectionId, name: draft.document.secoes.find(s => s.id === drag?.sectionId)?.nome, column, position: draft.document.secoes.length}).then(() => drag = null)">
          <h3 class="mb-3">{{ column === 1 ? 'Coluna esquerda' : 'Coluna direita' }}</h3>
          <section v-for="section in draft.document.secoes.filter(s => s.coluna === column)" :key="section.id" :data-studio-id="section.id" tabindex="0" :aria-label="`Seção ${section.nome}`" @keydown.enter.self="selectedSection=section.id" class="mb-3 rounded border p-3" :class="[selectedSection === section.id ? 'studio-selected-section' : 'border-ds-divider', { 'ring-1 ring-blue-500': highlight.includes(section.id) }]" @click="selectedSection = section.id">
            <header :draggable="!busy && !pending && !draft.archived" @dragend="endDrag" class="mb-2 flex flex-wrap items-center gap-2" @dragstart.stop="drag = {sectionId: section.id}">
              <i class="bi bi-grip-vertical text-ds-muted" aria-hidden="true" /><strong :data-gesture-select="section.id" class="flex-1">{{ section.nome }}</strong><StudioActionMenu :label="`Ações da seção ${section.nome}`" :disabled="busy || !!pending || draft.archived"><button class="action" @click.stop="editingSection = JSON.parse(JSON.stringify(section))">Renomear ou mover</button>
              <button class="action" :disabled="busy || !!pending" @click.stop="confirm('Esvaziar seção?', 'As medidas serão removidas apenas do rascunho.').then(r => r.isConfirmed && send('clearSection', {sectionId: section.id}))">Esvaziar</button>
              <button class="action" :disabled="busy || !!pending" @click.stop="confirm('Excluir seção?', 'Os campos desta seção sairão do rascunho.').then(r => r.isConfirmed && send('deleteSection', {sectionId: section.id}))">Excluir</button></StudioActionMenu>
            </header>
            <div v-for="(item, index) in section.itens" :key="item.id" :data-gesture-unit="item.imported?.properties.medida ?? byId.get(item.codVariavel || 0)?.unidade" :data-gesture-label="label(item)" :data-studio-id="item.id" :data-gesture-select="section.id" :data-gesture-select-item="item.id" :data-gesture-item="item.id" :data-gesture-section="section.id" :data-gesture-next="section.itens[index + 1]?.id" tabindex="-1" :draggable="!moveDisabled" @dragend="endDrag" class="mb-2 flex flex-wrap items-center gap-2 rounded bg-ds-surface px-3 py-2 text-sm" :class="{'ring-1 ring-blue-500': highlight.includes(item.id) || selectedItem === item.id || markedMeasures.includes(item.id), 'studio-drop-before': dropTarget === section.id + ':' + index, 'border border-amber-500': !item.codVariavel}" @dragstart.stop="startMeasureDrag($event, item.id)" @dragover.stop.prevent="markDrop(section, index)" @dragleave.self="dropTarget = null" @drop.stop.prevent="drop(section, index)" @click.stop="selectedSection = section.id; selectedItem = item.id">
              <input v-if="groupMoveActive" v-model="markedMeasures" type="checkbox" :value="item.id" :disabled="moveDisabled" :aria-label="`Marcar ${label(item)} para mover em grupo`" @click.stop>
              <i class="bi bi-grip-vertical text-ds-muted" aria-hidden="true" /><span class="flex-1">{{ label(item) }}</span><small class="ml-2"><span v-if="!guided">{{ item.imported?.properties.nome ?? byId.get(item.codVariavel || 0)?.sigla }} </span>{{ item.imported?.properties.medida ?? byId.get(item.codVariavel || 0)?.unidade }}</small>
              <span v-if="guided && selectedItem === item.id" class="inline-flex items-center gap-1 rounded-full border border-current px-2 py-0.5 text-xs font-semibold text-ds-primary-accent"><i class="bi bi-check-lg" aria-hidden="true" />Selecionada</span>
              <div v-if="guided && normalities" class="flex basis-full flex-wrap items-center gap-2">
                <StudioDsButton variant="secondary" draggable="true" @dragstart.stop.prevent :disabled="busy || !!pending || draft.archived" @click.stop="openNormality(item,section.nome)">Editar normalidade</StudioDsButton>
                <span class="text-xs text-ds-text-secondary">{{ normalityOrigin(item,byId.get(item.codVariavel || 0)) }}</span>
              </div>
              <small v-if="item.imported&&!guided" class="ml-2">{{ item.imported.properties.funcao || item.imported.properties.formula ? 'ƒ' : '' }} Configuração do arquivo {{ item.exibirGrafico ? 'Gráfico' : '' }}</small>
              <small v-else-if="!guided" class="ml-2">{{ byId.get(item.codVariavel || 0)?.formula ? 'ƒ' : '' }} {{ item.normalidadeOverride != null ? 'Normalidade personalizada' : byId.get(item.codVariavel || 0)?.normalidade ? 'Normalidade do banco' : '' }} {{ item.exibirGrafico ? 'Gráfico' : '' }}</small>
              <StudioActionMenu :label="`Ações de ${label(item)}`" :disabled="busy || !!pending || draft.archived"><button class="action" @click.stop="editingItem = JSON.parse(JSON.stringify(item))">Detalhes, ajustes e movimento</button>
              <button class="action" :disabled="busy || !!pending" :aria-label="`Remover ${label(item)}`" @click.stop="removeItem(item)">Remover</button></StudioActionMenu>
            </div>
            <div :data-gesture-section="section.id" class="rounded border border-dashed border-ds-divider p-3 text-sm" :class="{ 'studio-drop-end': dropTarget === section.id + ':' + section.itens.length }" @dragover.stop.prevent="markDrop(section, section.itens.length)" @dragleave.self="dropTarget = null" @drop.stop.prevent="drop(section, section.itens.length)">Solte medidas aqui ou selecione esta seção e use o banco de medidas.</div>
          </section>
        </div>
      </div>
      </div>
      <details :open="!guided||reviewOpen" :class="{'voice-workspace-review':guided}"><summary v-if="guided" class="cursor-pointer rounded border border-ds-divider p-3">Revisão, prévia e detalhes do modelo</summary>
      <StudioDsCard title="Revisão e exportação">
        <p v-if="draft.document.importedJson" class="mb-3 text-sm">JSON importado: somente download JSON completo e rascunho. Publicação, TXT, HTML e mesclagem por imagem estão desabilitados para preservar todos os componentes.</p>
        <details v-if="draft.document.importedJson" :open="preservedOpen" data-preserved-components class="my-3"><summary>Componentes preservados (somente leitura)</summary><pre class="max-h-64 overflow-auto whitespace-pre-wrap text-xs">{{ JSON.stringify(draft.document.importedJson.components, null, 2) }}</pre></details>
        <ul><li v-for="(problem, n) in problems" :key="n"><button class="text-amber-500" @click="scrollToItem(problem.itemId)">{{ problem.message }}</button></li></ul>
        <div class="mt-3 flex flex-wrap gap-2">
          <StudioMrdEntry v-if="!guided" :load="loadMrd" :disabled="voiceActive || busy || !!pending || !!choices || (!draft.document.importedJson && problems.length > 0)" />
          <button v-for="format in guided ? [] : draft.document.importedJson ? ['json'] : ['txt','json','html']" :key="format" class="action" :disabled="busy || !!pending || (!draft.document.importedJson && problems.length > 0)" @click="generate(format)">Gerar {{ format.toUpperCase() }}</button>
          <button v-if="!guided && !draft.document.importedJson" class="action" :disabled="busy || !!pending || problems.length > 0" @click="guarded(() => prepare(true))">Salvar como novo modelo</button>
          <button v-if="!guided && !draft.document.importedJson&&draft.document.modeloOrigem" class="action" :disabled="busy || !!pending || problems.length > 0" @click="guarded(() => prepare(false))">Atualizar modelo original</button>
          <label v-if="!draft.document.importedJson" class="action">Importar imagem <input type="file" accept="image/png,image/jpeg,image/webp" :disabled="busy || !!pending" @change="guarded(() => importImage($event))"></label>
        </div>
        <div v-if="preview" class="mt-3"><p>Revisão {{ preview.revision }} <span v-if="outdated" class="text-amber-500">— Preview desatualizado: gere novamente</span></p><StudioModoTextoPreview v-if="preview.format === 'txt'" :text="preview.content"/><StudioHtmlPreviewFrame v-else-if="preview.format === 'html'" :html="preview.content"/><pre v-else class="max-h-64 overflow-auto text-xs">{{ preview.content }}</pre>
          <button class="action" :disabled="outdated || busy" @click="downloadPreview">Baixar exatamente esta geração</button>
        </div>
      </StudioDsCard>
      </details>
      <details :open="!guided" :class="{'voice-workspace-history':guided}"><summary v-if="guided" class="cursor-pointer rounded border border-ds-divider p-3">Histórico e versões anteriores</summary>
      <StudioDsCard title="Histórico de ações e versões">
        <select v-model="selectedVersion" class="field"><option :value="null">Comparar uma versão</option><option v-for="h in history" :key="h.revision" :value="h.revision">{{ h.revision }} · {{ h.description }} · {{ h.source }}</option></select>
        <div v-if="compared" class="mt-2"><p>{{ compared.document.secoes.length }} seções na revisão {{ compared.revision }}; {{ draft.document.secoes.length }} na atual. Metadados são consultados no banco atual.</p><div class="grid gap-3 lg:grid-cols-2"><pre class="max-h-64 overflow-auto text-xs">{{ JSON.stringify(compared.document, null, 2) }}</pre><pre class="max-h-64 overflow-auto text-xs">{{ JSON.stringify(draft.document, null, 2) }}</pre></div><button class="action" :disabled="busy || !!pending" @click="confirm('Restaurar esta versão?', 'A restauração cria outra revisão e preserva o histórico.').then(r => r.isConfirmed && send('restore', {revision: compared!.revision}))">Restaurar como nova revisão</button></div>
        <ol class="mt-3 text-sm"><li v-for="h in [...history].reverse()" :key="h.revision">{{ h.revision }} · {{ h.description }} · {{ h.source }} · {{ new Date(h.createdAt).toLocaleString('pt-BR') }}</li></ol>
      </StudioDsCard>
      </details>
    </div>
    <Teleport to="body">
      <aside v-if="bank && draft" class="fixed z-40 w-[min(32rem,95vw)] rounded border border-ds-divider bg-ds-surface-elevated p-4 shadow-xl" :style="{left: `${bankPosition.x}px`, top: `${bankPosition.y}px`}">
        <header class="mb-2 flex cursor-move justify-between" style="touch-action:none" @pointerdown="moveBank"><strong>Banco de medidas</strong><button @pointerdown.stop @click="bank = false">Fechar</button></header>
        <input v-model="search" class="field w-full" placeholder="Nome, sigla, abreviação ou alternativa"><select v-model="group" class="field my-2 w-full"><option value="">Todos os grupos</option><option v-for="g in groups" :key="g">{{ g }}</option></select>
        <div class="max-h-[45vh] overflow-auto"><label v-for="v in visible" :key="v.codVariavel" draggable="true" class="mb-2 block text-sm" @dragstart="drag = {ids: selectedMeasures.includes(v.codVariavel) ? [...selectedMeasures] : [v.codVariavel]}"><input v-model="selectedMeasures" type="checkbox" :value="v.codVariavel" :disabled="used.has(v.codVariavel)"> {{ v.nome }} ({{ v.sigla }}) {{ v.unidade }} <small>{{ v.grupo }} {{ used.has(v.codVariavel) ? '— já incluída' : '' }}</small></label></div>
        <button class="action" :disabled="busy || !!pending" @click="add(selectedMeasures)">Incluir selecionadas na seção selecionada</button><button v-if="group" class="action" :disabled="busy || !!pending" @click="add(visible.map(v => v.codVariavel))">Revisar inclusão do grupo</button>
      </aside>
      <div v-if="editingSection || editingItem || proposal || imageReview" class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div role="dialog" aria-modal="true" aria-label="Revisar alteração do Studio" class="max-h-[90vh] w-full max-w-xl overflow-auto rounded-lg border border-ds-divider bg-ds-surface-elevated p-5 text-ds-text">
          <template v-if="editingSection"><h3>Editar seção</h3><input v-model="editingSection.nome" class="field w-full"><select v-model="editingSection.coluna" class="field"><option :value="1">Esquerda</option><option :value="2">Direita</option></select><div class="mt-3 flex flex-wrap gap-2"><button class="action" @click="send('editSection', {sectionId: editingSection.id, name: editingSection.nome, column: editingSection.coluna, position: 0}).then(() => editingSection = null)">Salvar e mover para o início</button><button class="action" @click="send('editSection', {sectionId: editingSection.id, name: editingSection.nome, column: editingSection.coluna, position: draft!.document.secoes.length}).then(() => editingSection = null)">Salvar e mover para o fim</button><button class="action" @click="editingSection = null">Cancelar</button></div></template>
          <template v-else-if="editingItem">
            <h3>{{ label(editingItem) }}</h3>
            <pre class="my-2 max-h-48 overflow-auto whitespace-pre-wrap text-xs">{{ JSON.stringify(editingItem.imported?.properties || byId.get(editingItem.codVariavel || 0), null, 2) }}</pre>
            <label class="block">Vínculo com o catálogo<select v-model="editingItem.codVariavel" class="field w-full"><option :value="null">Pendente</option><option v-for="v in catalog" :key="v.codVariavel" :value="v.codVariavel">{{ v.nome }} — {{ v.sigla }}</option></select></label>
            <button v-if="draft?.document.importedJson" class="action" @click="send('editItem', {itemId: editingItem.id, codVariavel: editingItem.codVariavel}).then(() => editingItem = null)">Salvar associação (preservar configurações)</button>
            <template v-else>
              <label class="block mt-2"><input v-model="editingItem.exibirGrafico" type="checkbox"> Exibir gráfico</label>
              <label class="block mt-2">Normalidade personalizada (apenas neste modelo)<textarea v-model="editingItem.normalidadeOverride" class="field w-full"/></label>
              <button class="action" @click="editingItem.normalidadeOverride = null">Usar normalidade do banco</button>
              <button class="action" @click="send('editItem', {itemId: editingItem.id, codVariavel: editingItem.codVariavel, chart: editingItem.exibirGrafico, normality: editingItem.normalidadeOverride}).then(() => editingItem = null)">Salvar ajustes</button>
            </template>
            <h4 class="mt-3">Mover para</h4><button v-for="s in draft!.document.secoes" :key="s.id" class="action" @click="send('moveItem', {itemId: editingItem.id, sectionId: s.id, position: 0}).then(() => editingItem = null)">{{ s.nome }} · início</button><button class="action" @click="editingItem = null">Fechar</button>
          </template>
          <template v-else-if="proposal"><h3>Confirmar publicação</h3><p>{{ proposal.nome }} · revisão {{ proposal.revision }} · {{ proposal.sections }} seções · {{ proposal.items }} medidas.</p><p>{{ proposal.modeloId ? 'A composição do modelo de destino será substituída.' : 'Será criado um novo modelo; o original será preservado.' }}</p><button class="action" :disabled="publishing" @click="publish">Confirmar publicação</button><button class="action" :disabled="publishing" @click="proposal = null">Cancelar</button></template>
          <template v-else-if="imageReview"><h3>Revisar estrutura extraída</h3><p>Campos sem associação continuarão pendentes. Nenhuma alteração foi aplicada ainda.</p><ul><li v-for="s in imageReview.sections" :key="s.id">{{ s.nome }}<ul><li v-for="i in s.itens" :key="i.id">{{ i.descricao }} · {{ i.codVariavel ? 'associação encontrada' : 'vínculo pendente' }}</li></ul></li></ul><button class="action" :disabled="imageReview.revision !== draft?.revision" @click="send('importSections', {sections: imageReview.sections}).then(() => imageReview = null)">Aplicar como operação reversível</button><button class="action" @click="imageReview = null">Cancelar</button></template>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.field { border:1px solid var(--color-ds-divider); border-radius:6px; padding:8px; background:var(--color-ds-surface); color:var(--color-ds-text); }
.action { border:1px solid var(--color-ds-divider); border-radius:6px; padding:6px 10px; font-size:.8rem; margin:3px; }
.action:hover:not(:disabled) { background:var(--color-ds-surface-elevated); }
.action:disabled { opacity:.45; cursor:not-allowed; }
</style>
