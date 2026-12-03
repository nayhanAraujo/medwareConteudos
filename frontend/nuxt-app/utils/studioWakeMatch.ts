function normalizeWakeText(text: string) {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('pt-BR').replace(/[^a-z0-9]+/g, ' ').trim()
}

export function containsWakePhrase(text: string) {
  return /(?:^| )ola assistente(?: |$)/.test(normalizeWakeText(text))
}

export function isWakePhraseOnly(text: string) {
  return normalizeWakeText(text) === 'ola assistente'
}

export function createWakeMatch() {
  let detected = false
  return {
    sample(text: string) {
      if (detected || !containsWakePhrase(text)) return false
      detected = true
      return true
    },
    reset() { detected = false }
  }
}
