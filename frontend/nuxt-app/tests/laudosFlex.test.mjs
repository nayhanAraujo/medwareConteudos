import assert from 'node:assert/strict'
import test from 'node:test'
import { encodeFlex, flexCopyName, readFlex, writeFlex } from '../utils/laudosFlex.ts'

const lines = (...items) => items.join('\r\n')
const modelText = lines(
  'TP:BTN', 'VAR:VR_IMPRIMIRANTECEDENTES', 'TIT:Antecedentes',
  'PRETXT:#', '%%?INI?%%', 'TP:falso', 'TFUNCAO:#', '%%?FIM?%%',
  'TFUNCAO:#', '%%?INI?%%', 'x = "ação,,€"', '  %%?FIM?%%  ', 'F-TP:#',
  'TP:BTN', 'TFUNCAO:#', '%%?INI?%%', '%%?FIM?%%', 'VAR:VR_IMPRIMIRRETORNO', 'TIT:Retorno', 'F-TP:#',
  'TP:IM', 'TMODELO:#', '%%?INI?%%', '{\\rtf1 sintético}', '%%?FIM?%%', '\x10'
)

test('codec legado cobre os 256 valores e rejeita caracteres incompatíveis', () => {
  const raw = Uint8Array.from({ length: 256 }, (_, i) => i)
  const decoded = new TextDecoder('iso-8859-15').decode(raw)
  assert.deepEqual(encodeFlex(decoded), raw.map(i => (i + 253) % 256))
  assert.deepEqual([...encodeFlex('A€')], [62, 161])
  for (const unsupported of ['😀', '¤']) assert.throws(() => encodeFlex(unsupported), /ISO-8859-15/)
})

test('importação e exportação idênticas, inclusive modelo final sem F-TP e sufixo de controle', () => {
  const original = encodeFlex(modelText)
  const model = readFlex(original)
  assert.deepEqual(model.functions.map(f => [f.variable, f.title, f.body]), [
    ['VR_IMPRIMIRANTECEDENTES', 'Antecedentes', 'x = "ação,,€"'],
    ['VR_IMPRIMIRRETORNO', 'Retorno', '']
  ])
  assert.deepEqual(writeFlex(model, new Map()), original)
  assert.deepEqual(writeFlex(model, new Map(model.functions.map(f => [f.start, f.body]))), original)
})

test('apenas os intervalos editados mudam, inclusive ao preencher uma função vazia', () => {
  const model = readFlex(encodeFlex(modelText))
  const [first, second] = model.functions
  const result = writeFlex(model, new Map([[first.start, 'y = 2\nz = 3'], [second.start, 'ret = 0']]))
  const expected = modelText.replace('x = "ação,,€"', 'y = 2\r\nz = 3')
    .replace('%%?FIM?%%\r\nVAR:VR_IMPRIMIRRETORNO', 'ret = 0\r\n%%?FIM?%%\r\nVAR:VR_IMPRIMIRRETORNO')
  assert.deepEqual(result, encodeFlex(expected))
  assert.equal(readFlex(result).functions[1].body, 'ret = 0')
  assert.deepEqual(writeFlex(model, new Map([[first.start, '']])), encodeFlex(modelText.replace('x = "ação,,€"\r\n', '')))
})

test('rejeita executáveis, formato incompleto e delimitadores reservados na edição', () => {
  assert.throws(() => readFlex(Uint8Array.of(77, 90, 0)), /executável/)
  for (const invalid of ['outro formato', 'TP:BTN\nTFUNCAO:#', modelText.slice(0, modelText.lastIndexOf('%%?FIM?%%')), modelText.replace('F-TP:#', '')]) {
    assert.throws(() => readFlex(encodeFlex(invalid)), /inválida/)
  }
  const model = readFlex(encodeFlex(modelText))
  assert.throws(() => writeFlex(model, new Map([[model.functions[0].start, 'x\n %%?FIM?%%  ']])), /delimitadores/)
  assert.equal(flexCopyName('teste.v1.DLL'), 'teste.v1-editado.DLL')
})
