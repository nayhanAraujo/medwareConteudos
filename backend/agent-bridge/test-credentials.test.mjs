import test from 'node:test'
import assert from 'node:assert/strict'
import { catalogStatus, errorStatus } from './test-credentials.mjs'
test('catalog authenticates only listed models and never invents denied access for absent aliases', () => {
  assert.equal(catalogStatus([{ id: 'composer', aliases: ['selected'] }], 'selected'), 'validated')
  assert.equal(catalogStatus([], 'selected'), 'inconclusive')
  assert.equal(catalogStatus(null, 'selected'), 'inconclusive')
})
test('errors use codes rather than returning provider messages or secrets', () => {
  assert.equal(errorStatus({ status: 401, message: 'secret' }), 'credential_rejected')
  assert.equal(errorStatus({ status: 403 }), 'model_denied')
  assert.equal(errorStatus({ status: 429 }), 'rate_limited')
  assert.equal(errorStatus({ message: 'invalid api key secret' }), 'unavailable')
})
