import assert from 'node:assert/strict'
import test from 'node:test'
import { encodeFlex, decodeFlex } from '../utils/laudosFlex.ts'
import { readFlexRecords, writeFlexRecords } from '../utils/laudosFlexRecords.ts'
import { findFlexSignatureBlock, isFlexSignatureInstruction, prepareFlexSignature } from '../utils/laudosFlexSignature.ts'

const rtf = String.raw`{\rtf1{\fonttbl{\f0 Arial;}} Médico solicitante: <<VR_MEDICO>>\par Texto do laudo}`

test('localiza o bloco completo entre parágrafos sem confundir um marcador isolado', () => {
  const last = ['<<VR_ASSINATURA>>', '____________________________', '<<VR_MEDICO>>', 'CRM: <<VR_CRMMEDICO>>']
  assert.equal(findFlexSignatureBlock(['Cabeçalho com <<VR_MEDICO>>', ...last]), 1)
  assert.equal(findFlexSignatureBlock(last.slice(0, 2)), -1)
})

test('reconhece o bloco híbrido com UF e preserva a função de assinatura existente', () => {
  const hybrid = String.raw`{\rtf1 <<VR_LAUDO>>\par <<VR_ASSINATURA>>\par _________________________________\par <<VR_MEDICO>>\par CRM - <<VR_UFCONSELHOMEDICO>>: <<VR_CRMMEDICO>>\par}`
  const text = ['TP:FC', 'VAR:VR_ASSINATURA', 'TFUNCAO:#', '%%?INI?%%', 'VALOR = ""', '%%?FIM?%%', 'F-TP:#',
    'TP:IM', 'TMODELO:#', '%%?INI?%%', hybrid, '%%?FIM?%%', '\x10'].join('\r\n')
  const bytes = encodeFlex(text)
  const draft = readFlexRecords(bytes)
  const result = prepareFlexSignature(draft.print)
  assert.equal(result.kind, 'complete')
  assert.ok(result.before.includes('<<VR_UFCONSELHOMEDICO>>'))
  assert.deepEqual(writeFlexRecords(bytes, { ...draft, print: result.result }), bytes)
})

test('prepara uma inserção localizada e não duplica a assinatura', () => {
  assert.ok(isFlexSignatureInstruction('Adicione a estrutura da assinatura.'))
  const proposed = prepareFlexSignature(rtf)
  assert.equal(proposed.kind, 'insert')
  assert.ok(proposed.result.startsWith(rtf.slice(0, -1)))
  assert.equal(prepareFlexSignature(proposed.result).kind, 'complete')
})

test('completa um rodapé inequívoco e bloqueia referências dispersas ou múltiplas', () => {
  const partial = String.raw`{\rtf1 Laudo\par <<VR_ASSINATURA>>\par <<VR_MEDICO>>\par}`
  const proposed = prepareFlexSignature(partial)
  assert.equal(proposed.kind, 'complete-partial')
  assert.equal(prepareFlexSignature(proposed.result).kind, 'complete')
  assert.throws(() => prepareFlexSignature(String.raw`{\rtf1 <<VR_ASSINATURA>>\par Laudo\par <<VR_ASSINATURA>>\par}`), /disperso/)
  assert.throws(() => prepareFlexSignature(String.raw`{\rtf1 <<VR_ASSINATURA>>\par Outro texto\par}`), /disperso/)
  assert.throws(() => prepareFlexSignature(null), /TMODELO/)
})

test('exporta e reimporta apenas a alteração de TMODELO e restaura os bytes originais', () => {
  const text = ['TP:BTN', 'VAR:VR_IMPRIMIR', 'TFUNCAO:#', '%%?INI?%%', 'VALOR = 1', '%%?FIM?%%', 'F-TP:#',
    'TP:IM', 'TMODELO:#', '%%?INI?%%', rtf, '%%?FIM?%%', '\x10'].join('\r\n')
  const bytes = encodeFlex(text)
  const draft = readFlexRecords(bytes)
  const proposed = prepareFlexSignature(draft.print)
  const output = writeFlexRecords(bytes, { ...draft, print: proposed.result })
  assert.equal(decodeFlex(output), text.replace(rtf, proposed.result))
  assert.equal(prepareFlexSignature(readFlexRecords(output).print).kind, 'complete')
  assert.deepEqual(writeFlexRecords(bytes, draft), bytes)
})
