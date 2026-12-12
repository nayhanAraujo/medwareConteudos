export function stepVoicePhrase(text: string) {
  const normalized = text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()
  if (/^aplicar\s+alteracao[.!?]?$/u.test(normalized)) return { kind: 'apply' } as const
  const wake = /^ol[aá][\s,]+assistente\b[\s,.:;!?-]*/iu.exec(text.trim())
  if (wake) return { kind: 'wake', text: text.trim().slice(wake[0].length) } as const
  return { kind: 'text', text: text.trim() } as const
}
