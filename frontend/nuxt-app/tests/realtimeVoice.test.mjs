import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import { ref, nextTick, watch } from 'vue'
import { isStudioPositionCommand } from '../utils/isStudioPositionCommand.ts'
import { isWakePhraseOnly } from '../utils/studioWakeMatch.ts'
import { bufferWakeFrame, studioMicLevel, wakePcm16 } from '../utils/studioWakeAudio.ts'

const source = await readFile(new URL('../composables/useRealtimeVoice.ts', import.meta.url), 'utf8')
const code = stripTypeScriptTypes(source.replace(/^import .*$/gm, '').replace('export function', 'function')
  .replace("import('~/utils/studioVoskDetector')", 'loadDetector()'))

function fixture(options, wake = false, loadFails = false, clock = {}) {
  const events = new Map(), calls = []
  let detect, worklet
  const stopTrack = { count:0 }
  const store = { sessionId: 'draft-1', camposScriptJson: '{"camposScript":[]}',
    get camposScript() { return JSON.parse(this.camposScriptJson) },
    updateCamposScript(json) { this.camposScriptJson = json }, addHistory() {} }
  const hub = {
    on(name, handler) { events.set(name, handler) }, onclose() {}, async start() {}, async stop() {},
    async invoke(name, value) {
      calls.push({ name, value })
      if (name === 'StartSession') events.get('SessionReady')({ sessionId: 'draft-1', revision: 0, camposScriptJson: store.camposScriptJson })
    }
  }
  const deps = {
    ...clock, watch, nextTick, isStudioPositionCommand,
    ref, useRuntimeConfig: () => ({ public: { apiBase: '/api-dotnet', studioWakeEnabled:wake,
      studioWakeModel:'/test.tar.gz' } }), useAuthStore: () => ({ token: 'test-token' }),
    useVoiceSessionStore: () => store, onMounted() {}, onBeforeUnmount() {}, HttpTransportType: { WebSockets: 1 }, LogLevel: { None: 6 },
    bufferWakeFrame, studioMicLevel, wakePcm16, isWakePhraseOnly,
    navigator: {mediaDevices:{async getUserMedia() { return { getTracks: () => [{stop() { stopTrack.count++ }}] } }}},
    AudioContext: class {
      audioWorklet = {async addModule() {}}
      async resume() {}
      async close() {}
      async decodeAudioData() { return {} }
      createBufferSource() {
        return { connect() {}, disconnect() {}, start() { calls.push({name:'play'}) },
          stop() { calls.push({name:'interrupt'}) } }
      }
      createGain() { return { gain:{}, connect() {}, disconnect() {} } }
      createMediaStreamSource() { return { connect:node => node } }
    },
    AudioWorkletNode: class {
      port = {}
      constructor() { worklet = this }
      connect(node) { return node }
      disconnect() {}
    },
    loadDetector: async () => ({async createVoskDetector(_, callback) {
      if (loadFails) throw new Error('Model cache unavailable')
      detect = callback
      return { process() {}, reset() {}, terminate() {} }
    }}),
    HubConnectionBuilder: class { withUrl() { return this } configureLogging() { return this } build() { return hub } }
  }
  const create = new Function(...Object.keys(deps), `${code}; return useRealtimeVoice;`)(...Object.values(deps))
  return { client: create(options), events, calls, store, stopTrack, detect: () => detect(), frame: frame => worklet.port.onmessage({data:frame}) }
}

for (const integrated of [false,true]) test('spoken feedback follows confirmed revisions and stops on speech, integrated='+integrated, async () => {
  let requests = 0
  const f = fixture(undefined,false,false,{fetch:async () => {
    requests++
    return {ok:true, arrayBuffer:async()=>new ArrayBuffer(4)}
  }})
  await f.client.start()
  const emit = (name,data) => f.events.get(name)({sessionId:'draft-1',speechGroup:'turn',...data})
  const change = (revision,id) => emit('DraftUpdated',{revision,operation:'mover_medida',
    ...(integrated ? {draft:{document:{id}}} : {camposScriptJson:JSON.stringify({camposScript:[{id}]})})})
  emit('SpeechState',{speaking:true})
  emit('SpeechState',{speaking:false})
  change(1,1)
  assert.equal(f.client.voiceReplies.value,false)
  f.client.voiceReplies.value=true
  emit('ToolCompleted',{name:'buscar_medidas',result:{status:'completed'}})
  emit('ToolFailed',{name:'mover_medida',result:{}})
  change(2,1)
  assert.equal(requests,0)
  change(3,2)
  change(3,2)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(requests,1)
  assert.equal(f.client.replying.value,true)
  const loud = new Int16Array(960).fill(8000).buffer
  f.frame(loud)
  f.frame(loud)
  assert.ok(f.calls.some(c=>c.name==='interrupt'))
  change(4,3)
  emit('SpeechState',{speaking:true,speechGroup:'next'})
  emit('SpeechState',{speaking:false,speechGroup:'next'})
  change(5,4)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(f.calls.filter(c=>c.name==='play').length,1)
  assert.equal(requests,2)
  await f.client.stop()
})

test('a model load failure is identified before connecting to the voice server', async () => {
  const f = fixture(undefined, true, true)
  await f.client.enableWake()
  assert.equal(f.client.wakeLoadFailed.value, true)
  assert.match(f.client.error.value, /pacote Vosk v2/)
  assert.equal(f.client.wakeState.value, 'off')
  assert.equal(f.calls.length, 0)
})

test('temporary selection reaches the hub and the speech turn locks editing until processing settles', async () => {
  const f = fixture({ selection: () => ({revision:0, sectionId:'4', itemId:'8'}) })
  await f.client.start()
  assert.deepEqual(f.calls.find(c => c.name === 'SetContext')?.value, {revision:0, sectionId:'4', itemId:'8'})
  f.events.get('SpeechState')({sessionId:'draft-1', speaking:true})
  f.events.get('SpeechState')({sessionId:'draft-1', speaking:false})
  assert.equal(f.client.turnPending.value, true)
  f.events.get('TurnSettled')({sessionId:'draft-1'})
  assert.equal(f.client.turnPending.value, false)
  await f.client.stop()
})

test('Olá, assistente sends no audio while waiting, forwards buffered frames in order and releases capture', async () => {
  const f = fixture(undefined, true)
  await f.client.enableWake()
  assert.equal(f.client.wakeState.value, 'waiting')
  for (const marker of [1,2]) f.frame(new Int16Array(960).fill(marker).buffer)
  assert.equal(f.calls.filter(c => c.name === 'AppendAudio').length, 0)
  f.detect()
  assert.equal(f.calls.find(c=>c.name==='StartSession').value.wakeMode,true)
  f.frame(new Int16Array(960).fill(3).buffer)
  assert.deepEqual(f.calls.filter(c => c.name === 'AppendAudio').map(c => [
    c.value.sequence, atob(c.value.audio).charCodeAt(0)
  ]), [[0,1],[1,2],[2,3]])
  f.events.get('SpeechState')({sessionId:'draft-1', speaking:true})
  f.events.get('SpeechState')({sessionId:'draft-1', speaking:false})
  f.events.get('Transcript')({sessionId:'draft-1', text:'Mova Peso para Dados do paciente.'})
  f.events.get('TurnSettled')({sessionId:'draft-1'})
  assert.equal(f.client.wakeState.value, 'waiting')
  await f.client.stop()
  assert.equal(f.stopTrack.count, 1)
})

test('late greeting transcription keeps every audio frame and restarts an eight second window', async () => {
  const timers = new Map()
  let next = 0
  const fakeClock = {
    setTimeout(callback, delay) { timers.set(++next, {callback, delay}); return next },
    clearTimeout(id) { timers.delete(id) }
  }
  const f = fixture(undefined, true, false, fakeClock)
  await f.client.enableWake()
  f.detect()
  assert.equal([...timers.values()].at(-1).delay,8000)
  const emit = (name, data) => f.events.get(name)({sessionId:'draft-1', ...data})
  emit('SpeechState',{turnId:'hello', speaking:true})
  emit('SpeechState',{turnId:'hello', speaking:false})
  emit('TurnSettled',{turnId:'hello'})
  for(let i=0;i<40;i++) {
    f.frame(new Int16Array(960).fill(i).buffer)
    await Promise.resolve()
    await Promise.resolve()
  }
  assert.equal(f.calls.filter(c=>c.name==='AppendAudio').length,40)
  assert.equal(f.client.wakeState.value,'command')
  emit('Transcript',{turnId:'hello',text:'Olá, assistente!'})
  const windowId=next
  assert.equal(timers.get(windowId).delay,8000)
  emit('TurnSettled',{turnId:'hello'})
  assert.equal(next,windowId)
  // A delayed response from the greeting cannot close a newer instruction.
  emit('SpeechState',{turnId:'command',speaking:true})
  assert.equal(timers.size,0)
  emit('TurnSettled',{turnId:'hello'})
  assert.equal(f.client.wakeState.value,'command')
  emit('Transcript',{turnId:'command',text:'Mova Peso para Dados.'})
  emit('SpeechState',{turnId:'command',speaking:false})
  assert.equal(f.client.wakeState.value,'processing')
  emit('TurnSettled',{turnId:'command'})
  assert.equal(f.client.wakeState.value,'waiting')
  assert.equal(f.client.connected.value,true)
  await f.client.stop()
  assert.equal(timers.size,0)
})

test('an unused window returns to keyword waiting without disconnecting', async () => {
  const timers = new Map()
  let next=0
  const f = fixture(undefined,true,false,{
    setTimeout(callback, delay) { timers.set(++next,{callback,delay});return next },
    clearTimeout(id) {timers.delete(id)}
  })
  await f.client.enableWake()
  f.detect()
  const window=[...timers.values()].find(t=>t.delay===8000)
  assert.ok(window)
  window.callback()
  assert.equal(f.client.connected.value,true)
  assert.equal(f.client.wakeState.value,'waiting')
  assert.match(f.client.wakeNotice.value,/Não ouvi uma instrução/)
  f.detect()
  assert.equal(f.client.wakeNotice.value,'')
  assert.equal(f.client.wakeState.value,'command')
  await f.client.stop()
})

test('the voice indicator uses microphone samples and hides the countdown when speech starts', async () => {
  const f = fixture({ interactiveChoices: true }, true)
  await f.client.enableWake()
  const voice = new Int16Array(960).fill(3000).buffer
  f.frame(voice)
  assert.equal(f.client.micLevel.value, 0)
  assert.equal(f.client.wakeDeadline.value, 0)

  f.detect()
  assert.ok(f.client.wakeDeadline.value > Date.now())
  f.frame(voice)
  assert.ok(f.client.micLevel.value > 0 && f.client.micLevel.value < 1)
  f.frame(new ArrayBuffer(1920))
  assert.equal(f.client.micLevel.value, 0)

  f.events.get('SpeechState')({sessionId:'draft-1', turnId:'command', speaking:true})
  assert.equal(f.client.wakeDeadline.value, 0)
  await f.client.stop()
  assert.equal(f.client.micLevel.value, 0)
})

test('saying only Olá assistente leaves time for the following instruction', async () => {
  const f = fixture(undefined, true)
  await f.client.enableWake()
  f.detect()
  f.events.get('SpeechState')({sessionId:'draft-1', speaking:true})
  f.events.get('SpeechState')({sessionId:'draft-1', speaking:false})
  f.events.get('Transcript')({sessionId:'draft-1', text:'Olá, assistente!'})
  f.events.get('TurnSettled')({sessionId:'draft-1'})
  assert.equal(f.client.wakeState.value, 'command')
  f.events.get('SpeechState')({sessionId:'draft-1', speaking:true})
  f.events.get('SpeechState')({sessionId:'draft-1', speaking:false})
  f.events.get('Transcript')({sessionId:'draft-1', text:'Mova Peso para Dados do paciente.'})
  f.events.get('TurnSettled')({sessionId:'draft-1'})
  assert.equal(f.client.wakeState.value, 'waiting')
  await f.client.stop()
})

test('an empty realtime catalog result shows a notice that clears on a later matching search', async () => {
  const f = fixture(); await f.client.start()
  const complete = f.events.get('ToolCompleted')
  complete({ sessionId: 'draft-1', callId: 'search', name: 'buscar_medidas', result: { status: 'measure_not_found', message: 'Não encontrei essa medida no catálogo.' } })
  assert.match(f.client.measureNotice.value, /Não encontrei/)
  complete({ sessionId: 'draft-1', callId: 'retry', name: 'buscar_medidas', result: { status: 'completed' } })
  assert.equal(f.client.measureNotice.value, '')
})

test('moving a selected measure shows a clear notice on failure and clears it on retry', async () => {
  const f = fixture(); await f.client.start()
  const move = { sessionId: 'draft-1', callId: 'move', name: 'mover_medida_selecionada' }
  f.events.get('ToolStarted')(move)
  f.events.get('ToolFailed')({ ...move, result: { message: 'Selecione uma medida no modelo e repita a instrução.' } })
  assert.match(f.client.measureNotice.value, /Selecione uma medida/)
  assert.equal(f.client.processing.value, false)
  f.events.get('ToolStarted')({ ...move, callId: 'retry' })
  assert.equal(f.client.measureNotice.value, '')
  await f.client.stop()
})

test('choice events synchronize their draft snapshot before opening suggestions', async () => {
  const received=[]
  const f=fixture({onDraft:value=>received.push(['draft',value.revision]),onChoice:value=>received.push(['choice',value.revision])})
  await f.client.start()
  f.events.get('ChoiceRequested')({sessionId:'draft-1',revision:3,draft:{id:'draft',revision:3},token:'question'})
  assert.deepEqual(received,[['draft',3],['choice',3]])
})

test('old or foreign draft events cannot replace a newer draft', async () => {
  const f = fixture(); await f.client.start()
  const newer = '{"camposScript":[{"descricao":"Átrio esquerdo"}]}'
  f.events.get('DraftUpdated')({ sessionId: 'draft-1', revision: 2, camposScriptJson: newer })
  f.events.get('DraftUpdated')({ sessionId: 'draft-1', revision: 1, camposScriptJson: '{"camposScript":[]}' })
  f.events.get('DraftUpdated')({ sessionId: 'another-user', revision: 3, camposScriptJson: '{"camposScript":[]}' })
  assert.equal(f.store.camposScriptJson, newer)
  await f.client.stop()
})

test('save proposal never confirms itself and is invalidated by a new revision', async () => {
  const f = fixture(); await f.client.start(12)
  f.events.get('SaveProposed')({ sessionId: 'draft-1', revision: 0, proposalId: 'p1', modeloId: 12, nome: 'Laudo' })
  assert.equal(f.client.proposal.value.proposalId, 'p1')
  assert.equal(f.calls.filter(c => c.name === 'ConfirmSave').length, 0)
  f.events.get('DraftUpdated')({ sessionId: 'draft-1', revision: 1, camposScriptJson: '{"camposScript":[]}' })
  assert.equal(f.client.proposal.value, null)
  await f.client.confirmSave()
  assert.equal(f.calls.filter(c => c.name === 'ConfirmSave').length, 0)
  await f.client.stop()
})

test('temporary feedback fires only for an effective model change', async () => {
  const changes = []
  const f = fixture({ onTemporaryChange: before => changes.push(before) }); await f.client.start()
  const update = f.events.get('DraftUpdated')
  update({ sessionId: 'draft-1', revision: 1, camposScriptJson: '{"camposScript":[]}' })
  assert.equal(changes.length, 0)
  assert.equal(f.client.appliedChanges.value, 0)
  update({ sessionId: 'draft-1', revision: 2, camposScriptJson: '{"camposScript":[{"id":1}]}' })
  assert.deepEqual(changes, [[]])
  assert.equal(f.client.appliedChanges.value, 1)
  await f.client.stop()
})

test('explicit confirmation sends the exact proposal and revision', async () => {
  const f = fixture(); await f.client.start(12)
  f.events.get('SaveProposed')({ sessionId: 'draft-1', revision: 0, proposalId: 'p1', modeloId: 12, nome: 'Laudo' })
  await f.client.confirmSave()
  assert.deepEqual(f.calls.at(-1), { name: 'ConfirmSave', value: { sessionId: 'draft-1', revision: 0, proposalId: 'p1' } })
  await f.client.stop()
})

test('the complete Studio command confirms positions once after the speech turn settles', async () => {
  let applied = 0
  const f = fixture({confirmPositions:()=>applied++})
  await f.client.start()
  const speech = speaking => f.events.get('SpeechState')({sessionId:'draft-1',speaking})
  speech(true)
  speech(false)
  f.events.get('Transcript')({sessionId:'draft-1',text:'Studio, aplicar posições.'})
  assert.equal(applied,0)
  f.events.get('TurnSettled')({sessionId:'draft-1'})
  await nextTick()
  await nextTick()
  assert.equal(applied,1)
  f.events.get('Transcript')({sessionId:'draft-1',text:'Escreva Studio, aplicar posições.'})
  await nextTick()
  assert.equal(applied,1)
  await f.client.stop()
})
