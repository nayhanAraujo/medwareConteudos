import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeFlex, encodeFlex } from '../utils/laudosFlex.ts'
import { readFlexFieldProperties, writeFlexFieldProperties } from '../utils/laudosFlexFieldProperties.ts'
import { writeFlexOptionalDecimals } from '../utils/laudosFlexDecimalFormats.ts'

const block = (...lines) => [...lines, 'F-TP:#', ''].join('\r\n')
const header = '(ADD-FORMAT):antigo\r\n(ADD-UNI):cm\r\n'
const control = block('TP:TX', 'VAR:VR_AORTA', 'TVVARIAVEL:T-REAL', 'FORMAT: 4  ', 'UNIMED:1', 'NOPC:1', 'SELMULTIPLA:-1')
const linked = block('TP:FC', 'VAR:VR_AORTA', 'TVVARIAVEL:T-REAL', 'FORMAT:4',
  'TFUNCAO:#', '%%?INI?%%', '(ADD-UNI):ignorar', 'FORMAT:4', '%%?FIM?%%')
const unknown = block('TP:TG', 'VAR:VR_TEXTO', 'TVVARIAVEL:T-LEGADO', 'FORMAT:249', 'UNIMED:248')
const img = block('TP:IMG', 'VAR:VR_IMAGEM', 'NOPC:35')
const source = encodeFlex(header + control + linked + unknown + img)
const patch = (id, values, extra) => ({ id, variable: 'VR_AORTA', values, ...extra })

test('altera somente os campos escolhidos e acrescenta catálogos sem mudar índices existentes', () => {
  assert.deepEqual(writeFlexFieldProperties(source, [], 2), source)
  const output = writeFlexFieldProperties(source, [patch(0, { NOPC: '2' }, { newUnit: 'mm', newFormat: '0.##' })], 2)
  assert.equal(decodeFlex(output), header + '(ADD-UNI):mm\r\n(ADD-FORMAT):0.##\r\n' +
    control.replace('FORMAT: 4', 'FORMAT: 8').replace('UNIMED:1', 'UNIMED:2').replace('NOPC:1', 'NOPC:2') +
    linked + unknown + img)
  const { fields, units, formats } = readFlexFieldProperties(output)
  assert.equal(fields[0].multiple, true)
  assert.deepEqual(units, ['', 'cm', 'mm'])
  assert.deepEqual(formats.slice(7), ['antigo', '0.##'])
  assert.equal(fields[1].values.FORMAT, '4')
})

test('edita função apenas quando incluída e reutiliza formato de ajuste rápido', () => {
  const adjusted = writeFlexOptionalDecimals(source, new Set([0]))
  const output = writeFlexFieldProperties(adjusted, [
    patch(0, { TVVARIAVEL: 'T-DATA' }, { newFormat: '0.##' }),
    patch(1, { TVVARIAVEL: 'T-TXT' }, { newFormat: '0.##' }),
  ], 2)
  const { fields, formats } = readFlexFieldProperties(output)
  assert.equal(formats.filter(item => item === '0.##').length, 1)
  assert.equal(fields[0].values.TVVARIAVEL, 'T-DATA')
  assert.equal(fields[1].values.FORMAT, '8')
  assert.match(decodeFlex(output), /%%\?INI\?%%\r\n\(ADD-UNI\):ignorar\r\nFORMAT:4/)
})

test('rejeita vínculo inválido e IMG, e preserva metadados desconhecidos em edições alheias', () => {
  assert.throws(() => writeFlexFieldProperties(source, [patch(0, { NOPC: '0' })], 2), /exige uma lista/)
  assert.throws(() => writeFlexFieldProperties(source, [patch(0, { NOPC: '3' })], 2), /Referência/)
  assert.throws(() => writeFlexFieldProperties(source, [patch(3, { NOPC: '2' })], 2), /Campo indisponível/)
  const output = writeFlexFieldProperties(source, [patch(2, { NOPC: '2' })], 2)
  assert.match(decodeFlex(output), /TVVARIAVEL:T-LEGADO\r\nFORMAT:249\r\nUNIMED:248\r\nNOPC:2/)
  assert.deepEqual(writeFlexFieldProperties(source, [], 2), source)
})

test('resolve campo novo pela variável após a serialização visual', () => {
  const bytes = encodeFlex(header + block('TP:TG', 'VAR:VR_NOVO', 'TIT:Novo') + control)
  const added = { id: -1, variable: 'VR_NOVO', values: { TVVARIAVEL: 'T-REAL', NOPC: '1' }, newUnit: 'cm', newFormat: '0.00' }
  const output = writeFlexFieldProperties(bytes, [added], 2, true)
  const { fields, units } = readFlexFieldProperties(output)
  assert.deepEqual(fields[0].values, { TVVARIAVEL: 'T-REAL', FORMAT: '4', UNIMED: '1', NOPC: '1' })
  assert.deepEqual(units, ['', 'cm'])
})
