import assert from 'node:assert/strict'
import test from 'node:test'
import { nextSessionCheck, sessionIdleMs, storedSessionActivity, webSessionToken } from '../utils/sessionActivity.ts'

const now = 1_800_000_000_000
const jwt = (claims, signature = 'signature') => 'header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.' + signature

test('renovação mantém a identidade da sessão mesmo quando o JWT expira em outro horário', () => {
  const first = webSessionToken(jwt({ mdw_session: 'same', iat: now / 1000, exp: (now + sessionIdleMs) / 1000 }))
  const next = webSessionToken(jwt({ mdw_session: 'same', iat: now / 1000 + 60, exp: (now + sessionIdleMs) / 1000 + 60 }))
  assert.equal(first.key, next.key)
  assert.equal(next.issuedAt - first.issuedAt, 60_000)
  assert.equal(next.expiresAt - next.issuedAt, sessionIdleMs)
  assert.equal(webSessionToken('inválido'), undefined)
})

test('atividade é isolada por sessão e uma data futura nunca amplia o prazo', () => {
  const previous = JSON.stringify({ session: 'previous', at: now })
  assert.equal(storedSessionActivity(previous, 'next', now), 0)
  assert.equal(storedSessionActivity(previous, 'previous', now + 1), now)
  assert.equal(storedSessionActivity(previous, 'previous', now - 1), now - 1)
  assert.equal(storedSessionActivity('{', 'previous', now), 0)
})

test('o próximo despertar respeita inatividade, validade do token e renovação', () => {
  assert.equal(nextSessionCheck(now, now + sessionIdleMs, now + sessionIdleMs + 25_000), sessionIdleMs)
  assert.equal(nextSessionCheck(now + sessionIdleMs, now + sessionIdleMs, now + sessionIdleMs + 25_000), 0)
  assert.equal(nextSessionCheck(now, now + sessionIdleMs, now + 120_000, now + 30_000), 30_000)
  assert.equal(nextSessionCheck(now, now + sessionIdleMs, now + 10_000, now + 30_000), 10_000)
})
