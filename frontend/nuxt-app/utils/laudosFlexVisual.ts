import { decodeFlex, encodeFlex } from './laudosFlex.ts'

export interface FlexObject {
  id: number; type: string; title: string; variable: string; text: string
  x: number; y: number; width: number; height: number; editable: boolean
  fontFamily?: string; fontSizePoints?: number; bold?: boolean; italic?: boolean
  preText?: string; postText?: string
  hasFunction?: boolean; copiedFrom?: number
  clickScript?: string
  clickEditable?: boolean
}
export interface FlexGuide { id: number; title: string; objects: FlexObject[] }
export type FlexFont = Required<Pick<FlexObject, 'fontFamily' | 'fontSizePoints' | 'bold' | 'italic'>>

interface Field { value: string; start: number; end: number; framed?: boolean; bodyStart?: number; bodyEnd?: number; newline?: string }
interface RecordInfo {
  id: number; type: string; start: number; propsAt: number; end?: number; endFields?: number; functionCount: number
  newline: string; fields: Map<string, Field>
}
const supported = new Set(['LB', 'TX', 'TG', 'CHK', 'BTN'])
const metadata = new Set(['OPC', 'FC', 'VN', 'IM'])
const axes = ['x', 'y', 'width', 'height'] as const

function scan(text: string) {
  const records: RecordInfo[] = []
  let current: RecordInfo | undefined
  let frame = false
  let pending: Field | undefined
  let bodyStart = 0
  for (const line of text.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/g)) {
    const content = line[1]!
    const newline = line[2]!
    const offset = line.index!
    if (frame) {
      if (content.trim() === '%%?FIM?%%') {
        if (pending) {
          pending.value = text.slice(bodyStart, offset).replace(/(?:\r\n|\r|\n)$/, '')
          pending.end = offset + content.length
          pending.framed = true
          pending.bodyStart = bodyStart
          pending.bodyEnd = offset
        }
        frame = false
        pending = undefined
      }
      continue
    }
    if (content.trim() === '%%?INI?%%') {
      frame = true
      bodyStart = offset + content.length + newline.length
      if (pending) pending.newline = newline
      continue
    }
    pending = undefined
    if (content.startsWith('TP:')) {
      current = { id: records.length, type: content.slice(3).trim(), start: offset, propsAt: offset + content.length + newline.length, newline, fields: new Map(), functionCount: 0 }
      records.push(current)
    } else if (content === 'F-TP:#') {
      if (current) {
        current.end = offset + content.length + newline.length
        current.endFields = offset
      }
      current = undefined
    } else if (current) {
      const colon = content.indexOf(':')
      if (colon < 1) continue
      const field = { value: content.slice(colon + 1), start: offset + colon + 1, end: offset + content.length }
      if (content.slice(0, colon) === 'TFUNCAO') current.functionCount++
      current.fields.set(content.slice(0, colon), field)
      if (field.value === '#') pending = field
    }
  }
  return records
}

function objectsByGuide(records: RecordInfo[]) {
  const guides: FlexGuide[] = []
  let objects: FlexObject[] = []
  const functionNames = new Set(records.filter(record => record.fields.has('TFUNCAO'))
    .map(record => record.fields.get('VAR')?.value.trim().toUpperCase()).filter(Boolean))
  for (const record of records) {
    const value = (key: string) => record.fields.get(key)?.value || ''
    // In the legacy format GU terminates its group of controls.
    if (record.type === 'GU') {
      guides.push({ id: record.id, title: value('TXT') || value('TIT'), objects })
      objects = []
    } else if (!metadata.has(record.type)) {
      const mv = value('MV')
      const valid = /^(?:\d{15}|\d{20})$/.test(mv)
      const dims = axes.map((_, i) => Number(mv.slice(i * 5, i * 5 + 5)) || 0)
      objects.push({
        id: record.id, type: record.type, variable: value('VAR'), title: value('TIT'), text: value('TXT'),
        fontFamily: value('NFONTE') || undefined, fontSizePoints: Number(value('TFONTE').replace(',', '.')) || undefined,
        bold: value('NEG').toUpperCase() === 'SIM', italic: value('ITAL').toUpperCase() === 'SIM',
        preText: value('PRETXT'), postText: value('POSTXT'),
        hasFunction: record.fields.has('TFUNCAO') || functionNames.has(value('VAR').trim().toUpperCase()),
        clickScript: record.type === 'BTN' ? record.fields.get('TFUNCAO')?.value.replace(/\r\n|\r/g, '\n') : undefined,
        clickEditable: record.type === 'BTN' && record.functionCount <= 1 && record.endFields !== undefined,
        x: dims[0]!, y: dims[1]!, width: dims[2]!, height: mv.length === 15 ? 150 : dims[3]!,
        editable: supported.has(record.type) && valid
      })
    }
  }
  return guides
}

function variableNames(records: RecordInfo[]) {
  return new Set(records.map(r => r.fields.get('VAR')?.value.trim().toUpperCase()).filter((name): name is string => !!name))
}

export function flexVisualVariableNames(bytes: Uint8Array) {
  return [...variableNames(scan(decodeFlex(bytes)))]
}

export function flexCopyVariable(source: string, reserved: Iterable<string>) {
  const stem = source.trim().toUpperCase().replace(/^VR_/, '').replace(/[^A-Z0-9_]/g, '_')
  const base = `VR_${/^[A-Z]/.test(stem) ? stem : 'CAMPO'}_COPIA`
  const used = new Set(Array.from(reserved, name => name.trim().toUpperCase()))
  let name = base
  for (let suffix = 2; used.has(name); suffix++) name = `${base}_${suffix}`
  return name
}

export function readFlexVisual(bytes: Uint8Array): FlexGuide[] {
  return objectsByGuide(scan(decodeFlex(bytes)))
}

function geometry(o: FlexObject) {
  return axes.map(key => {
    const n = o[key]
    if (!Number.isInteger(n) || n < 0 || n > 99999) throw new Error('A geometria precisa estar entre 0 e 99999 twips.')
    return String(n).padStart(5, '0')
  }).join('')
}

function singleLine(value: string) {
  if (/[\r\n\x00]/.test(value) || value.trim() === '#') throw new Error('Use uma linha de texto sem marcador reservado.')
  return value
}

type Change = { start: number; end: number; value: string }
const textProperties = [
  ['TXT', 'text'], ['PRETXT', 'preText'], ['POSTXT', 'postText']
] as const

function framedText(value: string, newline: string) {
  const normalized = value.replace(/\r\n|\r/g, '\n')
  if (/\x00/.test(normalized) || normalized.split('\n').some(line => /^%%\?(?:INI|FIM)\?%%$/.test(line.trim()))) {
    throw new Error('O texto contém um delimitador reservado do modelo.')
  }
  return ['#', '%%?INI?%%', ...(normalized ? [normalized.replaceAll('\n', newline)] : []), '%%?FIM?%%'].join(newline)
}

function serializeText(type: string, key: string, value: string, newline: string, wasFramed = false) {
  if (type === 'TX' && key === 'TXT') {
    if (/[\r\n]|^\s*\{\\rtf/i.test(value)) throw new Error('O texto curto aceita uma linha de texto simples.')
    return singleLine(value)
  }
  const useBlock = key !== 'TXT' || wasFramed || /[\r\n]|^\s*(?:#|\{\\rtf)/i.test(value)
  return useBlock ? framedText(value, newline) : singleLine(value)
}

function applyChanges(text: string, changes: Change[], start = 0, end = text.length) {
  const parts: string[] = []
  let position = start
  for (const change of changes.sort((a, b) => a.start - b.start)) {
    parts.push(text.slice(position, change.start), change.value)
    position = change.end
  }
  return parts.join('') + text.slice(position, end)
}

function objectChanges(rec: RecordInfo, before: FlexObject, obj: FlexObject) {
  const changes: Change[] = []
  const set = (key: string, value: string) => {
    const field = rec.fields.get(key)
    changes.push(field ? { start: field.start, end: field.end, value } :
      { start: rec.propsAt, end: rec.propsAt, value: key + ':' + value + rec.newline })
  }
  if (axes.some(key => before[key] !== obj[key])) {
    const value = geometry(obj)
    set('MV', rec.fields.get('MV')?.value.length === 15 && obj.height === before.height ? value.slice(0, 15) : value)
  }
  if (obj.variable !== before.variable) set('VAR', singleLine(obj.variable))
  if (obj.title !== before.title) set('TIT', singleLine(obj.title))
  if (obj.fontFamily !== before.fontFamily) set('NFONTE', singleLine(obj.fontFamily ?? 'Arial'))
  if (obj.fontSizePoints !== before.fontSizePoints) set('TFONTE', fontSize(obj.fontSizePoints))
  if (obj.bold !== before.bold) set('NEG', obj.bold ? 'SIM' : 'NAO')
  if (obj.italic !== before.italic) set('ITAL', obj.italic ? 'SIM' : 'NAO')
  for (const [key, property] of textProperties) {
    const value = obj[property] ?? ''
    if (value === (before[property] ?? '')) continue
    set(key, serializeText(obj.type, key, value, rec.newline, rec.fields.get(key)?.framed))
  }
  return changes
}

function clickChange(rec: RecordInfo, before: FlexObject, obj: FlexObject): Change | undefined {
  if (obj.clickScript === before.clickScript) return
  if (!before.clickEditable || obj.clickScript === undefined) throw new Error('O evento Click deste campo não pode ser editado.')
  const body = obj.clickScript.replace(/\r\n|\r/g, '\n')
  if (body.includes('\0') || body.split('\n').some(line => /^%%\?(?:INI|FIM)\?%%$/.test(line.trim()))) {
    throw new Error('O código contém um marcador reservado do modelo.')
  }
  const field = rec.fields.get('TFUNCAO')
  const newline = field?.newline ?? rec.newline
  const content = body ? body.replaceAll('\n', newline) + newline : ''
  if (field?.bodyStart !== undefined && field.bodyEnd !== undefined) {
    return { start: field.bodyStart, end: field.bodyEnd, value: content }
  }
  const offset = rec.endFields!
  return { start: offset, end: offset, value: `TFUNCAO:#${newline}%%?INI?%%${newline}${content}%%?FIM?%%${newline}` }
}
function fontSize(value = 9) {
  if (!Number.isFinite(value) || value < 1 || value > 144) throw new Error('Informe um tamanho entre 1 e 144 pontos.')
  return String(value).replace('.', ',')
}

export function writeFlexVisual(bytes: Uint8Array, guides: FlexGuide[]): Uint8Array {
  const text = decodeFlex(bytes)
  const records = scan(text)
  const originals = objectsByGuide(records)
  const names = variableNames(records)
  const originalObjects = new Map(originals.flatMap(guide => guide.objects.map(obj => [obj.id, obj] as const)))
  const changes: Change[] = []
  if (originals.length !== guides.length) throw new Error('Quantidade de guias inválida.')
  for (const [index, guide] of guides.entries()) {
    const original = originals[index]!
    if (original.id !== guide.id) throw new Error('Guia inválida.')
    const gu = records[guide.id]!
    let additions = ''
    const existing = guide.objects.filter(obj => obj.id >= 0)
    if (existing.length !== original.objects.length) throw new Error('A lista de objetos originais foi alterada.')
    let j = 0
    for (const obj of guide.objects) {
      if (obj.id < 0) {
        const name = obj.variable.trim().toUpperCase()
        if (!supported.has(obj.type) || !/^VR_[A-Z][A-Z0-9_]*$/.test(name) || names.has(name)) throw new Error('Informe uma variável VR_ única para o novo objeto.')
        names.add(name)
        if (obj.copiedFrom !== undefined) {
          const source = originalObjects.get(obj.copiedFrom)
          const rec = records[obj.copiedFrom]
          if (!source?.editable || source.type === 'BTN' || source.hasFunction || source.type !== obj.type || rec?.end === undefined) {
            throw new Error('Esse campo não pode ser copiado.')
          }
          additions += applyChanges(text, objectChanges(rec, source, { ...obj, variable: name }), rec.start, rec.end) + gu.newline
          continue
        }
        const lines = ['TP:' + obj.type, 'TIT:' + singleLine(obj.title), 'VAR:' + name,
          'NFONTE:' + singleLine(obj.fontFamily ?? 'Arial'), 'TFONTE:' + fontSize(obj.fontSizePoints), 'MV:' + geometry(obj)]
        if (obj.bold) lines.push('NEG:SIM')
        if (obj.italic) lines.push('ITAL:SIM')
        for (const [key, property] of textProperties) {
          const value = obj[property]
          if (value) lines.push(key + ':' + serializeText(obj.type, key, value, gu.newline))
        }
        if (obj.type === 'BTN' && obj.clickScript !== undefined) {
          lines.push('TFUNCAO:' + framedText(obj.clickScript, gu.newline))
        }
        additions += [...lines, 'F-TP:#', '', ''].join(gu.newline)
        continue
      }
      const before = original.objects[j++]!
      if (before.id !== obj.id || before.type !== obj.type) throw new Error('Identidade do objeto alterada.')
      if (before.variable !== obj.variable) throw new Error('A variável de um campo importado não pode ser alterada.')
      const rec = records[obj.id]!
      const updates = objectChanges(rec, before, obj)
      const event = clickChange(rec, before, obj)
      if (updates.length && !before.editable) throw new Error('Objeto disponível apenas para consulta.')
      changes.push(...updates)
      if (event) changes.push(event)
    }
    if (additions) changes.push({ start: gu.start, end: gu.start, value: additions })
  }
  if (!changes.length) return bytes.slice()
  return encodeFlex(applyChanges(text, changes))
}
