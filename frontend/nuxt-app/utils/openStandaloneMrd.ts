import { readMrd } from './mrdCodec.ts'
import { standaloneMrdSource } from './mrdSources.ts'

export async function openStandaloneMrd(file: File) {
  if (file.size > 20 * 1024 * 1024) throw Error('Escolha um arquivo de até 20 MB.')
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (extension !== 'mrd' && extension !== 'json') throw Error('Escolha um MRD do Flex ou um JSON MDocumento do LaudosUX.')
  const target = extension === 'mrd' ? 'flex' : 'ux'
  const document = readMrd(new Uint8Array(await file.arrayBuffer()), target)
  return { document, source: standaloneMrdSource(file.name, target, document) }
}
