import test from 'node:test'
import assert from 'node:assert/strict'
import { iaCompare, iaRange, iaFilterQuery, iaTestOutcome, iaTestLabels, iaCallFilterQuery, iaMetricText, iaCostText } from '../utils/iaConsumo.ts'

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


test('teste de integração preserva status conhecidos e normaliza metadados inválidos', () => {
  for (const status of Object.keys(iaTestLabels)) {
    const result = iaTestOutcome({ status, message: 'Metadados verificados', checkedAtUtc: '2026-12-13T12:00:00Z', durationMs: 0, scope: 'metadata' })
    assert.equal(result.status, status)
    assert.equal(result.durationMs, 0)
  }
  const result = iaTestOutcome({ status: 'unknown', message: '', checkedAtUtc: 'invalid', durationMs: -1, scope: '' })
  assert.equal(result.status, 'inconclusive')
  assert.equal(result.checkedAtUtc, null)
  assert.equal(result.durationMs, null)
  for (const durationMs of [NaN, Infinity]) assert.equal(iaTestOutcome({ ...result, durationMs }).durationMs, null)
})


test('filtros de chamadas incluem exclusão de testes e preservam operação como dado', () => {
  const filters = { from: '2026-12-01', to: '2026-12-13', module: '', provider: '', model: '', operation: 'a+b&c', tests: 'exclude' as const }
  const query = new URLSearchParams(iaCallFilterQuery(filters))
  assert.equal(query.get('tests'), 'exclude')
  assert.equal(query.get('operation'), 'a+b&c')
  assert.throws(() => iaCallFilterQuery({ ...filters, tests: 'invalid' as 'exclude' }))
})
test('métricas sem cobertura nunca viram zero e custos mantêm moeda e zero real', () => {
  assert.equal(iaMetricText({ total: null, samples: 0 }), 'Não informado pelo provedor')
  assert.equal(iaMetricText({ total: 0, samples: 0 }), 'Não informado pelo provedor')
  assert.equal(iaMetricText({ total: 0, samples: 1 }), '0')
  assert.equal(iaCostText({ currency: 'USD', total: 0.03, samples: 1 }), 'USD 0,03')
  assert.equal(iaCostText({ currency: 'BRL', total: 0, samples: 1 }), 'BRL 0')
})


test('custos decimais serializados como texto preservam até 12 casas sem perda', () => {
  assert.equal(iaCostText({ currency: 'USD', total: '1234567890123456.123456789012', samples: 1 }), 'USD 1.234.567.890.123.456,123456789012')
  assert.equal(iaCostText({ currency: 'USD', total: '0.000000000001', samples: 1 }), 'USD 0,000000000001')
  assert.equal(iaCostText({ currency: 'USD', total: '0.000000000000', samples: 1 }), 'USD 0')
})

test('comparação preserva moeda, precisão, amostras e modelo solicitado', () => {
  const group = (requestedModel: string, total: string, samples: number) => ({
    requestedModel, model: null, day: '2026-12-01', module: 'studio', provider: 'cursor', isTest: false, operation: 'voz',
    totals: { attempts: 2, succeeded: 1, cancelled: 0, failed: 1, totalTokens: { samples, total: samples ? 0 : null },
      costs: [{ currency: 'USD', total, samples: 1 }, { currency: 'BRL', total: '0', samples: 1 }] }
  })
  const groups = [group('a','1234567890123456.000000000001',0),group('b','0.000000000002',1)] as Parameters<typeof iaCompare>[0]
  const [row] = iaCompare(groups,'module')
  assert.equal(row!.costs.get('USD')!.total,'1234567890123456.000000000003')
  assert.equal(row!.costs.get('BRL')!.samples,2)
  assert.deepEqual(row!.tokens,{total:0,samples:1})
  assert.equal(iaCompare(groups,'model').length,2)
  assert.equal(iaCompare(groups,'model')[0]!.tokens.total,null)
  assert.equal(iaCompare(groups,'day')[0]!.attempts,4)
})
