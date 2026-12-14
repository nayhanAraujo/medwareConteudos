// Catalog only: never creates an agent, sends a prompt or reads workspace files.
import { pathToFileURL } from 'node:url'
export function catalogStatus(models, selected) {
  if (!Array.isArray(models)) return 'inconclusive'
  return models.some(m => m?.id === selected || Array.isArray(m?.aliases) && m.aliases.includes(selected)) ? 'validated' : 'inconclusive'
}
export function errorStatus(error) {
  const code = String(error?.code || '').toLowerCase()
  const name = String(error?.name || '')
  const status = Number(error?.status || error?.statusCode)
  if (status === 401 || name === 'AuthenticationError' || ['unauthenticated', 'unauthorized'].includes(code)) return 'credential_rejected'
  if (status === 403 || code === 'forbidden') return 'model_denied'
  if (status === 429 || name === 'RateLimitError' || code === 'rate_limited') return 'rate_limited'
  return 'unavailable'
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let status = 'not_configured'
  if (process.env.CURSOR_API_KEY?.trim()) {
    try {
      const { Cursor } = await import('@cursor/sdk')
      status = catalogStatus(await Cursor.models.list({ apiKey: process.env.CURSOR_API_KEY }), process.env.CURSOR_MODEL)
    } catch (error) { status = errorStatus(error) }
  }
  process.stdout.write(JSON.stringify({ status }))
}
