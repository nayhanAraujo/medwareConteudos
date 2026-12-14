import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {stripTypeScriptTypes} from 'node:module'
import test from 'node:test'
import {computed,reactive,ref} from 'vue'
import {compareImportedRows} from '../utils/studioImportedLayout.ts'

const source = await readFile(new URL('../components/studio/VoiceModelPreview.vue', import.meta.url), 'utf8')
const code = stripTypeScriptTypes(source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm, ''))
function fixture(dragRevision = 3, selection = []) {
  const props = reactive({movable:true,disabled:false,dragContext:'session-a',dragRevision,groupMoveActive:selection.length > 0,campos:[
    {id:1,tipo:'etiqueta',nome:'A',descricao:'Paciente',coluna:1},
    {id:2,tipo:'numero',nome:'PESO',etiquetaPai:'A',ordem:'2'},
    {id:3,tipo:'numero',nome:'ALTURA',etiquetaPai:'A',ordem:'1'}
  ]})
  const events=[]
  const setup=new Function('defineProps','defineEmits','defineModel','ref','computed','onMounted','onBeforeUnmount','compareImportedRows',`${code};return {startDrag,drop,move,grouped}`)
  const view=setup(()=>props,()=>(...event)=>events.push(event),()=>ref(selection),ref,computed,()=>{},()=>{},compareImportedRows)
  const data=new Map()
  const event={dataTransfer:{setData:(key,value)=>data.set(key,value),getData:key=>data.get(key)},preventDefault(){}}
  return {...view,props,events,event,data}
}
test('drop sends the source identity and target anchor without changing fields',()=>{
  const f=fixture();f.startDrag(f.event,f.props.campos[1]);f.drop(f.event,'other','3')
  assert.deepEqual(f.events,[['move',{sourceId:'2',sectionId:'other',beforeItemId:'3'}]])
  assert.equal(f.props.campos[1].etiquetaPai,'A')
})
test('foreign-session drag and disabled editing cannot dispatch movements',()=>{
  const f=fixture();f.startDrag(f.event,f.props.campos[1]);f.props.dragContext='another';f.drop(f.event,'1')
  assert.equal(f.events.length,0)
  f.props.disabled=true;f.move('2','1',null)
  assert.equal(f.events.length,0)
})
test('drop on itself is ignored, and empty destination appends',()=>{
  const f=fixture();f.move('2','1','2');assert.equal(f.events.length,0)
  f.move('2','empty',null);assert.equal(f.events[0][1].beforeItemId,null)
})
test('a marked row carries the whole group across columns and a changed revision aborts the drop', () => {
  const left = fixture(3, ['2','3']), right = fixture(), newer = fixture(4)
  left.startDrag(left.event, { id: 2 })
  newer.drop(left.event, '4', '5')
  right.drop(left.event, '4', '3')
  assert.deepEqual(newer.events, [])
  assert.deepEqual(right.events, [])
  right.drop(left.event, '4', '5')
  assert.deepEqual(right.events, [['moveGroup', { itemIds:['2','3'], sectionId:'4', beforeItemId:'5' }]])
  left.startDrag(left.event, { id: 6 })
  right.drop(left.event, '4', null)
  assert.deepEqual(right.events.at(-1), ['move', { sourceId:'6', sectionId:'4', beforeItemId:null }])
})
test('preview follows numeric or textual order after moving without reordering the raw JSON array',()=>{
  const f=fixture();assert.deepEqual(f.grouped.value[0].fields.map(field=>field.id),[3,2])
  assert.deepEqual(f.props.campos.map(field=>field.id),[1,2,3])
})

test('imported previews in both modes use visual rows instead of script order', () => {
  const f = fixture()
  f.props.imported = true
  f.props.campos[0].linha = 0
  f.props.campos[0].ordem = 200
  f.props.campos[1].linha = '1'
  f.props.campos[2].linha = 2
  f.props.campos.unshift({id: 4, tipo: 'etiqueta', nome: 'B', coluna: 1, linha: 4, ordem: 3})
  for (const movable of [true, false]) {
    f.props.movable = movable
    assert.deepEqual(f.grouped.value.map(section => section.id), ['1', '4'])
    assert.deepEqual(f.grouped.value[0].fields.map(field => field.id), [2, 3])
  }
  assert.deepEqual(f.props.campos.map(field => field.id), [4, 1, 2, 3])
})
