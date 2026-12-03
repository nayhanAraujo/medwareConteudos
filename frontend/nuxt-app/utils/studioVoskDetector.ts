import type { KaldiRecognizer, Model } from 'vosk-browser'
import type { RecognizerMessage } from 'vosk-browser/dist/interfaces'
import { createWakeMatch } from './studioWakeMatch'

export interface StudioWakeDetector {
  process(pcm: Int16Array): void
  reset(): void
  terminate(): void
}

export async function createVoskDetector(url: string, detected: () => void, failed: () => void): Promise<StudioWakeDetector> {
  const { Model: VoskModel } = await import('vosk-browser')
  const model: Model = new VoskModel(url, -2)
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('O modelo de voz demorou para carregar.')), 60000)
      model.on('load', message => {
        clearTimeout(timeout)
        if (message.event === 'load' && message.result) resolve()
        else reject(new Error('Modelo de voz inválido.'))
      })
      model.on('error', () => { clearTimeout(timeout); reject(new Error('Falha ao carregar o modelo de voz.')) })
    })
  } catch (error) {
    model.terminate()
    throw error
  }
  let recognizer: KaldiRecognizer | null = null
  let generation = 0
  let stopped = false
  let queue: Float32Array[] = []
  let pending = false
  let watchdog: ReturnType<typeof setTimeout> | undefined
  const match = createWakeMatch()

  function terminate() {
    if (stopped) return
    stopped = true
    generation++
    clearTimeout(watchdog)
    queue = []
    model.terminate()
    recognizer = null
  }
  function failure() {
    if (stopped) return
    terminate()
    failed()
  }
  function pump() {
    if (stopped || pending || !recognizer || !queue.length) return
    pending = true
    watchdog = setTimeout(failure, 1500)
    try { recognizer.acceptWaveformFloat(queue.shift()!, 16000) }
    catch { failure() }
  }
  function reset() {
    if (stopped) return
    const current = ++generation
    clearTimeout(watchdog)
    queue = []
    pending = false
    match.reset()
    recognizer?.remove()
    recognizer = new model.KaldiRecognizer(16000)
    const receive = (message: RecognizerMessage) => {
      if (stopped || current !== generation) return
      if (message.event === 'error') { failure(); return }
      clearTimeout(watchdog)
      pending = false
      const text = message.event === 'result' ? message.result.text : message.result.partial
      if (match.sample(text)) {
        queue = []
        detected()
        return
      }
      pump()
    }
    recognizer.on('partialresult', receive)
    recognizer.on('result', receive)
    recognizer.on('error', receive)
  }
  model.on('error', failure)
  try { reset() }
  catch (error) { terminate(); throw error }
  return {
    process(pcm) {
      if (stopped) return
      if (queue.length >= 25) { failure(); return }
      queue.push(Float32Array.from(pcm, sample => sample / 32768))
      pump()
    },
    reset,
    terminate
  }
}
