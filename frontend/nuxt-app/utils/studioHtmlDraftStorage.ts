import { applyHtmlCommand, type HtmlCommand, type HtmlDraft } from './studioHtmlDraft.ts'

async function withDraft<T>(owner: number, mode: IDBTransactionMode,
  run: (store: IDBObjectStore, current?: HtmlDraft) => T): Promise<T> {
  if (!Number.isSafeInteger(owner) || owner <= 0) throw new Error('Entre no Studio para abrir o rascunho HTML.')
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('studio-html', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('drafts')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('drafts', mode)
      const store = transaction.objectStore('drafts')
      const read = store.get(owner)
      let result: T
      let failure: unknown
      read.onsuccess = () => {
        try { result = run(store, read.result as HtmlDraft | undefined) }
        catch (cause) { failure = cause; transaction.abort() }
      }
      transaction.oncomplete = () => resolve(result)
      transaction.onabort = () => reject(failure ?? transaction.error)
    })
  } finally { db.close() }
}

export const readHtmlDraft = (owner: number) => withDraft(owner, 'readonly', (_, current) => current)

export const openHtmlDraft = (owner: number, draft: HtmlDraft, expected?: HtmlDraft) =>
  withDraft(owner, 'readwrite', (store, current) => {
    if (current?.id !== expected?.id || current?.revision !== expected?.revision)
      throw new Error('O rascunho mudou em outra aba. Recarregue antes de substituir.')
    store.put(draft, owner)
    return draft
  })

export const persistHtmlCommand = (owner: number, draftId: string, command: HtmlCommand) =>
  withDraft(owner, 'readwrite', (store, current) => {
    if (!current || current.id !== draftId || current.owner !== owner)
      throw new Error('O rascunho foi trocado em outra aba. Recarregue o editor.')
    const next = applyHtmlCommand(current, command)
    if (next !== current) store.put(next, owner)
    return next
  })
