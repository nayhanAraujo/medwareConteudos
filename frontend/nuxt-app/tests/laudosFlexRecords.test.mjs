import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeFlex, encodeFlex } from '../utils/laudosFlex.ts'
import { checkFlexNormal, readFlexRecords, writeFlexRecords } from '../utils/laudosFlexRecords.ts'
import { updateFlexPrint } from '../utils/laudosFlexPrint.ts'
import { flexPreviewParagraphs, flexPreviewText } from '../utils/laudosFlexPreview.ts'

const raw = [
  'TP:TX', 'VAR:VR_ORIGEM', 'NOPC:1', 'F-TP:#',
  'TP:TX', 'VAR:VR_DESTINO', 'F-TP:#',
  'TP:OPC', 'TIT:Exemplo', 'TOPCAO:Pequeno', 'TOPCAO:Não imprimir', 'F-TP:#',
  'TP:OPC', 'TIT:Final', 'TOPCAO:Opção', 'F-TP:#',
  'TP:VN', 'VAR:VR_TABELA', 'TIT:Faixas', 'OBJORI:VR_ORIGEM', 'OBJDES:VR_DESTINO',
  'M/M/NOR:0;10;Primeira', 'M/M/NOR/MD/MED:10;20;Segunda;1;2', 'F-TP:#',
  'TP:IM', 'TMODELO:#', '%%?INI?%%', String.raw`{\rtf1 Um exemplo\par Texto <<VR_ORIGEM>>}`, '%%?FIM?%%', '\x10'
].join('\r\n')
const bytes = encodeFlex(raw)

test('lê defaults, ordem e tipos das faixas sem alterar bytes de entrada', () => {
  const model = readFlexRecords(bytes)
  const first = model.options[0]
  assert.deepEqual([first.position, first.width, first.legend, first.first, first.format], [1, '3195', true, '1', '00'])
  assert.deepEqual(model.normals[0].rows.map(row => row.extended), [false, true])
  assert.deepEqual(checkFlexNormal(model.normals[0]), [])
  assert.deepEqual(writeFlexRecords(bytes, model), bytes)
})

test('preserva NOPC, VAR, faixas existentes e RTF fora das alterações', () => {
  const model = readFlexRecords(bytes)
  model.normals[0].rows.reverse()
  model.options[0].legend = false
  model.options[0].rows[0].mode = 'empty'
  model.options[0].rows[1] = { title: 'Outra', mode: 'custom', response: 'Texto\nOutra linha' }
  const preview = flexPreviewText(model.print)
  model.print = updateFlexPrint(model.print, preview, 0, 'Um exemplo'.length, 'b')
  const result = writeFlexRecords(bytes, model)
  assert.deepEqual(decodeFlex(result).match(/^(?:NOPC|VAR):.*$/gm), raw.match(/^(?:NOPC|VAR):.*$/gm))
  const saved = readFlexRecords(result)
  assert.deepEqual(saved.normals[0].rows.map(row => row.extended), [true, false])
  assert.equal(saved.options[0].rows[0].mode, 'empty')
  assert.equal(saved.options[0].rows[1].response, 'Texto\r\nOutra linha')
  assert.ok(decodeFlex(result).indexOf('OPCLEGENDA:0') < decodeFlex(result).indexOf('TOPCAO:Pequeno'))
  assert.equal(flexPreviewParagraphs(saved.print)[0].runs[0].bold, true)
  assert.ok(flexPreviewText(saved.print).includes('<<VR_ORIGEM>>'))
})

test('impede sobreposição, variável alterada e exclusão com referência ou posição intermediária', () => {
  const conf = readFlexRecords(bytes)
  conf.normals[0].rows[1].min = '9,5'
  assert.throws(() => writeFlexRecords(bytes, conf), /sobrepõem/)
  const renamed = readFlexRecords(bytes)
  renamed.normals[0].variable = 'VR_OUTRA'
  assert.throws(() => writeFlexRecords(bytes, renamed), /permanece fixa/)
  const linked = encodeFlex(raw.replace('<<VR_ORIGEM>>', '<<VR_TABELA>>'))
  assert.throws(() => writeFlexRecords(linked, { ...readFlexRecords(linked), normals: [] }), /em uso/)
  const lists = readFlexRecords(bytes)
  const first = lists.options.shift()
  assert.throws(() => writeFlexRecords(bytes, lists), /posições/)
  const blank = { ...lists, options: [] }
  assert.throws(() => writeFlexRecords(bytes, blank), /última lista/)
  const lastRemoved = writeFlexRecords(bytes, { ...readFlexRecords(bytes), options: [first] })
  assert.equal(readFlexRecords(lastRemoved).options.length, 1)
})

test('cria tabelas após controles e listas na última posição', () => {
  const model = readFlexRecords(bytes)
  model.normals.push({ ...model.normals[0], id: -1, variable: 'VR_NOVA' })
  model.options.push({ ...model.options[0], id: -2, position: 3, title: 'Última' })
  const output = writeFlexRecords(bytes, model)
  const reloaded = readFlexRecords(output)
  assert.equal(reloaded.normals.at(-1).variable, 'VR_NOVA')
  assert.equal(reloaded.options.at(-1).position, 3)
  assert.ok(decodeFlex(output).indexOf('OBJORI:VR_ORIGEM') > raw.indexOf('VAR:VR_DESTINO'))
})

test('alinhamento localizado preserva comandos e o alinhamento do parágrafo seguinte', () => {
  const source = String.raw`{\rtf1{\fonttbl{\f0 Arial;}}Um texto\par Outro \b trecho\par}`
  const preview = flexPreviewText(source)
  const edited = updateFlexPrint(source, preview, 0, 8, 'qc')
  assert.equal(edited, source.replace(String.raw`Um texto\par `, String.raw`Um texto\qc \par \ql `))
  assert.deepEqual(flexPreviewParagraphs(edited).map(p => p.align), ['center', 'left'])
  const italic = updateFlexPrint(source, preview, 0, preview.length, 'i')
  assert.ok(flexPreviewParagraphs(italic).every(p => p.runs.every(run => run.italic)))
})
