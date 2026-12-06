import assert from 'node:assert/strict'
import test from 'node:test'
import { flexIntersectingFields, flexSelectionRect, moveFlexFields } from '../utils/laudosFlexGeometry.ts'
import { encodeFlex, decodeFlex } from '../utils/laudosFlex.ts'
import { readFlexVisual, writeFlexVisual } from '../utils/laudosFlexVisual.ts'

const fields = [
  { id: 1, x: 10, y: 20, width: 15, height: 15, editable: true },
  { id: 2, x: 30, y: 15, width: 10, height: 10, editable: true },
  { id: 3, x: 31, y: 15, width: 10, height: 10, editable: false },
  { id: 4, x: 90, y: 80, width: 10, height: 10, editable: true }
]

test('retângulo traçado em qualquer sentido inclui campos editáveis que intercepta', () => {
  const area = flexSelectionRect({ x: 41, y: 30 }, { x: 22, y: 20 })
  assert.deepEqual(area, { x: 22, y: 20, width: 19, height: 10 })
  assert.deepEqual(flexIntersectingFields(fields, area).map(field => field.id), [1, 2])
})

test('limites usam o mesmo deslocamento para todo o grupo', () => {
  assert.deepEqual(moveFlexFields(fields.slice(0, 2), { x: -50, y: -999 }).map(({ x, y }) => [x, y]), [[0, 5], [20, 0]])
  assert.deepEqual(moveFlexFields(fields.slice(0, 2), { x: 99999, y: 99999 }).map(({ x, y }) => [x, y]), [[99979, 99999], [99999, 99994]])
  assert.deepEqual(fields.map(field => field.x), [10, 30, 31, 90])
})

test('mover o grupo altera somente suas posições MV e restaurar preserva todos os bytes', () => {
  const source = [
    'TP:LB', 'MV:00015000300045000150', 'TXT:Exemplo', 'F-TP:#',
    'TP:TX', 'MV:00030000600060000150', 'VAR:VR_TEXTO', 'F-TP:#',
    'TP:CHK', 'MV:00200003000150000225', 'VAR:VR_OUTRO', 'F-TP:#',
    'TP:GU', 'TXT:Guia', 'F-TP:#', ''
  ].join('\r\n')
  const bytes = encodeFlex(source)
  const original = readFlexVisual(bytes)
  const [guide] = original
  const moved = moveFlexFields(guide.objects.slice(0, 2), { x: 30, y: 45 })
  const result = writeFlexVisual(bytes, [{ ...guide, objects: [...moved, guide.objects[2]] }])
  assert.equal(decodeFlex(result), source.replace('00015000300045000150', '00045000750045000150')
    .replace('00030000600060000150', '00060001050060000150'))
  assert.deepEqual(writeFlexVisual(bytes, original), bytes)
})
