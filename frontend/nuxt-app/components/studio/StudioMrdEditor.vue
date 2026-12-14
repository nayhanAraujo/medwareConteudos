<script setup lang="ts">
import { reactive, computed, ref, shallowRef, nextTick, onMounted, onBeforeUnmount, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { useStudioSwal } from '../../composables/useStudioSwal'
import { editGrid, fitBelow } from '../../utils/mrdLayout'
import { printableCatalog } from '../../utils/mrdRelative'
import type { LinkedMove } from '../../utils/studioConversation'
import MrdAssistant from './MrdAssistant.vue'
import { elementStyle, cellStyle, gridWidths, gridHeights, changeGrid } from '../../utils/mrdGrid'
import Btn from './DsButton.vue'
import type { MrdField, MrdSource, MrdElement, MrdDocument } from '../../utils/mrdTypes'
import { createMrd, readMrd, writeMrd, checkMrd } from '../../utils/mrdCodec'
import { paginatePreview, repeatedDoctor, printBounds, placeElement, layoutIssues, cloneMrd, downloadName, fitTable, fold, marker, measureProposal, pageLabel, sampleText, suggestMeasures, tableElement, textElement, unknownMrd } from '../../utils/mrdActions'

import { openStandaloneMrd } from '../../utils/openStandaloneMrd'
const props = defineProps<{source:MrdSource; initialDocument?:MrdDocument}>()
const emit = defineEmits<{ close:[]; replace:[value:Awaited<ReturnType<typeof openStandaloneMrd>>] }>()
const { confirm, toast } = useStudioSwal()
const originalSource = cloneMrd(props.source)
const source = reactive(cloneMrd(originalSource))
const modelPicker = ref<HTMLInputElement>()
const linkedModel = ref('')
const catalogError = ref('')
const loadingCatalog = ref(false)
async function associate(event:Event) {
  const input=event.target as HTMLInputElement
  const file=input.files?.[0]
  input.value=''
  if(!file) return
  loadingCatalog.value=true
  catalogError.value=''
  try {
    source.fields=await printableCatalog(file,originalSource)
    linkedModel.value=file.name
    variableTab.value=2
    query.value=''
  } catch(error) {
    catalogError.value=error instanceof Error && !(error instanceof SyntaxError) ? error.message : 'Modelo inválido.'
  } finally { loadingCatalog.value=false }
}
const destination=ref(source.destinations?.length===1 ? source.destinations[0] : '')
const needsDestination=computed(()=>!!source.destinations?.length && !destination.value)
const stale = computed(() => JSON.stringify(props.source) !== JSON.stringify(originalSource))
const doc = ref<MrdDocument>(props.initialDocument ?? createMrd(source))
const pageIndex = ref(0)
function firstPage() {
  const pages = doc.value.pages
  const body = pages.findIndex(p => p.number>0 && p.elements.some(e => e.kind === 'memo'))
  pageIndex.value = body >= 0 ? body : Math.max(0,pages.findIndex(p => p.number > 0))
}
firstPage()
const sheetIndex = ref(pageIndex.value)
const bodyPage = computed(() => doc.value.pages[sheetIndex.value]!)
const page = computed(() => doc.value.pages[pageIndex.value]!)
const bounds=computed(()=>printBounds(doc.value,page.value))
const guide=computed(()=>({left:bounds.value.left+'px',top:bounds.value.top+'px',width:(bounds.value.right-bounds.value.left)+'px',height:(bounds.value.bottom-bounds.value.top)+'px'}))
const index = ref(-1)
const item = computed(() => page.value.elements[index.value])
const editable = computed(() => item.value && item.value.kind !== 'other')
const row = ref(0), col = ref(0)
const preview = ref(false), panel = ref(''), query = ref('')
const zoom = ref(0), available = ref(750)
const availableHeight = ref(800)
const tab = ref<'assistant'|'properties'>('assistant')
const scale = computed(() => {
  if (zoom.value > 0) return zoom.value
  const fitWidth = (available.value - 36) / doc.value.width
  const fitHeight = (availableHeight.value - 60) / doc.value.height
  return Math.max(.1, Math.min(1, fitWidth, zoom.value === -1 ? fitHeight : Infinity))
})
const root = ref<HTMLElement>(), stage = ref<HTMLElement>(), file = ref<HTMLInputElement>(), input = ref<HTMLTextAreaElement>()
const baseName = ref(props.initialDocument ? source.name : 'Padrão do Studio')
const saved = shallowRef(JSON.stringify(doc.value))
const dirty = computed(() => dragging.value || saved.value !== JSON.stringify(doc.value))
const unknown = computed(() => unknownMrd(doc.value,source))
const dragging=ref(false)
const problems = computed(() => {
  if (dragging.value) return []
  try { return [...layoutIssues(doc.value),...checkMrd(doc.value,source.target)] }
  catch (err) { return [String(err)] }
})
const variableTab=ref(0)
const variableTabs=['Todas','Sistema','Modelo','Sem vínculo']
const modelFields=computed(()=>source.fields.filter(f=>!f.native && !f.unlinked))
const variableLists=computed(()=>{
  const system=source.fields.filter(f=>f.native)
  const model=modelFields.value
  const unresolved:MrdField[]=unknownMrd(doc.value,{...source,fields:[...system,...model]})
    .filter(name=>name!=='LAUDODESCRITIVO')
    .map(name=>({name,label:name,unlinked:true}))
  return [[...model,...system,...unresolved],system,model,unresolved]
})
const filtered=computed(()=>variableLists.value[variableTab.value]!.filter(f=>
  fold([f.name,f.label,f.group,f.unit].join(' ')).includes(fold(query.value.trim()))))
const sections=computed(()=>{
  if(variableTab.value!==2) return [{id:'all',title:'',fields:filtered.value}]
  const groups=new Map<string,{id:string,title:string,order:number,fields:MrdField[]}>()
  for(const f of filtered.value) {
    const title=f.group || 'Sem seção'
    const id=f.section ?? title
    if(!groups.has(id)) groups.set(id,{id,title,order:f.sectionOrder ?? Infinity,fields:[]})
    groups.get(id)!.fields.push(f)
  }
  return [...groups.values()].sort((a,b)=>a.order-b.order)
})
function switchVariableTab(event:KeyboardEvent) {
  const current=variableTab.value
  const last=variableTabs.length-1
  const keys:Record<string,number>={ArrowRight:(current+1)%(last+1),ArrowLeft:current?current-1:last,Home:0,End:last}
  if(!Object.hasOwn(keys,event.key)) return
  event.preventDefault()
  variableTab.value=keys[event.key]!
  const tabs=event.currentTarget as HTMLElement
  nextTick(()=>tabs.querySelectorAll<HTMLButtonElement>('button')[variableTab.value]?.focus())
}
const candidates = computed(() => suggestMeasures(doc.value,source))
const picking = ref(false), choices = ref<string[]>([])
const selectedFields = computed(() => candidates.value.filter(f => choices.value.includes(f.name)))
const demo = ref(source.body ? sampleText(source.body,source.fields) : 'Texto descritivo de exemplo.\n\nEste espaço recebe o laudo preenchido no exame.')
const demoParts = computed(() => {
  const body = bodyPage.value.elements.find(e => e.kind === 'memo' && (e.variable==='VR_TEXTOLAUDO'||/^Laudo 1\b/.test(e.text)))
  if (!preview.value || !body) return ['']
  const size = (body.size || 10) * 4 / 3
  const chars = Math.max(1,Math.floor(body.width / (size * .56)))
  const lines = Math.max(1,Math.floor(body.height / (size * 1.25)))

  const wrapped = demo.value.slice(0,10000).split('\n').flatMap(s => Array.from({length:Math.max(1,Math.ceil(s.length/chars))}, (_,i) => s.slice(i*chars,(i+1)*chars)))
  const next = continuation.value.elements.find(e=>e.kind==='memo')
  const nextLines = next ? Math.max(1,Math.floor(next.height / (size * 1.25))) : lines
  return paginatePreview(wrapped,lines,nextLines)
})
const continuation = computed(()=>doc.value.pages.find(p=>p.number===0) ?? page.value)
function sheetObjects(part:number) {
  const body = part ? continuation.value : bodyPage.value
  return doc.value.pages.flatMap((region, origin) => {
    if (region !== body && region.number !== -100 && region.number !== -200) return []
    return region.elements.map((element, i) => ({ element, i, origin }))
  })
}

function activate(origin:number, i:number, r=0, c=0) {
  if (preview.value) return
  pageIndex.value=origin
  select(i,r,c)
}

function paperText(text:string, part:number) {
  if (!preview.value) return text.replace(/^<<(VR_[^<>]+)>>$/i,'$1')
  const resolved = text.replace(/<<(VR_PAGINAATUAL|VR_PAGINA)>>/gi,String(part+1))
  return sampleText(resolved,source.fields)
}

function display(e:MrdElement, chunk:string, part:number) {
  if (e.kind === 'memo') {
    if (!preview.value) return e.raw?.data?.texto || e.text || 'Laudo 1'
    if (e.variable==='VR_TEXTOLAUDO' || /^Laudo 1\b/.test(e.text)) return chunk
    return e.variable || 'Memo preservado'
  }
  if (e.kind==='other') return 'Objeto preservado'
  if (e.width < 48 && /^<<VR_PAGINA(ATUAL)?>>$/i.test(e.text)) return String(part+1)
  return paperText(e.text,part)
}

function appearance(e:MrdElement) {
  const position={left:e.x+'px',top:e.y+'px',width:e.width+'px',height:e.height+'px'}
  if (!e.cells) return {...elementStyle(e),...position,...(e.kind==='memo'?{display:'block',textAlign:'left' as const,whiteSpace:'pre-wrap'}:{})}
  const tracks=(values:number[])=>values.map(v=>v+'px').join(' ')
  return {...elementStyle(e),...position,display:'grid',alignItems:'stretch',justifyContent:'start',
    gridTemplateColumns:tracks(gridWidths(e)),gridTemplateRows:tracks(gridHeights(e))}
}

const syncingPrint=ref(false)
type Snapshot = {linked?:LinkedMove;doc:MrdDocument;page:number;sheet:number;index:number;row:number;col:number}
const past = shallowRef<Snapshot[]>([]), future = shallowRef<Snapshot[]>([])
const snapshot = ():Snapshot => ({doc:cloneMrd(doc.value),page:pageIndex.value,sheet:sheetIndex.value,index:index.value,row:row.value,col:col.value})
function record(before:Snapshot) {
  past.value = [...past.value.slice(-24),before]
  future.value = []
}
function select(i=-1,r=0,c=0) {
  index.value=i; row.value=r; col.value=c
}
async function history(redo=false) {
  const from=redo?future:past, to=redo?past:future
  const state=from.value.at(-1)
  if (!state || syncingPrint.value) return
  if(state.linked){
    syncingPrint.value=true
    try { await state.linked.apply(redo?'redo':'undo') }
    catch(e){toast(e instanceof Error?e.message:'Falha na sincronização.','error');return}
    finally{syncingPrint.value=false}
  }
  to.value=[...to.value,{...snapshot(),linked:state.linked}]
  from.value=from.value.slice(0,-1)
  doc.value=state.doc; sheetIndex.value=state.sheet; pageIndex.value=state.page; select(state.index,state.row,state.col)
  picking.value=false
}
function edit(fn:()=>void) {
  const before=snapshot()
  try {
    fn()
    if (repeatedDoctor(doc.value,source).length>repeatedDoctor(before.doc,source).length)
      throw Error('O nome do médico já está no corpo do laudo.')
    if (JSON.stringify(before.doc)!==JSON.stringify(doc.value)) record(before)
  } catch(err) {
    doc.value=before.doc; select(before.index,before.row,before.col)
    toast(err instanceof Error ? err.message : String(err),'error')
  }
}
function set(patch:Partial<MrdElement>) {
  if (!editable.value) return
  edit(()=>{
    const original=item.value!.height
    const e=Object.assign(item.value!,patch)
    if (patch.width || patch.height) fitTable(e)
    if (e.cells && patch.height) fitBelow(doc.value,page.value,e,original)
  })
}
function value(ev:Event) { return (ev.target as HTMLInputElement).value }
const geometry = {x:'X',y:'Y',width:'Largura',height:'Altura'}
function number(ev:Event, key:keyof typeof geometry|'size') {
  const n = Number(value(ev))
  if (value(ev) && Number.isFinite(n) && n >= (key==='x'||key==='y'?0:1)) set({[key]:n})
  ;(ev.target as HTMLInputElement).value=String(item.value?.[key] ?? 10)
}
function add(e:MrdElement) {
  edit(()=>{ placeElement(doc.value,page.value,e); select(page.value.elements.length-1) })
  panel.value=''
}
function insert(kind:string,text='Novo texto') {
  const w=Math.min(620,doc.value.width-96)
  const y = printBounds(doc.value,page.value).top
  if (kind==='table') add(tableElement([['Descrição','Resultado'],['','']],48,y,w))
  else if (kind==='memo') add({...textElement('Laudo 1',48,y,w),kind:'memo',variable:'VR_TEXTOLAUDO',height:Math.max(50,doc.value.height-y-48)})
  else add(textElement(text,48,y,Math.min(w,330)))
}
function remove() {
  if (editable.value && !(item.value?.kind==='memo' && item.value.raw)) edit(()=>{page.value.elements.splice(index.value,1);select()})
}
const cellText = computed(()=>item.value?.cells?.[row.value]?.[col.value] ?? item.value?.text ?? '')
function changeText(text:string) {
  if (item.value?.cells) edit(()=>{item.value!.cells![row.value]![col.value]=text})
  else if(item.value?.kind==='text') set({text})
}
function insertVariable(name:string) {
  if (fold(name)==='VR_MEDICO' && source.fields.some(f=>f.name===name && f.inBody)) {
    toast('O nome do médico já está no corpo do laudo.')
    return
  }
  if (item.value?.kind==='text' || item.value?.cells) {
    changeText(marker(name))
  } else insert('text',marker(name))
}
function focusText(pos?:number) {
  tab.value='properties'
  panel.value='properties'
  nextTick(()=>{
    input.value?.focus()
    if(pos===undefined) input.value?.select()
    else input.value?.setSelectionRange(pos,pos)
  })
}
type GridAction = Parameters<typeof changeGrid>[2]
const gridOptions: {action:GridAction;label:string}[] = [
  {action:'before',label:'Inserir antes'}, {action:'after',label:'Inserir depois'},
  {action:'duplicate',label:'Duplicar'}, {action:'up',label:'Mover antes'},
  {action:'down',label:'Mover depois'}, {action:'remove',label:'Remover'}
]
function resizeTrack(axis:'row'|'col', ev:Event) {
  const e=item.value!
  const rows=axis==='row'
  const size=Number(value(ev))
  if (!Number.isFinite(size)||size<6) return
  edit(()=>{
    const original=e.height
    fitTable(e)
    const sizes=rows?e.heights!:e.widths!
    sizes[rows?row.value:col.value]=size
    e[rows?'height':'width']=sizes.reduce((a,b)=>a+b,0)
    fitBelow(doc.value,page.value,e,original)
  })
}

function modifyGrid(axis:'row'|'col', ev:Event) {
  const menu=ev.target as HTMLSelectElement
  const action=menu.value as GridAction
  menu.value=''
  if(!action || !item.value?.cells) return
  edit(()=>{
    const e=item.value!
    const position=axis==='row'?row:col
    editGrid(doc.value,page.value,e,axis,action,position.value)
    const count=axis==='row'?e.cells!.length:e.cells![0]!.length
    const delta={before:0,after:1,duplicate:1,up:-1,down:1,remove:0}
    position.value=Math.max(0,Math.min(count-1,position.value+delta[action]))
  })
}

async function applyProposal(next:MrdDocument,linked?:LinkedMove) {
  if(syncingPrint.value || stale.value || dragging.value) return
  if(linked){
    const issues=[...checkMrd(next,source.target),...layoutIssues(next)]
    if(issues.length){toast(issues.join(' '),'error');return}
    const before=snapshot()
    syncingPrint.value=true
    try{
      await linked.apply('move')
      record({...before,linked})
      doc.value=cloneMrd(next)
      select()
      panel.value=''
    } catch(e){toast(e instanceof Error?e.message:'Falha ao sincronizar o modelo.','error')}
    finally {syncingPrint.value=false}
    return
  }
  if (stale.value || dragging.value) return
  edit(()=>{
    const problems=[...checkMrd(next,source.target),...layoutIssues(next)]
    if (problems.length) throw Error(problems.join(' '))
    doc.value=cloneMrd(next)
    select()
    picking.value=false
    panel.value=''
  })
}
function propose() {
  choices.value=candidates.value.length>25?[]:candidates.value.map(f=>f.name);picking.value=true; panel.value='elements'
}
function applyTable() {
  edit(()=>{
    measureProposal(doc.value,page.value,selectedFields.value)
    select(page.value.elements.length-1);picking.value=false;panel.value=''
  })
}

let clipboard:MrdElement | undefined
let stopDrag:(()=>void)|undefined
function drag(ev:PointerEvent,origin:number,i:number,resize=false) {
  if (!preview.value && ev.button===0) activate(origin,i)
  if(preview.value || ev.button!==0 || i>=page.value.elements.length) return
  const e=page.value.elements[i]!
  select(i)
  if(e.kind==='other') return
  dragging.value=true
  const before=snapshot(), original=before.doc.pages[pageIndex.value]!.elements[i]!
  const move=(event:PointerEvent)=>{
    if (event.clientX===ev.clientX && event.clientY===ev.clientY) return
    const b=printBounds(doc.value,page.value)
    const dx=Math.round((event.clientX-ev.clientX)/scale.value),dy=Math.round((event.clientY-ev.clientY)/scale.value)
    if(resize) {
      e.width=Math.max(20,Math.min(b.right-e.x,original.width+dx))
      e.height=Math.max(14,Math.min(b.bottom-e.y,original.height+dy))
      fitTable(e)
    } else {
      e.x=Math.max(b.left,Math.min(b.right-e.width,original.x+dx))
      e.y=Math.max(b.top,Math.min(b.bottom-e.height,original.y+dy))
    }
  }
  const finish=()=>{
    window.removeEventListener('pointermove',move)
    window.removeEventListener('pointerup',finish)
    window.removeEventListener('pointercancel',finish)
    dragging.value=false
    stopDrag=undefined
    if(JSON.stringify(original)!==JSON.stringify(e)) record(before)
  }
  stopDrag=finish
  window.addEventListener('pointermove',move)
  window.addEventListener('pointerup',finish)
  window.addEventListener('pointercancel',finish)
}
async function discard() {
  return !dirty.value || (await confirm('Descartar alterações do impresso?', 'As edições desde o último download serão perdidas.',{confirm:'Descartar',cancel:'Continuar editando'})).isConfirmed
}
async function close() { if(await discard()) emit('close') }
function beforeUnload(ev:BeforeUnloadEvent) { if(dirty.value) { ev.preventDefault();ev.returnValue='' } }
onBeforeRouteLeave(discard)
function keyboard(ev:KeyboardEvent) {
  if(document.querySelector('.swal2-container')) return
  const el=ev.target as HTMLElement
  if (ev.key==='Tab') {
    const focusable=Array.from(root.value!.querySelectorAll<HTMLElement>('button:enabled,input:enabled,select:enabled,textarea:enabled,[tabindex="0"]')).filter(e=>e.getClientRects().length)
    if(ev.shiftKey && el===focusable[0]) {ev.preventDefault();focusable.at(-1)?.focus()}
    else if(!ev.shiftKey && el===focusable.at(-1)) {ev.preventDefault();focusable[0]?.focus()}
    return
  }
  if (ev.key==='Escape') {
    ev.preventDefault()
    if(panel.value) panel.value=''
    else if(preview.value) preview.value=false
    else close()
    return
  }
  if(preview.value || el.closest('input,select,textarea,[contenteditable]') || window.getSelection()?.toString()) return
  if(ev.ctrlKey||ev.metaKey) {
    const key=ev.key.toLowerCase()
    if(key==='c' && editable.value && item.value?.kind!=='memo') clipboard=cloneMrd(item.value!)
    else if(key==='v' && clipboard) add({...cloneMrd(clipboard),x:clipboard.x+12,y:clipboard.y+12})
    else if(key==='z'||key==='y') history(key==='y'||ev.shiftKey)
    else return
  } else if(ev.key==='Delete') remove()
  else return
  ev.preventDefault()
}
async function openFile() {
  const f=file.value?.files?.[0]
  if(!f) return
  file.value!.value=''
  try {
    if (props.initialDocument) {
      const next = await openStandaloneMrd(f)
      if (await discard()) emit('replace', next)
      return
    }
    if (f.size>20*1024*1024) throw Error('Escolha um arquivo de até 20 MB.')
    const parsed=readMrd(new Uint8Array(await f.arrayBuffer()),source.target)
    if(!parsed.pages.length) throw Error('O impresso não contém páginas.')
    if(!await discard()) return
    doc.value=parsed;firstPage();sheetIndex.value=pageIndex.value;select()
    saved.value=JSON.stringify(parsed);past.value=[];future.value=[]
    clipboard=undefined; baseName.value=f.name;picking.value=false;preview.value=false
    const duplicates=repeatedDoctor(doc.value,source)
    if (duplicates.length) {
      edit(()=>{
        const first=doc.value.pages.find(p=>p.number===1)!
        first.elements=first.elements.filter(e=>!duplicates.includes(e))
      })
      toast('O nome do médico já está no laudo. Removemos a repetição da primeira página. Use Desfazer para restaurar.')
    }
  } catch(err) {toast(err instanceof Error?err.message:String(err),'error')}
}
async function download() {
  if(needsDestination.value || stale.value || problems.value.length) return
  if(unknown.value.length && !(await confirm('Revisar variáveis desconhecidas',unknown.value.join(', '),{confirm:'Baixar mesmo assim',cancel:'Revisar'})).isConfirmed) return
  try {
    const bytes=writeMrd(cloneMrd(doc.value),source.target)
    const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/octet-stream'}))
    const link=document.createElement('a')
    link.href=url; link.download=downloadName(destination.value || source.name,source.target); link.click()
    window.setTimeout(()=>URL.revokeObjectURL(url),30000)
    saved.value=JSON.stringify(doc.value)
  } catch(err) {toast(err instanceof Error?err.message:String(err),'error')}
}
const workspace=ref<HTMLElement>()
const inspectorWidth=ref<number>()
const defaultInspectorWidth=()=>workspace.value?.querySelector('.inspector')?.getBoundingClientRect().width ?? 420
function setInspectorWidth(width:number) {
  inspectorWidth.value=Math.max(320,Math.min(600,Math.round(width)))
}
function resizeInspector(event:PointerEvent) {
  if(event.button!==0) return
  const handle=event.currentTarget as HTMLElement
  const startWidth=defaultInspectorWidth()
  const startX=event.clientX
  handle.setPointerCapture(event.pointerId)
  const move=(point:PointerEvent)=>setInspectorWidth(startWidth+startX-point.clientX)
  const stop=()=>handle.removeEventListener('pointermove',move)
  handle.addEventListener('pointermove',move)
  handle.addEventListener('lostpointercapture',stop,{once:true})
}
function resizeInspectorKey(event:KeyboardEvent) {
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return
  event.preventDefault()
  event.stopPropagation()
  const width=defaultInspectorWidth()
  setInspectorWidth(event.key==='Home'?320:event.key==='End'?600:width+(event.key==='ArrowLeft'?20:-20))
}
let observer:ResizeObserver, previous:HTMLElement|null, overflow:string
onMounted(()=>{
  previous=document.activeElement as HTMLElement
  overflow=document.body.style.overflow; document.body.style.overflow='hidden'
  root.value?.focus()
  observer=new ResizeObserver(([entry])=>{
    if (!entry) return
    available.value=entry.contentRect.width
    availableHeight.value=entry.contentRect.height
  })
  observer.observe(stage.value!)
  window.addEventListener('beforeunload',beforeUnload)
})
onBeforeUnmount(()=>{
  observer?.disconnect();stopDrag?.()
  window.removeEventListener('beforeunload',beforeUnload)
  document.body.style.overflow=overflow;previous?.focus()
})
watch(pageIndex,(next)=>{
  select()
  picking.value=false
  if (doc.value.pages[next]!.number > -100 && sheetIndex.value!==next) {
    sheetIndex.value=next
    stage.value?.scrollTo(0,0)
  }
},{flush:'sync'})
const pages = computed(() => doc.value.pages.flatMap((p,i)=>p.number>0 ? [i] : []))
const previewPage = ref(0)
const pageCount = computed(() => preview.value ? demoParts.value.length : Math.max(1,pages.value.length))
const current = computed(() => preview.value ? previewPage.value : Math.max(0,pages.value.indexOf(sheetIndex.value)))
function updatePreviewPage() {
  if (!preview.value || !stage.value) return
  const stride = doc.value.height * scale.value + 18
  previewPage.value = Math.min(pageCount.value-1,Math.round(stage.value.scrollTop / stride))
}
function turnPage(delta:number) {
  const next = current.value + delta
  if (next < 0 || next >= pageCount.value) return
  if (preview.value) {
    stage.value?.scrollTo(0,next*(doc.value.height*scale.value+18))
  } else pageIndex.value = pages.value[next]!
}
watch([preview, sheetIndex, pageCount], () => {
  previewPage.value=0
  stage.value?.scrollTo(0,0)
}, {flush:'post'})
</script>

<template>
  <Teleport to="body">
    <section ref="root" :inert="syncingPrint" class="mrd" role="dialog" aria-modal="true" aria-label="Editor de impressão" tabindex="-1" @keydown.stop="keyboard">
      <header>
        <i class="bi bi-file-earmark-richtext heading" aria-hidden="true"/>
        <div class="title">
          <h1>Impressão <small>{{ source.target==='ux'?'LaudosUX · JSON':'Flex · MRD' }}</small></h1>
          <div :title="source.name">{{ dirty?'● ':'' }}{{ source.name }}</div>
        </div>
        <Btn variant="secondary" icon="bi-folder2-open" @click="file?.click()">Abrir MRD</Btn>
        <input ref="file" type="file" hidden :accept="initialDocument ? '.mrd,.json' : source.target==='ux'?'.json':'.mrd'" @change="openFile">
        <Btn variant="secondary" :icon="preview?'bi-pencil':'bi-eye'" @click="preview=!preview;panel=''">{{ preview?'Editar':'Prévia' }}</Btn>
        <Btn icon="bi-download" :disabled="needsDestination || stale || !!problems.length" @click="download">Baixar impresso</Btn>
        <Btn variant="ghost" icon="bi-x-lg" aria-label="Fechar editor" @click="close"/>
      </header>
      <nav aria-label="Ferramentas de impressão">
        <Btn v-if="!preview" class="mobile" variant="secondary" icon="bi-plus-lg" @click="panel=panel==='elements'?'':'elements'">Inserir</Btn>
        <Btn v-if="!preview" variant="ghost" icon="bi-arrow-counterclockwise" title="Desfazer (Ctrl+Z)" aria-label="Desfazer" :disabled="!past.length" @click="history()"/>
        <Btn v-if="!preview" variant="ghost" icon="bi-arrow-clockwise" title="Refazer (Ctrl+Y)" aria-label="Refazer" :disabled="!future.length" @click="history(true)"/>
        <select v-model="pageIndex" aria-label="Página">
          <option v-for="(p,i) in doc.pages" :key="i" :value="i">{{ pageLabel(p.number) }}</option>
        </select>
        <select v-model="zoom" aria-label="Zoom">
          <option :value="0">Ajustar largura</option>
          <option :value="-1">Página inteira</option>
          <option v-for="z in [.5,.75,1,1.25,1.5,2]" :key="z" :value="z">{{ z*100 }}%</option>
        </select>
        <Btn class="mobile" variant="secondary" icon="bi-sliders" @click="panel=panel==='properties'?'':'properties'">{{ preview ? 'Prévia' : 'Assistente e propriedades' }}</Btn>
        <select v-if="source.destinations?.length" v-model="destination" aria-label="Destino MRD">
          <option disabled value="">Escolha o destino MRD</option>
          <option v-for="d in source.destinations" :key="d" :value="d">{{ d }}</option>
        </select>
        <span class="hint">{{ preview?'Simulação · Até 50 páginas com dados fictícios':'Modelo: '+baseName }}</span>
      </nav>
      <details v-if="!preview || stale || problems.length" class="notice" :open="stale || !!problems.length">
        <summary>{{ stale || problems.length ? 'Revise o impresso antes de baixar' : 'Revisão da impressão › Vinculação e conferência' }}{{ unknown.length ? ' ('+unknown.length+')' : '' }}</summary>
        <p v-if="!stale && !problems.length && !unknown.length && !source.warnings?.length">Nenhuma pendência identificada.</p>
        <strong v-if="stale">O modelo mudou. Reabra a impressão antes de baixar.</strong>
        <div v-for="msg in problems" :key="msg">{{ msg }}</div>
        <div v-if="unknown.length">Origem a confirmar — {{ unknown.join(', ') }}</div>
        <div v-for="warning in source.warnings" :key="warning">{{ warning }}</div>
      </details>
      <div ref="workspace" class="workspace" :class="{preview}" :style="inspectorWidth ? {'--inspector-width':inspectorWidth+'px'} : undefined">
        <aside v-if="!preview" class="library" :class="{shown:panel==='elements'}">
          <div class="catalog">
          <h2>Inserir</h2>
          <div class="pair">
            <Btn variant="secondary" icon="bi-type" @click="insert('text')">Texto</Btn>
            <Btn variant="secondary" icon="bi-table" @click="insert('table')">Tabela</Btn>
          </div>
          <Btn variant="secondary" icon="bi-text-paragraph" :disabled="page.number<=-100 || page.elements.some(e=>e.kind==='memo')" @click="insert('memo')">Corpo do laudo</Btn>
          <Btn v-if="page.number>-100 && candidates.length && !picking" variant="secondary" icon="bi-list-columns-reverse" @click="propose">Medidas ({{ candidates.length }})</Btn>
          <template v-if="picking">
            <h2>Revisar tabela</h2>
            <p>Escolha as medidas que cabem antes do corpo do laudo. A tabela precisa caber em uma página.</p>
            <div class="pair">
              <Btn variant="secondary" @click="picking=false">Cancelar</Btn>
              <Btn :disabled="!choices.length" @click="applyTable">Aplicar ({{ choices.length }})</Btn>
            </div>
            <label v-for="f in candidates" :key="f.name" class="line"><input v-model="choices" type="checkbox" :value="f.name">{{ f.label }} {{ f.unit }}</label>
          </template>
          <template v-else>
            <h2>Variáveis</h2>
            <div class="variable-tabs" role="tablist" aria-label="Origem das variáveis" @keydown="switchVariableTab">
              <button v-for="(name,i) in variableTabs" :id="'mrd-origin-'+i" :key="name" type="button" role="tab"
                :tabindex="variableTab===i?0:-1" :aria-selected="variableTab===i" aria-controls="mrd-variables" @click="variableTab=i">
                {{ name }} <b>{{ variableLists[i]?.length }}</b>
              </button>
            </div>
            <input v-model="query" type="search" aria-label="Pesquisar variáveis" placeholder="Buscar nome ou variável">
            <p>{{ item?.cells || item?.kind==='text'?'Substituir texto ou célula selecionada':'Inserir como novo texto' }}</p>
            <div id="mrd-variables" role="tabpanel" :aria-labelledby="'mrd-origin-'+variableTab">
              <section v-for="group in sections" :key="group.id">
                <h3 v-if="group.title">{{ group.title }} · {{ group.fields.length }}</h3>
                <button v-for="f in group.fields" :key="f.name" type="button" class="field" @click="insertVariable(f.name)">
                  {{ f.label }} {{ f.unit }}
                  <small>{{ f.unlinked?'Sem vínculo':(variableTab===2?'':(f.native?'Sistema':'Modelo')+' · ')+f.name }}</small>
                </button>
              </section>
              <p v-if="!filtered.length" role="status">Nenhuma variável encontrada.</p>
            </div>
          </template>
          </div>
        </aside>
        <main ref="stage" @scroll.passive="updatePreviewPage" @pointerdown.self="select()">
          <div v-for="(chunk,k) in demoParts" :key="k" class="sheet" :style="{width:doc.width*scale+'px',height:doc.height*scale+'px'}">
            <div class="paper" :style="{width:doc.width+'px',height:doc.height+'px',transform:'scale('+scale+')'}" @pointerdown.self="select()">
              <div v-if="!preview" class="guide" :style="guide"/>
              <div v-for="{element:e,i,origin} in sheetObjects(k)" :key="origin+'-'+i" class="element"
                :data-region="doc.pages[origin]?.number" :class="[e.kind,{selected:origin===pageIndex&&i===index&&!preview}]"
                :style="appearance(e)" :tabindex="preview?-1:0" :aria-label="e.variable || e.text || e.kind"
                :title="e.cells ? undefined : e.kind==='text' ? paperText(e.text,k) : display(e,chunk,k)"
                @focus="(origin!==pageIndex||index!==i) && activate(origin,i)" @pointerdown.stop="drag($event,origin,i)"
                @dblclick="!preview && focusText()" @keydown.enter.prevent="focusText()">
                <template v-if="e.cells">
                  <template v-for="(line,r) in e.cells" :key="r">
                    <div v-for="(v,c) in line" :key="c" role="cell" class="cell" :style="cellStyle(e,r,c)"
                      :title="paperText(v,k)" :class="{active:!preview&&origin===pageIndex&&index===i&&row===r&&col===c}"
                      @click="activate(origin,i,r,c)"><span>{{ paperText(v,k) }}</span></div>
                  </template>
                </template>
                <template v-else>{{ display(e,chunk,k) }}</template>
                <span v-if="!preview && origin===pageIndex && i===index && editable" class="handle" @pointerdown.stop="drag($event,origin,i,true)"/>
              </div>
            </div>
          </div>
        </main>

        <div class="pager" aria-label="Navegação entre páginas">
          <button type="button" aria-label="Página anterior" :disabled="current===0" @click="turnPage(-1)"><i class="bi bi-chevron-left" aria-hidden="true"/></button>
          <span aria-live="polite">{{ current+1 }} / {{ pageCount }}</span>
          <button type="button" aria-label="Próxima página" :disabled="current+1>=pageCount" @click="turnPage(1)"><i class="bi bi-chevron-right" aria-hidden="true"/></button>
        </div>
        <div class="inspector-resize" role="separator" tabindex="0" aria-orientation="vertical" aria-label="Ajustar largura do painel lateral"
          aria-valuemin="320" aria-valuemax="600" :aria-valuenow="inspectorWidth ?? undefined"
          @pointerdown="resizeInspector" @keydown="resizeInspectorKey" />
        <aside class="inspector" :class="{shown:panel==='properties'}">
          <template v-if="preview">
            <h2>Prévia de impressão</h2>
            <p>Dados fictícios. A paginação é aproximada. Objetos especiais aparecem como marcadores. Scripts e fórmulas não são executados.</p>
            <label>Exemplo de corpo do laudo<textarea v-model="demo" rows="12" maxlength="10000"/></label>
            <p>O texto de exemplo não será exportado. Confira a impressão no sistema de destino.</p>
          </template>
          <template v-else>
            <div class="pair tabs" role="group" aria-label="Painel de edição">
              <Btn variant="secondary" icon="bi-stars" :aria-pressed="tab==='assistant'" @click="tab='assistant'">Assistente de IA</Btn>
              <Btn variant="secondary" icon="bi-sliders" :aria-pressed="tab==='properties'" @click="tab='properties'">Propriedades</Btn>
            </div>
          <div v-if="initialDocument && tab==='assistant' && panel!=='elements'" class="p-2 text-sm">
            <input ref="modelPicker" type="file" hidden aria-label="Modelo de laudo" :accept="source.target==='ux'?'.json':'.dll'" @change="associate">
            <Btn variant="secondary" :loading="loadingCatalog" @click="modelPicker?.click()">Associar modelo {{ source.target==='ux'?'Modo Texto':'Flex' }}</Btn>
            <p v-if="linkedModel" role="status">{{ linkedModel }} · {{ modelFields.length }} {{ modelFields.length===1?'campo':'campos' }} · {{ source.fields.filter(f=>f.measure).length }} {{ source.fields.filter(f=>f.measure).length===1?'medida':'medidas' }}</p>
            <p v-if="catalogError" role="alert">{{ catalogError }}</p>
          </div>
          <MrdAssistant v-show="tab==='assistant'" :visible="tab==='assistant' && panel!=='elements'"  class="print-assistant" :source="source" :doc="doc"
            :page-index="pageIndex" :index="index" :row="row" :col="col"
            @apply="applyProposal" @measures="propose"/>
            <div v-show="tab==='properties'" class="properties">
            <template v-if="item && editable">
              <label v-if="item.kind==='text'||item.cells">
                {{ item.cells ? 'Linha '+(row+1)+' · Coluna '+(col+1) : 'Texto' }}
                <textarea ref="input" rows="4" :value="cellText" @change="changeText(value($event))"/>
              </label>
              <p v-else>Corpo dinâmico · {{ item.variable || item.text }}</p>
              <template v-if="item.cells">
                <p v-if="item.raw && source.target==='flex'">Para alterar o número de linhas ou colunas de uma tabela importada, crie outra tabela.</p>
                <div class="pair">
                  <label>Largura coluna<input type="number" min="6" :value="gridWidths(item)[col]" @change="resizeTrack('col',$event)"></label>
                  <label>Altura linha<input type="number" min="6" :value="gridHeights(item)[row]" @change="resizeTrack('row',$event)"></label>
                  <template v-if="!item.raw || source.target==='ux'">
                    <select v-for="axis in (['row','col'] as const)" :key="axis" :aria-label="axis==='row'?'Editar linha':'Editar coluna'" @change="modifyGrid(axis,$event)">
                      <option value="" disabled selected>{{ axis==='row'?'Linha':'Coluna' }}</option>
                      <option v-for="option in gridOptions" :key="option.action" :value="option.action">{{ option.label }}</option>
                    </select>
                  </template>
                </div>
                <label class="line"><input type="checkbox" :checked="item.border!==false" @change="set({border:item.border===false})">Mostrar bordas</label>
              </template>
              <div class="pair">
                <label v-for="(title,key) in geometry" :key="key">{{ title }} (px)
                  <input type="number" step="any" :value="item[key]" @change="number($event,key)">
                </label>
              </div>
              <template v-if="item.kind!=='memo'">
                <label>Fonte<input list="mrd-fonts" :value="item.font || 'Arial'" @change="set({font:value($event).trim()||'Arial'})"></label>
                <datalist id="mrd-fonts"><option v-for="font in ['Arial','Calibri','Courier New','Georgia','Tahoma','Times New Roman','Verdana']" :key="font">{{ font }}</option></datalist>
                <div class="pair">
                  <label>Tamanho (pt)<input type="number" min="1" :value="item.size||10" @change="number($event,'size')"></label>
                  <label>Cor<input type="color" :value="item.color||'#000000'" @change="set({color:value($event)})"></label>
                </div>
                <div class="tools">
                  <Btn v-for="style in (['bold','italic','underline'] as const)" :key="style" :aria-label="({bold:'Negrito',italic:'Itálico',underline:'Sublinhado'})[style]" :aria-pressed="!!item[style]" :variant="item[style]?'primary':'secondary'" :icon="'bi-type-'+style" @click="set({[style]:!item[style]})"/>
                  <Btn v-for="align in (['left','center','right'] as const)" :key="align" :aria-label="({left:'Esquerda',center:'Centralizar',right:'Direita'})[align]" :variant="(item.align||'left')===align?'primary':'secondary'" :icon="'bi-text-'+align" @click="set({align})"/>
                </div>
              </template>
              <Btn variant="secondary" icon="bi-trash" :disabled="item.kind==='memo' && !!item.raw" @click="remove">Excluir elemento</Btn>
            </template>
            <p v-else>{{ item?'Objeto preservado. Edite no aplicativo de origem.':'Selecione um elemento na página ou na lista. Clique duas vezes para editar o texto.' }}</p>
            <h2>Elementos da página</h2>
            <button v-for="(e,i) in page.elements" :key="i" type="button" class="field" :aria-pressed="index===i" @click="select(i)">
              {{ ({memo:'Corpo do laudo',text:'Texto',table:'Tabela',other:'Objeto preservado'})[e.kind] }}
              <small>{{ e.variable || e.text || e.cells?.[0]?.join(' · ') }}</small>
            </button>
            </div>
          </template>
        </aside>
      </div>
    </section>
  </Teleport>
</template>

<style scoped>
.mrd{position:fixed;inset:0;z-index:1050;display:flex;flex-direction:column;background:var(--color-ds-page);color:var(--color-ds-text);font:14px/1.45 Inter,sans-serif;outline:none;isolation:isolate}
header,nav,.tools,.line{display:flex;align-items:center;gap:8px}
header,nav{background:var(--color-ds-surface-elevated);border-bottom:1px solid var(--color-ds-border);padding:10px 16px}
nav{background:var(--color-ds-surface);padding:5px 12px;overflow:auto;flex:none}
nav>*{flex-shrink:0;white-space:nowrap}
.title{flex:1;min-width:0}
.title div,.hint{color:var(--color-ds-text-secondary);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hint{margin-left:auto;max-width:40%}
h1,h2{font-family:Manrope,sans-serif;font-weight:650}
h1{font-size:20px}
h2{font-size:16px;margin:6px 0}
.heading{font-size:26px;color:var(--color-ds-primary-accent)}
small{font:12px/1.45 Inter,sans-serif;color:var(--color-ds-muted)}
h1 small{border-radius:5px;padding:4px 7px;background:var(--color-ds-primary-light);color:var(--color-ds-primary-accent)}
.workspace{flex:1;min-height:0;display:grid;--left:clamp(240px,16.3vw,280px);--right:var(--inspector-width,clamp(360px,28vw,480px));grid-template-columns:var(--left) minmax(0,1fr) var(--right);grid-template-rows:minmax(0,1fr);position:relative}
.workspace.preview{--left:0px;grid-template-columns:minmax(0,1fr) var(--right)}
aside{display:flex;flex-direction:column;gap:10px;overflow:auto;overscroll-behavior:contain;background:var(--color-ds-surface-elevated);padding:14px;border-inline:1px solid var(--color-ds-border)}
aside>*{flex:none}
.library{padding:0;overflow:hidden;gap:0}
.catalog{display:flex;flex-direction:column;gap:9px;padding:12px 14px;overflow:auto;flex:1;min-height:0}
.catalog>*{flex-shrink:0}
.inspector,.library,.catalog,.pager{box-sizing:border-box}
.inspector{padding:10px;gap:12px;border-radius:14px 0 0 14px}
.properties{display:flex;flex-direction:column;gap:10px;padding:4px}
.tabs{position:sticky;top:-10px;z-index:2;background:var(--color-ds-surface-elevated);padding-block:6px}
.tabs :deep(button){min-height:44px;font-weight:650}
.tabs :deep([aria-pressed=true]){border-color:var(--color-ds-primary);color:var(--color-ds-primary-accent);background:var(--color-ds-surface-elevated)}
.pager{position:absolute;bottom:14px;left:calc((100% + var(--left) - var(--right)) / 2);transform:translateX(-50%);display:flex;align-items:center;gap:8px;border:1px solid var(--color-ds-border);background:var(--color-ds-surface-elevated);box-shadow:0 3px 12px #071c3914;border-radius:30px;font-weight:600;z-index:2}
.pager button{width:44px;height:44px;border:0;background:transparent;color:inherit;cursor:pointer}
.pager button:disabled{opacity:.4;cursor:default}
.catalog .field{font-weight:600;line-height:1.3}
.catalog small{font-size:11.5px}
.catalog :deep(button){min-height:38px}
.sheet:last-child{margin-bottom:64px}
.mrd .notice{padding:0 14px;border-left:0;flex:none}
.notice summary{padding:9px 0}
main{background:color-mix(in srgb,var(--color-ds-page),var(--color-ds-primary) 5%)!important}
@media(min-width:1440px){.workspace{--right:var(--inspector-width,clamp(420px,28vw,480px))}}
.mrd .field{border:1px solid transparent;background:transparent;color:inherit;font:inherit;width:100%}
.mrd .field:hover,.mrd .field[aria-pressed=true]{background:var(--color-ds-primary-light);border-color:var(--color-ds-border)}
.mrd :deep(button){padding-inline:10px}
.mrd :deep(button:focus-visible),.mrd :focus-visible{outline:2px solid var(--color-ds-focus);outline-offset:1px}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.tools{gap:3px;flex-wrap:wrap}
.tools :deep(button){flex:1;padding:4px}
label{display:grid;gap:4px;min-width:0;font-size:13px}
input:not([type=checkbox],[type=file]),select,textarea{border-radius:7px;padding:7px 9px;border:1px solid var(--color-ds-field-border);background:var(--color-ds-surface);color:inherit;min-width:0;min-height:38px}
input:not([type=checkbox]),textarea{width:100%}
select{max-width:230px}
textarea{resize:vertical}
.variable-tabs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px}
.variable-tabs button{display:flex;align-items:center;justify-content:space-between;gap:2px;min-height:38px;padding:4px 6px;font-size:12px;border:1px solid var(--color-ds-field-border);border-radius:8px;cursor:pointer}
.variable-tabs [aria-selected=true]{color:var(--color-ds-primary-accent);border-color:currentColor;background:var(--color-ds-primary-light);font-weight:700}
.variable-tabs b{font-size:11px;font-variant-numeric:tabular-nums}
#mrd-variables h3{font-size:12px;font-weight:700;padding:8px 6px;overflow-wrap:anywhere;background:var(--color-ds-primary-light);border-radius:6px}
.field{display:block;width:100%;text-align:left;overflow-wrap:anywhere;padding:7px;border-radius:7px;cursor:pointer;min-height:44px}
.field:hover,.field[aria-pressed=true]{background:var(--color-ds-primary-light)}
.field small{display:block;white-space:pre-wrap}
p{font-size:13px;color:var(--color-ds-text-secondary)}
.notice{padding:7px 16px;background:var(--color-ds-surface);border-left:4px solid var(--color-ds-warning);max-height:14vh;overflow:auto;overflow-wrap:anywhere;font-size:13px}
main{overflow:auto;overscroll-behavior:contain;padding-block:18px;background:var(--color-ds-page)}
.sheet{margin:0 auto 18px;box-shadow:0 2px 14px #071c3926}
.paper{position:relative;background:white;color:black;overflow:hidden;transform-origin:top left;color-scheme:light}
.guide{position:absolute;pointer-events:none;outline:1px dashed #aabbd1}
.element{position:absolute;line-height:normal;white-space:pre;overflow:hidden;box-sizing:border-box}
.workspace:not(.preview) .element{user-select:none;cursor:move;touch-action:none}
.workspace:not(.preview) .element:hover,.selected{outline:2px solid #2068d6;z-index:1}
.other{border:1px dashed #879bb9;background:#f3f7fc;display:grid;place-items:center;color:#435978!important}
.selected{outline-offset:1px}
.handle{position:absolute;right:0;bottom:0;width:12px;height:12px;background:#2068d6;cursor:nwse-resize}
.element.memo{white-space:pre-wrap;overflow-wrap:anywhere}
.workspace:not(.preview) .memo{outline:1px dashed #b7c5d7;padding:4px}
.workspace:not(.preview) .memo.selected{outline:2px solid #2068d6}
.cell{overflow:hidden;min-width:0;min-height:0;box-sizing:border-box;white-space:pre;line-height:normal}
.cell span{display:block;min-width:0;overflow:hidden;white-space:inherit;text-overflow:ellipsis;padding-right:3px;box-sizing:border-box}
.cell.active{box-shadow:inset 0 0 0 2px #2068d6}
summary{cursor:pointer;font-weight:600;color:var(--color-ds-primary-accent);padding:8px 0}
details[open]>*{margin-bottom:8px}
.inspector-resize{position:absolute;inset:0 calc(var(--right) - 6px) 0 auto;width:12px;z-index:4;cursor:col-resize;touch-action:none}
.inspector-resize:hover,.inspector-resize:focus-visible{background:var(--color-ds-primary-light);outline:2px solid var(--color-ds-primary);outline-offset:-2px}
.mobile{display:none}
@media(max-width:1199px){
 .inspector-resize{display:none}
 .pager{left:50%}
 .inspector{width:min(430px,100%)}
 .tabs :deep(button){font-size:12px;padding:4px}
 .workspace,.workspace.preview{grid-template-columns:minmax(0,1fr)}
 aside{display:none;position:absolute;inset:0 auto 0 0;width:min(300px,88%);z-index:3;box-shadow:var(--shadow-ds)}
 aside:last-child{inset:0 0 0 auto}
 aside.shown{display:flex}
 .mobile{display:inline-flex}
 .hint{display:none}
 header{flex-wrap:wrap;padding:6px;gap:4px}
 .heading{display:none}
 .title{flex-basis:calc(100% - 56px)}
 header :deep(button:last-child){order:-1}
 header :deep(button){font-size:12px;padding-inline:6px;flex-grow:1}
 .mrd :deep(button),select{min-height:44px}
 nav{padding:4px}
}
</style>
