import test from 'node:test'
import assert from 'node:assert/strict'
import { iaRange, iaFilterQuery } from '../utils/iaConsumo.ts'

test('período usa dias de Brasília e inclui o primeiro e o último dia', () => {
  assert.deepEqual(iaRange(7, new Date('2026-12-14T01:00:00Z')), { from: '2026-12-07', to: '2026-12-13' })
  assert.deepEqual(iaRange(30, new Date('2024-03-01T12:00:00Z')), { from: '2024-02-01', to: '2024-03-01' })
})
test('valida calendário, ordem e limite de 366 dias; codifica modelo como dado', () => {
  const filters = { from: '2026-12-01', to: '2026-12-01', module: '', provider: '', model: 'model+v2&test' }
  assert.equal(new URLSearchParams(iaFilterQuery(filters)).get('model'), filters.model)
  assert.equal(new URLSearchParams(iaFilterQuery(filters)).has('provider'), false)
  for (const changes of [{ from: '2026-02-30' }, { from: '2026-12-02' }, { from: '2025-01-01' }, { to: '' }]) assert.throws(() => iaFilterQuery({ ...filters, ...changes }))
  assert.doesNotThrow(() => iaFilterQuery({ ...filters, from: '2024-01-01', to: '2024-12-31' }))
})
