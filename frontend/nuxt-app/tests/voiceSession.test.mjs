import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import { computed, ref } from 'vue'

const source = await readFile(new URL('../pages/studio/voz.vue', import.meta.url), 'utf8')
const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1]
const code = stripTypeScriptTypes(script.replace(/^import .*$/gm, ''))
const initialModel = JSON.stringify({ camposScript: [{ nome: 'ALTURA' }, { nome: 'PESO' }] })

function harness({ response, exportFails = false, applyFails = false, applyError, format = 'modoTexto', generated, imported = false } = {}) {
  const calls = []
  const exports = []
  const messages = []
  const store = {
    isImported: imported,
    revision: 0,
    sessionId: 'session', camposScriptJson: initialModel, transcriptHistory: [],
    get camposScript() { return JSON.parse(this.camposScriptJson) },
    updateCamposScript(json) { this.camposScriptJson = json },
    addHistory(entry) { this.transcriptHistory.push(entry) }
  }
  const dependencies = {
    computed, ref, provide() {}, definePageMeta() {}, onMounted() {}, onUnmounted() {}, nextTick: async () => {},
    useRuntimeConfig: () => ({ public: { studioGestures: false } }),
    useVoiceSessionStore: () => store,
    useConversionStore: () => ({ setCurrent() {} }),
    useVoiceApi: () => ({
      async applyUtterance(...args) {
        calls.push(args)
        if (applyError) throw applyError
        if (applyFails) throw new Error('Falha no agente')
        return response ?? { camposScriptJson: initialModel, summary: 'Alterações aplicadas.', warnings: [] }
      },
      async generateLaudo(...args) {
        exports.push(args)
        if (exportFails) throw new Error('Falha na exportação')
        return { validation: { isValid: true }, convertedAt: '', provider: 'test' }
      }
    }),
    useStudioSwal: () => ({ toast: (...args) => messages.push(args), chooseConversionFormat: async () => format }),
    useHtmlPreview: () => ({}), useRouter: () => ({}),
    useSpeechRecognition: () => ({ isListening: ref(false), transcript: ref('troque a ordem do peso e altura'), error: ref(null), stop() {} }),
    resolveConversionContent: () => generated ?? ({ format: 'modoTexto', text: 'TXT atualizado', html: '' })
  }
  const setup = new Function(...Object.keys(dependencies), `${code}\nreturn { applyTranscript, generatedText, onStopSpeech, onGenerate, outputFormat, editableTranscript, temporaryView, measureNotice };`)
  const page = setup(...Object.values(dependencies))
  page.generatedText.value = 'TXT anterior'
  return { ...page, store, calls, exports, messages }
}

test('guided typed instructions send the selected section and item with the work revision', async () => {
  const f = harness({response: {
    camposScriptJson: JSON.stringify({camposScript: [{nome:'PESO'}, {nome:'ALTURA'}]}),
    summary:'Estrutura atualizada.', warnings: [], revision:5
  }})
  f.store.revision = 4
  const selection = {revision:4, sectionId:'1', itemId:'2'}
  assert.equal(await f.applyTranscript('edit', true, selection), true)
  assert.deepEqual(f.calls[0].slice(4), [true, selection])
})

test('guided ambiguous measure opens suggestions without changing the model or recording history', async () => {
  const details = { token: 'signed-token', candidates: [{ codVariavel: 1, nome: 'Peso' }] }
  const page = harness({ applyError: Object.assign(new Error('Confirme a medida'), { code: 'measure_choice_required', details }) })
  const received = []
  page.temporaryView.value = { receiveChoice: prompt => received.push(prompt) }
  assert.equal(await page.applyTranscript('edit', true), false)
  assert.deepEqual(received, [details])
  assert.equal(page.calls[0][4], true)
  assert.equal(page.store.camposScriptJson, initialModel)
  assert.deepEqual(page.store.transcriptHistory, [])
  assert.ok(page.editableTranscript.value)
})

test('guided unknown measure keeps the instruction and shows an inline notice', async () => {
  const page = harness({ applyError: Object.assign(new Error('Não encontrei essa medida no catálogo.'), { code: 'measure_not_found' }) })
  assert.equal(await page.applyTranscript('edit', true), false)
  assert.match(page.measureNotice.value, /Não encontrei/)
  assert.equal(page.store.camposScriptJson, initialModel)
  assert.ok(page.editableTranscript.value)
})

test('guided apply updates the model without an automatic download or generation', async () => {
  const updated = '{"camposScript":[{"nome":"PESO"},{"nome":"ALTURA"}]}'
  const page = harness({ response: { camposScriptJson: updated, summary: 'Ordem alterada.', warnings: [] } })
  assert.equal(await page.applyTranscript('edit', true), true)
  assert.equal(page.store.camposScriptJson, updated)
  assert.equal(page.editableTranscript.value, '')
  assert.deepEqual(page.exports, [])
})

test('failed guided apply preserves the model and the instruction', async () => {
  const page = harness({ applyFails: true })
  const instruction = page.editableTranscript.value
  assert.equal(await page.applyTranscript('edit', true), false)
  assert.equal(page.store.camposScriptJson, initialModel)
  assert.equal(page.editableTranscript.value, instruction)
  assert.deepEqual(page.exports, [])
})

test('existing voice model sends edit even when build was requested', async () => {
  const page = harness()
  assert.equal(await page.applyTranscript('build'), true)
  assert.equal(page.calls[0][2], 'edit')
  assert.equal(page.generatedText.value, 'TXT atualizado')
})

test('imported model edits structure without automatically requesting a lossy TXT export', async () => {
  const page = harness({ imported: true, exportFails: true })
  assert.equal(await page.applyTranscript('edit'), true)
  assert.equal(page.generatedText.value, '')
  assert.equal(page.store.camposScriptJson, initialModel)
  assert.ok(page.messages.every(m => !String(m[0]).includes('não foi possível gerar o TXT')))
})

test('imported model explicitly generates JSON regardless of the normal export chooser', async () => {
  const page = harness({ imported: true, format: 'html', generated: {format:'jsonStudio',text:initialModel,html:'',apiMismatch:false} })
  await page.onGenerate()
  assert.equal(page.outputFormat.value, 'jsonStudio')
  assert.equal(page.generatedText.value, initialModel)
})

test('older imported voice responses cannot replace a newer confirmed revision', async () => {
  const page = harness({imported:true,response:{revision:1,camposScriptJson:'{"camposScript":[{"nome":"OLD"}]}',summary:'Antigo',warnings:[]}})
  page.store.revision = 2
  assert.equal(await page.applyTranscript('edit'),false)
  assert.equal(page.store.camposScriptJson,initialModel)
  assert.equal(page.store.revision,2)
})

test('stopping a recording edits the current model', async () => {
  const page = harness()
  await page.onStopSpeech()
  assert.equal(page.calls[0][2], 'edit')
  assert.equal(page.store.camposScriptJson, initialModel)
})

test('JSON Studio generation exposes the JSON result for download', async () => {
  const page = harness({ format: 'jsonStudio', generated: { format: 'jsonStudio', text: initialModel, html: '', apiMismatch: false } })
  await page.onGenerate()
  assert.equal(page.outputFormat.value, 'jsonStudio')
  assert.equal(page.generatedText.value, initialModel)
  assert.match(source, /downloadJson\(generatedText, 'laudo-voz.json'\)/)
})

test('an outdated API response does not report JSON success or replace the preview', async () => {
  const page = harness({ format: 'jsonStudio', generated: { format: 'jsonStudio', text: '', html: '', apiMismatch: true } })
  await page.onGenerate()
  assert.equal(page.generatedText.value, 'TXT anterior')
  assert.equal(page.messages.at(-1)[1], 'error')
})

test('empty or malformed response preserves the model and previous TXT', async () => {
  for (const json of ['{"camposScript":[]}', '{}', 'invalid']) {
    const page = harness({ response: { camposScriptJson: json, summary: 'OK', warnings: [] } })
    assert.equal(await page.applyTranscript('edit'), false)
    assert.equal(page.store.camposScriptJson, initialModel)
    assert.equal(page.generatedText.value, 'TXT anterior')
    assert.equal(page.store.transcriptHistory.length, 0)
  }
})

test('agent failure preserves model and preview', async () => {
  const page = harness({ applyFails: true })
  assert.equal(await page.applyTranscript('edit'), false)
  assert.equal(page.store.camposScriptJson, initialModel)
  assert.equal(page.generatedText.value, 'TXT anterior')
})

test('TXT failure keeps the successfully edited model and previous preview', async () => {
  const updated = JSON.stringify({ camposScript: [{ nome: 'PESO' }, { nome: 'ALTURA' }] })
  const page = harness({ exportFails: true, response: { camposScriptJson: updated, summary: 'Ordem alterada.', warnings: [] } })
  assert.equal(await page.applyTranscript('edit'), true)
  assert.equal(page.store.camposScriptJson, updated)
  assert.equal(page.generatedText.value, 'TXT anterior')
  assert.match(page.messages.at(-1)[0], /modelo foi atualizado/)
})

test('a second submit is ignored while a voice operation is in progress', async () => {
  const page = harness()
  const first = page.applyTranscript('edit')
  assert.equal(await page.applyTranscript('edit'), false)
  await first
  assert.equal(page.calls.length, 1)
})
