import { isWakePhraseOnly } from '~/utils/studioWakeMatch'
import type { CampoScript } from '~/types/voice'
import type { StudioWakeDetector } from '~/utils/studioVoskDetector'
import { bufferWakeFrame, studioMicLevel, wakePcm16 } from '~/utils/studioWakeAudio'
import { HubConnectionBuilder, HttpTransportType, LogLevel } from '@microsoft/signalr'
import type { HubConnection } from '@microsoft/signalr'

type VoiceSelection = { revision: number; sectionId: string | null; itemId: string | null }

export function useRealtimeVoice(options?: { confirmPositions?: () => void; interactiveChoices?: boolean; onNormality?:(text:string)=>void; draftId?: () => string | null | undefined; onDraft?: (draft: unknown, applied: boolean) => void; onTemporaryChange?: (before: CampoScript[]) => void; onChoice?: (choice: unknown) => void; onBlocked?: (block: unknown) => void; summarize?: (name: string, result: any) => string; selection?: () => VoiceSelection | undefined; audioSuspended?: () => boolean; wakeBlocked?: () => boolean }) {
  let positionsRequested = false
  const config = useRuntimeConfig()
  const auth = useAuthStore()
  const store = useVoiceSessionStore()
  const connected = ref(false)
  const listening = ref(false)
  const starting = ref(false)
  const saving = ref(false)
  const error = ref('')
  const wakeLoadFailed = ref(false)
  const measureNotice = ref('')
  const speaking = ref(false)
  const processing = ref(false)
  const turnPending = ref(false)
  const wakeAvailable = String(config.public.studioWakeEnabled) === 'true' && !!config.public.studioWakeModel
  const wakeState = ref<'off' | 'initializing' | 'waiting' | 'command' | 'processing'>('off')
  async function confirmWhenIdle() {
    if (!positionsRequested || turnPending.value || speaking.value || processing.value || wakeState.value === 'command' || wakeState.value === 'processing') return
    positionsRequested = false
    await nextTick()
    options?.confirmPositions?.()
  }

  watch([turnPending,speaking,processing,wakeState], confirmWhenIdle, {flush:'sync'})
  const wakeDeadline = ref(0)
  const micLevel = ref(0)
  const appliedChanges = ref(0)
  let detector: StudioWakeDetector | null = null
  let detectorGeneration = 0
  let detectorSuspended = false
  let wakeBuffer: ArrayBuffer[] = []
  let wakeQueue: ArrayBuffer[] = []
  let wakeTimer: ReturnType<typeof setTimeout> | undefined
  let wakePump: ReturnType<typeof setTimeout> | undefined
  const wakeNotice = ref('')
  let wakeTurnId = ''
  let wakeTurnSequence = 0
  let wakeInputClosed = false
  const wakeTurns = new Map<string, { kind?: 'greeting' | 'instruction'; ended: boolean; settled: boolean; windowOpened?: boolean }>()
  let wakeDraining = false
  const activeTools = new Set<string>()
  const revision = ref(0)
  const activity = ref<string[]>([])
  const proposal = ref<{ proposalId: string; revision: number; modeloId: number; nome: string } | null>(null)
  let connection: HubConnection | null = null
  let stream: MediaStream | null = null
  let context: AudioContext | null = null
  let node: AudioWorkletNode | null = null
  let muted: GainNode | null = null
  let sequence = 0
  let inFlight = 0
  let disposed = false
  let capturing = false
  let pausing = false
  let sessionId: string | null = null
  const uploads = new Set<Promise<void>>()
  const note = (s: string) => { activity.value = [s, ...activity.value].slice(0, 15) }
  const actionName = (name: string) => (({consultar_rascunho:'Consultar rascunho', buscar_medidas:'Buscar medidas', criar_secao:'Criar seção', organizar_secao:'Organizar seção', incluir_medidas:'Incluir medidas e dependências', mover_medida:'Mover medida', mover_medida_selecionada:'Mover medida selecionada', desfazer_alteracao:'Desfazer alteração', refazer_alteracao:'Refazer alteração', preparar_salvamento:'Preparar salvamento'} as Record<string,string>)[name] || 'Atualizar rascunho')
  const belongs = (e: { sessionId: string }) => e.sessionId === sessionId && (!!options?.draftId?.() || store.sessionId === sessionId)

  function audio(frame: ArrayBuffer) {
    if (!connection || !sessionId || !connected.value) return
    if (inFlight >= 16) {
      error.value = 'O envio de áudio ficou atrasado. A sessão foi interrompida; o rascunho foi preservado.'
      void stop()
      return
    }
    const bytes = new Uint8Array(frame)
    const base64 = btoa(String.fromCharCode(...bytes))
    inFlight++
    const pending: Promise<void> = connection.invoke<void>('AppendAudio', { sessionId, sequence: sequence++, audio: base64 })
      .catch(() => { error.value = 'O áudio foi interrompido. Retome a sessão; seu rascunho foi preservado.'; void stop() })
      .finally(() => { inFlight--; uploads.delete(pending) })
    uploads.add(pending)
  }

  function waiting() {
    clearTimeout(wakeTimer)
    wakeDeadline.value = 0
    micLevel.value = 0
    clearTimeout(wakePump)
    wakeTurnId = ''
    wakeInputClosed = false
    wakeTurns.clear()
    wakeDraining = false
    wakeQueue = []
    wakeBuffer = []
    detector?.reset()
    detectorSuspended = false
    if (detector) wakeState.value = 'waiting'
    const selection = options?.selection?.()
    if (detector && selection) void setContext(selection).catch(() => {})
  }

  function disableWake() {
    detectorGeneration++
    detector?.terminate()
    detector = null
    waiting()
    wakeState.value = 'off'
  }

  function drainWakeQueue() {
    if (wakeState.value !== 'command' && wakeState.value !== 'processing') return
    while (wakeQueue.length && inFlight < 8) audio(wakeQueue.shift()!)
    if (wakeQueue.length) wakePump = setTimeout(drainWakeQueue, 12)
    else wakeDraining = false
  }

  async function wakeDetected() {
    if (wakeState.value !== 'waiting' || !connected.value || options?.wakeBlocked?.() || options?.audioSuspended?.() ||
      proposal.value || turnPending.value || processing.value) {
      if (wakeState.value === 'waiting') detector?.reset()
      return
    }
    wakeQueue = wakeBuffer.splice(0)
    wakeState.value = 'command'
    wakeNotice.value = ''
    wakeInputClosed = false
    wakeDraining = true
    const generation = detectorGeneration
    try {
      const selection = options?.selection?.()
      if (selection) await connection?.invoke('SetContext', selection)
      if (generation !== detectorGeneration || wakeState.value !== 'command') return
      detector?.reset()
      drainWakeQueue()
      openWakeWindow()
    } catch {
      waiting()
      error.value = 'O alvo mudou. Selecione novamente e diga Olá, assistente.'
    }
  }

  function openWakeWindow() {
    clearTimeout(wakeTimer)
    wakeState.value = 'command'
    wakeInputClosed = false
    wakeDeadline.value = Date.now() + 8000
    wakeTimer = setTimeout(() => {
      if (!detector) return
      waiting()
      turnPending.value = false
      wakeNotice.value = 'Não ouvi uma instrução. Diga “Olá, assistente” para tentar novamente.'
    }, 8000)
  }

  function wakeTurn(id: string) {
    let turn = wakeTurns.get(id)
    if (!turn) {
      turn = { ended:false, settled:false }
      wakeTurns.set(id, turn)
    }
    return turn
  }

  function finishWakeTurn(id: string) {
    const turn = wakeTurns.get(id)
    if (!turn || !detector || !['command', 'processing'].includes(wakeState.value)) return
    if (turn.kind === 'instruction' && turn.ended && id === wakeTurnId) {
      wakeInputClosed = true
      wakeState.value = 'processing'
    }
    if (turn.kind === 'greeting' && turn.ended && id === wakeTurnId && !turn.windowOpened) {
      turn.windowOpened = true
      turnPending.value = false
      openWakeWindow()
    } else if (turn.kind === 'instruction' && turn.settled && turn.ended && id === wakeTurnId) {
      turnPending.value = false
      waiting()
    }
  }

  const voiceReplies = ref(false)
  const replying = ref(false)
  const replyWarning = ref('')
  let speechGroup = ''
  let lastDocument = ''
  let replyRequest: AbortController | null = null
  let playback: AudioBufferSourceNode | null = null
  let loudFrames = 0

  function interruptReply() {
    replyRequest?.abort()
    replyRequest = null
    playback?.stop()
    playback = null
    replying.value = false
    loudFrames = 0
  }

  watch(voiceReplies, () => {
    interruptReply()
    replyWarning.value = ''
  }, { flush: 'sync' })

  async function acknowledge(event: { operation?: string; speechGroup?: string }) {
    const audioContext = context
    if (!voiceReplies.value || !audioContext || !listening.value || speaking.value ||
        !event.operation || !speechGroup || event.speechGroup !== speechGroup || options?.audioSuspended?.()) return
    interruptReply()
    const request = new AbortController()
    replyRequest = request
    replyWarning.value = ''
    const base = String(config.public.apiBase || '').replace(/\/$/, '')
    try {
      const response = await fetch(base + '/api/voice/realtime/reply/' + encodeURIComponent(event.operation), {
        method: 'POST', signal: request.signal, headers: { Authorization: 'Bearer ' + auth.token }
      })
      if (!response.ok) throw new Error('TTS')
      const buffer = await audioContext.decodeAudioData(await response.arrayBuffer())
      if (request.signal.aborted || audioContext !== context || options?.audioSuspended?.()) return
      const source = audioContext.createBufferSource()
      source.buffer = buffer
      source.connect(audioContext.destination)
      source.onended = () => {
        source.disconnect()
        if (playback === source) {
          playback = null
          replying.value = false
        }
      }
      source.start()
      playback = source
      replying.value = true
    } catch {
      if (!request.signal.aborted) replyWarning.value = 'Alteração aplicada. Áudio de confirmação indisponível.'
    } finally {
      if (replyRequest === request) replyRequest = null
    }
  }

  function captureFrame(frame: ArrayBuffer) {
    if (playback || replyRequest) {
      loudFrames = studioMicLevel(frame) >= 0.125 ? loudFrames + 1 : 0
      if (loudFrames >= 2 || options?.audioSuspended?.()) interruptReply()
    }
    if (options?.audioSuspended?.()) {
      micLevel.value = 0
      wakeBuffer = []
      if (!detectorSuspended) detector?.reset()
      detectorSuspended = true
      return
    }
    if (options?.interactiveChoices && (wakeState.value === 'command' || (wakeState.value === 'off' && listening.value)))
      micLevel.value = studioMicLevel(frame)
    if (wakeState.value === 'off') { audio(frame); return }
    if (wakeState.value === 'command' || (wakeState.value === 'processing' && !wakeInputClosed)) {
      if (wakeDraining) {
        if (wakeQueue.length >= 75) { error.value = 'O envio da instrução atrasou.'; void stop(); return }
        wakeQueue.push(frame)
      } else audio(frame)
      return
    }
    if (wakeState.value === 'processing') return
    if (wakeState.value !== 'waiting' || !detector) return
    if (options?.wakeBlocked?.() || proposal.value) {
      wakeBuffer = []
      if (!detectorSuspended) detector?.reset()
      detectorSuspended = true
      return
    }
    detectorSuspended = false
    bufferWakeFrame(wakeBuffer, frame)
    detector.process(wakePcm16(frame))
  }

  async function releaseMicrophone() {
    interruptReply()
    speechGroup = ''
    listening.value = false
    micLevel.value = 0
    node?.disconnect(); muted?.disconnect()
    stream?.getTracks().forEach(t => t.stop())
    stream = null; node = null; muted = null
    const old = context; context = null
    if (old && old.state !== 'closed') await old.close()
  }

  async function listen() {
    if (!connected.value || listening.value || capturing || pausing) return
    capturing = true
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
      if (disposed || !connected.value) { await releaseMicrophone(); return }
      context = new AudioContext()
      await context.audioWorklet.addModule('/audio/realtime-worklet.js')
      if (disposed || !connected.value || !context) { await releaseMicrophone(); return }
      await context.resume()
      node = new AudioWorkletNode(context, 'studio-realtime-pcm')
      node.port.onmessage = e => { if (e.data instanceof ArrayBuffer) captureFrame(e.data) }
      muted = context.createGain(); muted.gain.value = 0
      context.createMediaStreamSource(stream).connect(node).connect(muted).connect(context.destination)
      listening.value = true
    } catch {
      await releaseMicrophone()
      error.value = 'Não foi possível abrir o microfone. Verifique a permissão e utilize HTTPS.'
    } finally { capturing = false }
  }

  async function pause() {
    interruptReply()
    if (wakeState.value !== 'off') { await stop(); return }
    if (!listening.value || !node || pausing) return
    pausing = true
    const worklet = node
    await new Promise<void>(resolve => {
      const timeout = setTimeout(resolve, 500)
      worklet.port.onmessage = e => {
        if (e.data instanceof ArrayBuffer) audio(e.data)
        if (e.data === 'flushed') { clearTimeout(timeout); resolve() }
      }
      worklet.port.postMessage('flush')
    })
    await releaseMicrophone()
    // Feed trailing silence so server VAD can finish the last phrase without manual commit.
    for (let i = 0; i < 15 && connected.value; i++) {
      audio(new ArrayBuffer(1920))
      await new Promise(resolve => setTimeout(resolve, 40))
    }
    note('Microfone pausado. As ações pendentes continuam sendo processadas.')
    pausing = false
  }

  async function start(modeloId: number | null = null, openMicrophone = true) {
    if (starting.value || connected.value || (!store.sessionId && !options?.draftId?.())) return
    starting.value = true; error.value = ''; measureNotice.value = ''; activity.value = []; proposal.value = null
    wakeLoadFailed.value = false
    activeTools.clear();processing.value=false
    sequence = 0; revision.value = 0; sessionId = options?.draftId?.() ? crypto.randomUUID() : store.sessionId
    const base = String(config.public.apiBase || '').replace(/\/$/, '')
    const hub = new HubConnectionBuilder()
      .withUrl(`${base}/api/voice/realtime/hub`, { transport: HttpTransportType.WebSockets, accessTokenFactory: () => auth.token || '' })
      .configureLogging(LogLevel.None) // Avoid bearer tokens/query strings in browser logs.
      .build()
    connection = hub
    hub.on('SessionReady', e => {
      if (!belongs(e)) return
      connected.value = true; revision.value = e.revision
      lastDocument = JSON.stringify(e.draft?.document ?? null)
      if (e.draft) options?.onDraft?.(e.draft, false)
      else { store.updateCamposScript(e.camposScriptJson,e.documentHash); store.revision = e.revision }
    })
    hub.on('DraftUpdated', e => {
      if (!belongs(e) || e.revision <= revision.value) return
      if (e.draft) {
        revision.value = e.revision
        options?.onDraft?.(e.draft, true)
        const snapshot = JSON.stringify(e.draft.document ?? null)
        if (snapshot !== lastDocument) void acknowledge(e)
        lastDocument = snapshot
        appliedChanges.value++
        return
      }
      const parsed = JSON.parse(e.camposScriptJson)
      if (!Array.isArray(parsed.camposScript)) { error.value = 'Resposta de rascunho inválida.'; void stop(); return }
      const before = store.camposScript.camposScript
      const changed = JSON.stringify(before) !== JSON.stringify(parsed.camposScript)
      revision.value = e.revision; store.updateCamposScript(e.camposScriptJson,e.documentHash); proposal.value = null
      store.revision = e.revision
      if (changed) {
        options?.onTemporaryChange?.(before)
        void acknowledge(e)
        appliedChanges.value++
      }
    })
    hub.on('SpeechState', e => {
      if (!belongs(e)) return
      if (e.speaking) {
        interruptReply()
        speechGroup = e.speechGroup || ''
        replyWarning.value = ''
      }
      speaking.value = e.speaking
      if (e.speaking) turnPending.value = true
      if (!detector || !['command', 'processing'].includes(wakeState.value)) return
      if (e.speaking) {
        wakeTurnId = e.turnId || 'speech-' + ++wakeTurnSequence
        wakeTurn(wakeTurnId)
        clearTimeout(wakeTimer)
        wakeDeadline.value = 0
      } else {
        const id = e.turnId || wakeTurnId
        wakeTurn(id).ended = true
        // Bound a stalled provider event without shortening the spoken instruction.
        if (id === wakeTurnId) {
          clearTimeout(wakeTimer)
          wakeTimer = setTimeout(() => {
            if (!detector) return
            waiting()
            turnPending.value = false
            wakeNotice.value = 'A instrução demorou para ser confirmada. Confira o modelo antes de tentar novamente.'
          }, 30000)
        }
        finishWakeTurn(id)
      }
    })
    hub.on('TurnSettled', e => {
      if (!belongs(e)) return
      if (!detector) { if (!speaking.value) turnPending.value = false; return }
      const id = e.turnId || wakeTurnId
      wakeTurn(id).settled = true
      finishWakeTurn(id)
    })
    hub.on('ChoiceRequested', e => { if (belongs(e)) { turnPending.value = false; measureNotice.value = ''; if (e.draft) options?.onDraft?.(e.draft, false); options?.onChoice?.(e); if (detector) waiting() } })
    hub.on('Transcript', e => {
      if (!belongs(e)) return
      if (options?.confirmPositions && isStudioPositionCommand(e.text)) {
        positionsRequested = true
        void confirmWhenIdle()
      }
      if (detector && ['command','processing'].includes(wakeState.value)) {
        const id = e.turnId || wakeTurnId
        const turn = wakeTurn(id)
        if (!turn.kind) {
          turn.kind = isWakePhraseOnly(e.text) ? 'greeting' : 'instruction'
          finishWakeTurn(id)
        }
      }
      store.addHistory({ at: new Date().toISOString(), transcript: e.text, sttSource: 'server', summary: 'Fala recebida em tempo real' })
    })
    hub.on('ToolStarted', e => {
      if (!belongs(e)) return
      activeTools.add(e.callId)
      processing.value = true
      if (e.name === 'mover_medida_selecionada') measureNotice.value = ''
      note(`Aplicando: ${actionName(e.name)}`)
    })
    hub.on('ToolCompleted', e => { if (belongs(e)) {activeTools.delete(e.callId);processing.value=activeTools.size>0;if(e.result?.status==='awaiting_user_choice'){turnPending.value=false;if(detector)waiting()}if(e.name==='revisar_normalidade' && typeof e.result?.instruction==='string')options?.onNormality?.(e.result.instruction);if(e.name==='buscar_medidas')measureNotice.value=e.result?.status==='measure_not_found'?(e.result.message || 'Não encontrei essa medida no catálogo.'):'';note(options?.summarize?.(e.name,e.result) || e.result?.message || `Concluído: ${actionName(e.name)}`)} })
    hub.on('ToolFailed', e => {
      if (!belongs(e)) return
      activeTools.delete(e.callId)
      processing.value = activeTools.size > 0
      if (e.result?.code === 'measure_in_use') options?.onBlocked?.(e.result.details)
      const message = e.result?.message || 'Não foi possível aplicar a ação; o rascunho foi preservado.'
      if (e.name === 'mover_medida_selecionada') measureNotice.value = message
      else note(message)
    })
    hub.on('SaveProposed', e => { if (belongs(e) && e.revision === revision.value) proposal.value = e })
    hub.on('SaveCompleted', e => { if (belongs(e)) { saving.value = false; proposal.value = null; note('Modelo salvo no banco.') } })
    hub.on('SaveFailed', e => { if (belongs(e)) { saving.value = false; error.value = e.message } })
    hub.on('SessionClosed', e => { if (connection === hub && belongs(e)) { error.value = `${e.message} Código: ${e.code}`; void stop() } })
    hub.onclose(() => {
      if (connection !== hub) return
      connection = null; connected.value = false; speaking.value = false; proposal.value = null; saving.value = false
      turnPending.value = false
      disableWake()
      activeTools.clear();processing.value=false
      error.value ||= 'Conexão encerrada. Seu rascunho foi preservado; conecte novamente para continuar.'
      void releaseMicrophone()
    })
    try {
      await hub.start()
      if (disposed) { await hub.stop(); return }
      await hub.invoke('StartSession', { sessionId, modeloId, rascunhoId: options?.draftId?.() || null, interactiveChoices: options?.interactiveChoices === true, wakeMode: wakeState.value !== 'off' })
      if (connection !== hub || disposed) return
      if (!connected.value) throw new Error('A sessão não confirmou sua configuração.')
      const selection = options?.selection?.()
      if (selection) await setContext(selection)
      if (openMicrophone) await listen()
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'Não foi possível conectar ao agente.'
      await stop()
    } finally { starting.value = false }
  }

  async function enableWake(modeloId: number | null = null) {
    if (!wakeAvailable || wakeState.value !== 'off' || connected.value || starting.value) return
    wakeState.value = 'initializing'
    error.value = ''
    wakeLoadFailed.value = false
    wakeNotice.value = ''
    const generation = ++detectorGeneration
    try {
      const { createVoskDetector } = await import('~/utils/studioVoskDetector')
      const ready = await createVoskDetector(String(config.public.studioWakeModel),
        () => { if (generation === detectorGeneration) void wakeDetected() },
        () => {
          if (generation !== detectorGeneration) return
          error.value = 'A detecção de Olá, assistente atrasou ou falhou. Use a ativação manual.'
          void stop()
        })
      if (generation !== detectorGeneration) { ready.terminate(); return }
      detector = ready
      await start(modeloId, false)
      if (!connected.value || generation !== detectorGeneration) return
      waiting()
      await listen()
      if (!listening.value) await stop()
    } catch {
      if (generation !== detectorGeneration) return
      wakeLoadFailed.value = true
      error.value = 'Não foi possível carregar o modelo de voz. Confira a URL e publique o pacote Vosk v2. Use a ativação manual para continuar.'
      await stop()
    }
  }

  async function confirmSave() {
    const value = proposal.value
    if (!connection || !value || !connected.value || saving.value) return
    saving.value = true
    try { await connection.invoke('ConfirmSave', { sessionId, proposalId: value.proposalId, revision: value.revision }) }
    catch (e) { saving.value = false; error.value = e instanceof Error ? e.message : 'Falha ao confirmar salvamento.' }
  }
  async function setContext(value: VoiceSelection) {
    if (wakeState.value === 'command' || wakeState.value === 'processing') return
    if (connected.value && connection) await connection.invoke('SetContext', value)
  }

  async function stop() {
    positionsRequested = false
    disableWake()
    const hub = connection
    connection = null; connected.value = false; proposal.value = null; speaking.value = false; saving.value = false
    turnPending.value = false
    activeTools.clear();processing.value=false
    await releaseMicrophone()
    // No reconnect/replay: losing this connection cancels unfinished operations on the server.
    if (hub) { try { if(hub.state === 'Connected') await hub.invoke('StopSession') } catch { /* Disconnected sessions are also stopped server-side. */ } finally { await hub.stop() } }
  }
  function onVisibilityChange() {
    if (document.hidden && wakeState.value !== 'off') void stop()
  }
  onMounted(() => document.addEventListener('visibilitychange', onVisibilityChange))
  onBeforeUnmount(() => { disposed = true; document.removeEventListener('visibilitychange', onVisibilityChange); void stop() })
  return { connected, listening, starting, saving, speaking, processing, turnPending, error, wakeLoadFailed, measureNotice, activity, proposal, revision, start, pause, listen, stop, confirmSave, setContext, wakeAvailable, wakeState, wakeNotice, wakeDeadline, micLevel, appliedChanges, enableWake, voiceReplies, replying, replyWarning }
}
