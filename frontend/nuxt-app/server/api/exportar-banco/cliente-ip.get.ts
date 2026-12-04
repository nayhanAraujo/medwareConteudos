export default defineEventHandler((event) => {
  const raw = getRequestIP(event, { xForwardedFor: true })
    || event.node.req.socket?.remoteAddress
    || ''

  const ip = normalizeClientIp(raw)
  return { success: true, data: { ip } }
})

function normalizeClientIp(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed === '::1') return '127.0.0.1'
  if (trimmed.startsWith('::ffff:')) return trimmed.slice('::ffff:'.length)
  return trimmed
}
