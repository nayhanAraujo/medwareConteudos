import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeFlex, encodeFlex } from '../utils/laudosFlex.ts'
import { flexOptionalDecimalsInstruction, prepareFlexOptionalDecimals, writeFlexOptionalDecimals } from '../utils/laudosFlexDecimalFormats.ts'
import { readFlexVisual } from '../utils/laudosFlexVisual.ts'

const block = (...lines) => [...lines, 'F-TP:#', ''].join('\r\n')
const measure = (name, format, type = 'T-REAL', ...rest) => block('TP:TX', 'VAR:VR_' + name,
  'TIT:' + name, 'MV:00100002000090000300', 'TVVARIAVEL:' + type, 'FORMAT:' + format, ...rest)
const aorta = measure('AO', 4, 'T-REAL', 'TIT:Aorta (Diâmetro da Raiz)')
const weight = measure('PESO', 3, 'T-REAL', 'FORMAT: 03')
const other = measure('VOLUME', 5)
const decimals = measure('VELOCIDADE', 2)
const untouched = measure('IDADE', 6) + measure('DATA', 1, 'T-DATA') + measure('TEXTO', 4, 'T-TXT')
const frame = block('TP:FC', 'VAR:VR_AO', 'TVVARIAVEL:T-REAL', 'FORMAT:4',
  'TFUNCAO:#', '%%?INI?%%', '(ADD-FORMAT):0.#', 'FORMAT:4', "VALOR = <<VR_X>> ' unidade", '%%?FIM?%%')
const header = '(ADD-FORMAT):0.##\r\n(ADD-FORMAT):mm\r\n(ADD-UNI):cm\r\n'
const source = encodeFlex(header + aorta + weight + other + decimals + untouched + block('TP:GU', 'TXT:Medidas') + frame)
const prepare = (bytes, instruction, existing = new Set(), selected = new Set()) => prepareFlexOptionalDecimals(bytes, existing,
  flexOptionalDecimalsInstruction(instruction), readFlexVisual(bytes), selected, new Map())

test('ajusta uma medida pelo nome ou variável e conserva o formato associado à função', () => {
  const plan = prepare(source, 'Remova os zeros à direita da Aorta.')
  assert.equal(plan.count, 2)
  assert.match(plan.comparison.before, /53,50 · 53,00/)
  assert.match(plan.comparison.after, /53,5 · 53$/)
  const output = writeFlexOptionalDecimals(source, plan.next)
  assert.equal(decodeFlex(output), header
    + aorta.replace('FORMAT:4', 'FORMAT:7') + weight + other + decimals + untouched + block('TP:GU', 'TXT:Medidas')
    + frame.replace('FORMAT:4', 'FORMAT:7'))
  assert.deepEqual(prepare(source, 'Retire os zeros finais de VR_AO').next, plan.next)
  assert.deepEqual(prepare(source, 'Remova os zeros à direita da medida selecionada', new Set(), new Set([0])).next, plan.next)
  assert.deepEqual(writeFlexOptionalDecimals(source, new Set()), source)
})

test('reaproveita índices, acrescenta formatos com até quatro casas e mantém unidades, datas, texto e fórmulas', () => {
  const plan = prepare(source, 'Remova os zeros à direita das medidas')
  const result = writeFlexOptionalDecimals(source, plan.next)
  const text = decodeFlex(result)
  assert.match(text, /^\(ADD-FORMAT\):0\.##\r\n\(ADD-FORMAT\):mm\r\n\(ADD-FORMAT\):0\.###\r\n\(ADD-FORMAT\):0\.#\r\n\(ADD-FORMAT\):0\.####\r\n\(ADD-UNI\):cm/)
  assert.ok(text.includes(weight.replace('FORMAT:3', 'FORMAT:9').replace('FORMAT: 03', 'FORMAT: 9')))
  assert.ok(text.includes(other.replace('FORMAT:5', 'FORMAT:10')))
  assert.ok(text.includes(decimals.replace('FORMAT:2', 'FORMAT:11')))
  assert.ok(text.includes(untouched))
  assert.ok(text.includes("FORMAT:4\r\nVALOR = <<VR_X>> ' unidade"))
  assert.throws(() => prepare(result, 'Remova os zeros à direita das medidas'), /Nenhum formato/)
  assert.throws(() => prepare(source, 'Remova os zeros à direita das medidas', plan.next), /Nenhum formato/)
})
