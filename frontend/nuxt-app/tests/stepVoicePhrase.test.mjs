import test from 'node:test'
import assert from 'node:assert/strict'
import {stepVoicePhrase} from '../utils/stepVoicePhrase.ts'
test('separates wake prefix and reserves only a standalone apply command', () => {
  assert.deepEqual(stepVoicePhrase('Olá, assistente, mova Peso.'),{kind:'wake',text:'mova Peso.'})
  assert.deepEqual(stepVoicePhrase('Aplicar alteração.'),{kind:'apply'})
  assert.equal(stepVoicePhrase('Escreva aplicar alteração').kind,'text')
})

import {readFile} from 'node:fs/promises'
import {stripTypeScriptTypes} from 'node:module'
import {ref,nextTick,watch} from 'vue'
test('ignores ambient speech, consumes final segments once, applies and rearms', async () => {
  const source = await readFile(new URL('../composables/useStepVoice.ts',import.meta.url),'utf8')
  const instances=[]
  class Mic {
    constructor(){ instances.push(this) }
    start(){ this.onstart() }
    abort(){}
    result(...texts){
      return this.onresult({results:texts.map(transcript=>Object.assign([{transcript}],{isFinal:true}))})
    }
  }
  let mount,unmount,timer
  const deps={stepVoicePhrase,ref,watch,nextTick,window:{SpeechRecognition:Mic},
    document:{hidden:false,addEventListener(){},removeEventListener(){}},
    onMounted:fn=>{mount=fn},onBeforeUnmount:fn=>{unmount=fn},
    setTimeout:fn=>{timer=fn;return 1},clearTimeout:()=>{timer=null}}
  const create=new Function(...Object.keys(deps),stripTypeScriptTypes(source.replace(/^import .*$/gm,'').replace('export function','function'))+';return useStepVoice')(...Object.values(deps))
  const instruction=ref(''); const calls=[]
  create(()=>false,instruction,()=>calls.push(instruction.value))
  mount()
  const mic=instances[0]
  await mic.result('conversa ambiente')
  assert.equal(instruction.value,'')
  const results=['conversa ambiente','Olá assistente, mova Peso','para Dados','aplicar alteração']
  await mic.result(...results)
  await mic.result(...results)
  assert.deepEqual(calls,['mova Peso para Dados'])
  timer()
  assert.equal(instances.length,2)
  await instances[1].result('aplicar alteração')
  assert.equal(calls.length,1)
  unmount()
})
