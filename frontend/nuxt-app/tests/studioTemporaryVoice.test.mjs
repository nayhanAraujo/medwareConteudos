import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {stripTypeScriptTypes} from 'node:module'
import test from 'node:test'
import {ref,computed} from 'vue'
import {canMoveMeasureGroup} from '../utils/studioGesture.ts'
import {compareImportedRows} from '../utils/studioImportedLayout.ts'
const source=await readFile(new URL('../components/studio/TemporaryVoice.vue',import.meta.url),'utf8')
const code=stripTypeScriptTypes(source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm,''))
function fixture(){
  const calls=[],events=[];let failure=false
  const fields = [
    { id: 1, tipo: 'etiqueta', nome: 'A', coluna: 1 },
    { id: 2, tipo: 'numero', nome: 'PESO', etiquetaPai: 'A', ordem: 0 },
    { id: 3, tipo: 'numero', nome: 'ALTURA', etiquetaPai: 'A', ordem: 1 },
    { id: 4, tipo: 'etiqueta', nome: 'B', coluna: 2 },
    { id: 5, tipo: 'numero', nome: 'SC', etiquetaPai: 'B', ordem: 0 }
  ]
  const store={sessionId:'work',revision:3,documentHash:'hash',camposScript:{camposScript:fields},applySession(value){this.revision=value.revision}}
  const api={async post(path,payload){calls.push({path,payload:JSON.parse(JSON.stringify(payload))});if(failure)throw new Error('Rede indisponível');store.revision=4;return {revision:4}},async get(){return {data:[]}}}
  const deps={ref,computed,canMoveMeasureGroup,useVoiceFeedback:()=>({highlighted:ref([]),message:ref(''),clear(){},show(){}}),watch:()=>{},defineProps:()=>({realtimeAvailable:true,busy:false}),defineEmits:()=>(...event)=>events.push(event),useVoiceSessionStore:()=>store,useApi:()=>api,useVoiceApi:()=>({async getSession(){return {revision:store.revision,documentHash:'hash',dependencies:[{sourceId:'2',itemId:'uuid-peso'},{sourceId:'3',itemId:'uuid-altura'}]}}}),onMounted(){},defineExpose(){}}
  deps.useStudioSwal = () => ({ toast() {} })
  deps.compareImportedRows = compareImportedRows
  const component=new Function(...Object.keys(deps),`${code};return {receiveChoice,includeChoice,cancelChoice,choice,choiceSection,choiceRequest,choiceStale,choiceError,pane,moveMeasure,manual,pendingManual}`)(...Object.values(deps))
  const prompt={sessionId:'work',token:'signed-question',revision:3,candidates:[{codVariavel:1,nome:'Peso'}],sections:[{id:'section',nome:'Paciente'}]}
  return {...component,calls,events,store,prompt,fail(){failure=true},recover(){failure=false}}
}
test('temporary movement retries the same command and maps imported raw ID to its canonical item',async()=>{
  const f=fixture();f.fail();await f.moveMeasure({sourceId:'2',sectionId:'other',beforeItemId:'3'})
  assert.equal(f.pendingManual.value.operation,'move')
  assert.deepEqual(f.calls[0].payload.itemIds,['uuid-peso'])
  f.recover();await f.manual(null)
  assert.deepEqual(f.calls[0].payload,f.calls[1].payload)
  assert.equal(f.pendingManual.value,null)
})
test('temporary group drag submits a single edit and ignores drops on the group or in the same position', async () => {
  const f = fixture()
  await f.moveMeasure({ itemIds: ['2','3'], sectionId: '1', beforeItemId: '3' })
  await f.moveMeasure({ itemIds: ['3','2'], sectionId: '1', beforeItemId: null })
  assert.equal(f.calls.length, 0)
  await f.moveMeasure({ itemIds: ['3','2'], sectionId: '4', beforeItemId: '5' })
  assert.equal(f.calls.length, 1)
  assert.deepEqual(f.calls[0].payload.itemIds, ['uuid-altura','uuid-peso'])
  assert.equal(f.calls[0].payload.sectionId, '4')
  assert.equal(f.calls[0].payload.beforeItemId, '5')
})
test('temporary suggestions wait for explicit selection and do not open microphone',()=>{
  const f=fixture();assert.equal(f.calls.length,0);f.receiveChoice(f.prompt)
  assert.equal(f.choice.value.token,'signed-question');assert.equal(f.calls.length,0)
})
test('later suggestions cannot replace the question under review',()=>{
  const f=fixture();f.receiveChoice(f.prompt);f.receiveChoice({...f.prompt,token:'other'})
  assert.equal(f.choice.value.token,'signed-question')
})
test('failed temporary inclusion retains exact operation for idempotent retry',async()=>{
  const f=fixture();f.receiveChoice(f.prompt);f.fail();await f.includeChoice(1)
  assert.ok(f.choice.value);assert.ok(f.choiceError.value);f.store.revision=4;f.recover();await f.includeChoice(1)
  assert.deepEqual(f.calls[0],f.calls[1]);assert.equal(f.choice.value,null)
})
test('stale temporary question cannot dispatch a fresh inclusion',async()=>{
  const f=fixture();f.receiveChoice(f.prompt);f.store.revision=4;await f.includeChoice(1)
  assert.equal(f.choiceStale.value,true);assert.equal(f.calls.length,0)
})
test('cancelling a temporary choice does not include a measure',async()=>{
  const f=fixture();f.receiveChoice(f.prompt);await f.cancelChoice()
  assert.match(f.calls[0].path,/escolhas\/cancelar$/);assert.equal(f.choice.value,null)
})
