import { decodeFlex, encodeFlex } from './laudosFlex.ts'
import { factoryFormats } from './laudosFlexDecimalFormats.ts'
import { scanFlexRecords } from './laudosFlexRecords.ts'

export const flexValueTypes = { 'T-TXT': 'Texto', 'T-REAL': 'Número', 'T-DATA': 'Data' }
export type FlexFieldValues = { TVVARIAVEL: string, UNIMED: string, FORMAT: string, NOPC: string }
export type FlexFieldPatch = {
  id: number
  variable: string
  values: Partial<FlexFieldValues>
  newUnit?: string
  newFormat?: string
  preferredUnit?: number
  preferredFormat?: number
}
export const flexFieldKeys = ['TVVARIAVEL', 'UNIMED', 'FORMAT', 'NOPC'] as const
const get = (record: ReturnType<typeof scanFlexRecords>[number], key: string) =>
  record.fields.findLast(field => field.key.trim() === key)?.value.trim()

export function readFlexFieldProperties(bytes: Uint8Array) {
  const text = decodeFlex(bytes)
  const records = scanFlexRecords(text)
  const formats = [...factoryFormats]
  const units = ['']
  const frames = records.flatMap(record => record.fields.flatMap(field => field.frame ? [field.frame] : []))
  const eol = /\r\n|\r|\n/.exec(text)?.[0] ?? '\r\n'
  let frame = 0
  let anchor = records[0]?.start ?? 0
  for (const line of text.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)) {
    const offset = line.index!
    while (frames[frame] && offset >= frames[frame]!.end) frame++
    if (frames[frame] && offset >= frames[frame]!.start) continue
    const match = /^\s*\(ADD-(UNI|FORMAT)\):([^:\r\n]*)/.exec(line[0].trimEnd())
    if (!match) continue
    const catalog = match[1] === 'UNI' ? units : formats
    catalog.push(match[2]!)
    anchor = offset + line[0].length
  }
  const fields = records.map((record, id) => ({
    id, type: record.type.trim(), variable: get(record, 'VAR') ?? '', title: get(record, 'TIT') ?? '',
    multiple: get(record, 'SELMULTIPLA') === '-1',
    values: {
      TVVARIAVEL: get(record, 'TVVARIAVEL') ?? 'T-TXT',
      UNIMED: get(record, 'UNIMED') ?? '0',
      FORMAT: get(record, 'FORMAT') ?? '0',
      NOPC: get(record, 'NOPC') ?? '0',
    },
  }))
  return { text, records, formats, units, fields, anchor, eol }
}

export function writeFlexFieldProperties(bytes: Uint8Array, edits: readonly FlexFieldPatch[], optionCount: number, newFields = false) {
  if (!edits.some(edit => (edit.id < 0) === newFields)) return bytes
  const { text, records, formats, units, fields, anchor, eol } = readFlexFieldProperties(bytes)
  const changes: { start: number, end: number, value: string }[] = []
  const catalogLines: string[] = []
  const indexOf = (values: string[], value: string, key: string, preferred?: number) => {
    if (/[:\u0000-\u001f]/.test(value)) throw new Error('Informe um valor sem dois-pontos ou quebras de linha.')
    let index = preferred !== undefined && preferred <= 255 && values[preferred] === value ? preferred : values.indexOf(value)
    if (index === -1) {
      index = values.length
      if (index > 255) throw new Error('O catálogo atingiu o limite de índices do Laudos Flex.')
      values.push(value)
      catalogLines.push(`(ADD-${key}):${value}`)
    }
    return String(index)
  }
  const pending = new Map<number, Partial<FlexFieldValues>>()
  for (const edit of edits) {
    if ((edit.id < 0) !== newFields) continue
    const target = newFields
      ? fields.find(field => field.variable.toUpperCase() === edit.variable.toUpperCase() && ['LB', 'TX', 'TG'].includes(field.type))
      : fields[edit.id]
    if (!target || !['LB', 'TX', 'TG', 'FC'].includes(target.type)) throw new Error('Campo indisponível para esta edição.')
    const values = { ...pending.get(target.id), ...edit.values }
    if (edit.newUnit !== undefined) values.UNIMED = indexOf(units, edit.newUnit, 'UNI', edit.preferredUnit)
    if (edit.newFormat !== undefined) values.FORMAT = indexOf(formats, edit.newFormat, 'FORMAT', edit.preferredFormat)
    pending.set(target.id, values)
  }
  for (const [id, values] of pending) {
    const target = fields[id]!
    const record = records[id]!
    const inserted: string[] = []
    for (const key of flexFieldKeys) {
      const value = values[key]
      if (value === undefined || value === target.values[key]) continue
      if (key === 'TVVARIAVEL') {
        if (!Object.hasOwn(flexValueTypes, value)) throw new Error('Tipo de valor inválido.')
      } else {
        const limit = key === 'UNIMED' ? units.length - 1 : key === 'FORMAT' ? formats.length - 1 : optionCount
        if (!/^\d+$/.test(value) || Number(value) > Math.min(255, limit)) throw new Error('Referência ao catálogo inválida.')
        if (key === 'NOPC' && (!['TX', 'TG'].includes(target.type) || (target.multiple && Number(value) === 0))) {
          throw new Error('Este campo exige uma lista de opções válida.')
        }
      }
      const existing = record.fields.findLast(field => field.key.trim() === key)
      if (existing) {
        if (existing.frame) throw new Error('A propriedade está armazenada em um bloco incompatível.')
        const line = text.slice(existing.start, existing.end)
        changes.push({ start: existing.start, end: existing.end,
          value: line.replace(/^([^:]+:[ \t]*).*?(?=[ \t]*(?:\r\n|\r|\n|$))/, (_, prefix) => prefix + value) })
      } else inserted.push(`${key}:${value}`)
    }
    if (inserted.length) changes.push({ start: record.endFields, end: record.endFields, value: inserted.join(record.newline || eol) + (record.newline || eol) })
  }
  if (catalogLines.length) {
    const prefix = anchor && !/[\r\n]/.test(text[anchor - 1]!) ? eol : ''
    changes.push({ start: anchor, end: anchor, value: prefix + catalogLines.join(eol) + eol })
  }
  let result = text
  for (const change of changes.sort((left, right) => right.start - left.start || right.end - left.end)) {
    result = result.slice(0, change.start) + change.value + result.slice(change.end)
  }
  return changes.length ? encodeFlex(result) : bytes
}
