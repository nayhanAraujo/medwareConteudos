export type FlexFolder = FileSystemDirectoryHandle & {
  values(): AsyncIterableIterator<FileSystemHandle>
}

function backupPrefix(originalName: string, now: Date) {
  const basename = originalName.replace(/\.dll$/i, '')
  const stem = Array.from(basename).slice(0, 80).join('')
  const stamp = now.toISOString().slice(0, 23).replace(/[:.]/g, '-')
  return `${stem}-backup-${stamp}Z`
}

export async function saveFlexBackup(
  folder: FileSystemDirectoryHandle,
  originalName: string,
  bytes: Uint8Array<ArrayBuffer>,
  { now = new Date(), uniqueId = () => crypto.randomUUID(), signal }: {
    now?: Date
    uniqueId?: () => string
    signal?: AbortSignal
  } = {}
) {
  const prefix = backupPrefix(originalName, now)
  for (let attempt = 0; attempt < 5; attempt++) {
    signal?.throwIfAborted()
    const name = `${prefix}-${uniqueId()}.bkp`
    if (name.toLowerCase() === originalName.toLowerCase()) continue
    try {
      await folder.getFileHandle(name)
      continue
    } catch (error) {
      if (error instanceof DOMException && error.name === 'TypeMismatchError') continue
      if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error
    }

    signal?.throwIfAborted()
    const handle = await folder.getFileHandle(name, { create: true })
    let stream: FileSystemWritableFileStream | undefined
    try {
      signal?.throwIfAborted()
      stream = await handle.createWritable()
      await stream.write(bytes)
      signal?.throwIfAborted()
      await stream.close()
    } catch (error) {
      await stream?.abort().catch(() => {})
      try {
        const current = await folder.getFileHandle(name)
        if (await current.isSameEntry(handle) && (await current.getFile()).size === 0) await folder.removeEntry(name)
      } catch {
        // Failure to clean up an empty entry must not replace the original write error.
      }
      throw error
    }
    signal?.throwIfAborted()
    return name
  }
  throw new Error('Não foi possível gerar um nome livre para o backup.')
}
