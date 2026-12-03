import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import { containsWakePhrase, createWakeMatch, isWakePhraseOnly } from '../utils/studioWakeMatch.ts'

test('Olá, assistente accepts spelling boundaries and rejects near words', () => {
  for (const text of ['Olá, assistente', 'OLÁ ASSISTENTE, mova Peso', 'olá-assistente']) assert.equal(containsWakePhrase(text), true)
  for (const text of ['MedJarvis', 'assistente', 'olá', 'olá assistentex', 'prola assistente', 'médico', '']) assert.equal(containsWakePhrase(text), false)
  const match = createWakeMatch()
  assert.equal(match.sample('olá assistente'), true)
  assert.equal(match.sample('olá assistente mova peso'), false)
  match.reset()
  assert.equal(match.sample('ola assistente'), true)
  assert.equal(isWakePhraseOnly('Olá, assistente!'), true)
  assert.equal(isWakePhraseOnly('ola assistente'), true)
  assert.equal(isWakePhraseOnly('Olá, assistente, mova Peso'), false)
  assert.equal(isWakePhraseOnly('MedJarvis'), false)
})

const source = await readFile(new URL('../utils/studioVoskDetector.ts', import.meta.url), 'utf8')
const code = stripTypeScriptTypes(source.replace(/^import .*$/gm, '').replaceAll('export ', '')
  .replace("import('vosk-browser')", 'loadVosk()'))

async function fixture() {
  let model, detections=0, errors=0
  const recognizers=[]
  class Recognizer {
    callbacks={}
    sent=[]
    constructor() { recognizers.push(this) }
    on(name, fn) { this.callbacks[name]=fn }
    remove() { this.removed=true }
    acceptWaveformFloat(samples, rate) { this.sent.push({ samples,rate }) }
    result(text, final=false) {
      this.callbacks[final ? 'result' : 'partialresult']({
        event:final ? 'result' : 'partialresult',
        result:final ? {text} : {partial:text}
      })
    }
  }
  class Model {
    callbacks={}
    KaldiRecognizer=Recognizer
    constructor() { model=this; queueMicrotask(()=>this.callbacks.load({event:'load',result:true})) }
    on(name, fn) { this.callbacks[name]=fn }
    terminate() { this.terminated=true }
  }
  const create = new Function('loadVosk','createWakeMatch',code+';return createVoskDetector')(
    async()=>({Model}), createWakeMatch)
  const detector=await create('/pilot.tar.gz',()=>detections++,()=>errors++)
  return {detector,recognizers,model,get detections(){return detections},get errors(){return errors}}
}

test('Vosk adapter serializes PCM, normalizes samples, and discards stale results after reset', async()=>{
  const f=await fixture()
  const first=f.recognizers[0]
  f.detector.process(new Int16Array([32767,-32768]))
  f.detector.process(new Int16Array([100]))
  assert.equal(first.sent.length,1)
  assert.equal(first.sent[0].rate,16000)
  assert.equal(first.sent[0].samples[1],-1)
  first.result('olá')
  assert.equal(first.sent.length,2)
  first.result('olá assistente')
  assert.equal(f.detections,1)
  first.result('olá assistente',true)
  assert.equal(f.detections,1)
  f.detector.reset()
  first.result('olá assistente')
  assert.equal(f.detections,1)
  f.detector.process(new Int16Array([0]))
  f.recognizers[1].result('ola assistente',true)
  assert.equal(f.detections,2)
  f.detector.terminate()
  assert.equal(f.model.terminated,true)
})

test('Vosk overload stops the worker instead of growing an unlimited queue', async()=>{
  const f=await fixture()
  for(let index=0;index<28;index++)f.detector.process(new Int16Array(640))
  assert.equal(f.errors,1)
  assert.equal(f.model.terminated,true)
})
