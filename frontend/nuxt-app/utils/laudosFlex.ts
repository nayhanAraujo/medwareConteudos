const begin = '%%?INI?%%'
const end = '%%?FIM?%%'
const charset = new TextDecoder('iso-8859-15', { fatal: true, ignoreBOM: true })
const alphabet = charset.decode(Uint8Array.from({ length: 256 }, (_, i) => i))
const codes = new Map(Array.from(alphabet, (character, i) => [character, i]))

export function decodeFlex(original: Uint8Array) {
  return charset.decode(Uint8Array.from(original, byte => (byte + 3) & 255))
}

export function encodeFlex(text: string) {
  const bytes = new Uint8Array(text.length)
  let i = 0
  for (const character of text) {
    const code = codes.get(character)
    if (code === undefined) {
      throw new Error(`O caractere “${character}” não é compatível com ISO-8859-15.`)
    }
    bytes[i++] = (code - 3) & 255
  }
  return bytes
}

export interface FlexFunction {
  recordId?: number
  recordType?: string
  variable: string
  title: string
  start: number
  end: number
  body: string
  newline: string
}

export interface FlexModel {
  original: Uint8Array
  functions: FlexFunction[]
}

function invalid(): never {
  throw new Error('Estrutura inválida. Confira os blocos TP e os delimitadores das funções do modelo Laudos Flex.')
}

export function readFlex(original: Uint8Array, { allowEmpty = false } = {}): FlexModel {
  if (original[0] === 0x4d && original[1] === 0x5a) {
    throw new Error('Arquivo executável do Windows. Escolha um modelo textual do Laudos Flex.')
  }
  const text = decodeFlex(original)
  const functions: FlexFunction[] = []
  let record: { id: number, type: string, variable: string, title: string, functions: FlexFunction[], hasTemplate: boolean } | undefined
  let recordId = 0
  let pendingFunction = false
  let pendingTemplate = false
  let block: { start: number, editable: boolean, template: boolean, newline: string } | undefined
  // One decoded code unit per byte. Offsets also identify the original encoded slices.
  for (const match of text.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)) {
    const line = match[1]!
    const newline = match[2]!
    const offset = match.index!
    if (block) {
      if (line.trim() !== end) continue
      if (block.template && record) record.hasTemplate = true
      if (block.editable) {
        const raw = text.slice(block.start, offset)
        record!.functions.push({
          recordId: record!.id, recordType: record!.type, variable: '', title: '', start: block.start, end: offset,
          body: raw.replace(/(?:\r\n|\r|\n)$/, '').replace(/\r\n|\r/g, '\n'),
          newline: block.newline
        })
      }
      block = undefined
    } else if (line.trim() === begin && newline) {
      block = { start: offset + line.length + newline.length, editable: pendingFunction, template: pendingTemplate, newline }
      pendingFunction = pendingTemplate = false
    } else if (pendingFunction || pendingTemplate || line.trim() === end) {
      invalid()
    } else if (line.startsWith('TP:')) {
      if (record || !line.slice(3).trim()) invalid()
      record = { id: recordId++, type: line.slice(3).trim(), variable: '', title: '', functions: [], hasTemplate: false }
    } else if (line === 'F-TP:#') {
      if (!record) invalid()
      for (const fn of record.functions) {
        fn.variable = record.variable
        fn.title = record.title
        functions.push(fn)
      }
      record = undefined
    } else if (line.startsWith('TFUNCAO:')) {
      if (!record || line !== 'TFUNCAO:#') invalid()
      pendingFunction = true
    } else if (line === 'TMODELO:#') {
      pendingTemplate = true
    } else if (record && line.startsWith('VAR:')) {
      record.variable = line.slice(4).trim()
    } else if (record && line.startsWith('TIT:')) {
      record.title = line.slice(4).trim()
    }
  }
  // A legacy final impression record ends at EOF after its framed RTF template.
  const finalImpression = record?.type === 'IM' && record.hasTemplate && !record.functions.length
  if (block || pendingFunction || pendingTemplate || (record && !finalImpression) || (!functions.length && !allowEmpty)) invalid()
  return { original, functions }
}

export function writeFlex(model: FlexModel, edits: ReadonlyMap<number, string>) {
  const parts: Uint8Array[] = []
  let cursor = 0
  for (const fn of model.functions) {
    const body = edits.get(fn.start)?.replace(/\r\n|\r/g, '\n')
    if (body === undefined || body === fn.body) continue
    if (body.split('\n').some(line => line.trim() === end || line.trim() === begin)) {
      throw new Error('O corpo contém uma linha reservada aos delimitadores do modelo.')
    }
    parts.push(model.original.subarray(cursor, fn.start))
    parts.push(encodeFlex(body ? body.replaceAll('\n', fn.newline) + fn.newline : ''))
    cursor = fn.end
  }
  parts.push(model.original.subarray(cursor))
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

export function flexCopyName(name: string) {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) + '-editado' + name.slice(dot) : name + '-editado.dll'
}
