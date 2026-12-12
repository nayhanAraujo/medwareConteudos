import { stepVoicePhrase } from '~/utils/stepVoicePhrase'

export function useStepVoice(blocked: () => boolean, instruction: Ref<string>, apply: () => void) {
  const phase = ref<'off'|'starting'|'waiting'|'dictating'>('off')
  const available = ref(false)
  const notice = ref('')
  let enabled = true
  let active: SpeechRecognition | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  function close() {
    clearTimeout(timer)
    const previous = active
    active = null
    phase.value = 'off'
    previous?.abort()
  }
  function stop() { enabled = false; close() }
  function start(dictate = false, append = false) {
    if (!available.value || blocked() || document.hidden) return
    close()
    enabled = true
    const Constructor = window.SpeechRecognition || window.webkitSpeechRecognition
    const mic = new Constructor()
    active = mic
    mic.lang = 'pt-BR'
    mic.continuous = true
    mic.interimResults = false
    let consumed = 0
    let replace = dictate && !append
    phase.value = 'starting'
    mic.onstart = () => {
      if (mic !== active) return
      notice.value = ''
      phase.value = dictate ? 'dictating' : 'waiting'
    }
    mic.onresult = async event => {
      if (mic !== active || blocked() || document.hidden) return
      let draft = instruction.value
      for (let i = consumed; i < event.results.length; i++) {
        const result = event.results[i]
        if (!result?.isFinal) break
        consumed = i + 1
        const phrase = stepVoicePhrase(result[0].transcript)
        if (phase.value === 'waiting') {
          if (phrase.kind !== 'wake') continue
          phase.value = 'dictating'
          replace = true
        }
        if (phase.value !== 'dictating') continue
        if (phrase.kind === 'apply') {
          if (replace || !draft.trim()) continue
          close()
          await nextTick()
          if (!enabled || blocked() || document.hidden) return
          apply()
          timer = setTimeout(() => { if (enabled && !active) start() }, 350)
          return
        }
        if (phrase.text) {
          draft = (replace ? phrase.text : draft.trim() + ' ' + phrase.text).trim()
          instruction.value = draft
          replace = false
        }
      }
    }
    mic.onerror = event => {
      if (mic !== active || event.error === 'no-speech') return
      stop()
      notice.value = 'Para usar voz, permita o microfone no navegador e clique em Ativar microfone.'
    }
    mic.onend = () => {
      if (mic !== active) return
      active = null
      const resume = phase.value === 'dictating' && !replace
      phase.value = 'off'
      timer = setTimeout(() => { if (enabled) start(resume, resume) }, 350)
    }
    try { mic.start() } catch {
      stop()
      notice.value = 'Clique em Ativar microfone para iniciar a escuta.'
    }
  }
  function visibility() { if (document.hidden) close(); else if (enabled) start() }
  watch(blocked, value => { if (value) close(); else if (enabled) start() })
  onMounted(() => {
    available.value = !!(window.SpeechRecognition || window.webkitSpeechRecognition)
    document.addEventListener('visibilitychange', visibility)
    start()
  })
  onBeforeUnmount(() => { stop(); document.removeEventListener('visibilitychange', visibility) })
  return { phase, notice, available, start, stop }
}
