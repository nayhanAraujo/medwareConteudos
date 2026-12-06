import { decodeFlex, encodeFlex } from './laudosFlex.ts'

type Range = { start: number, end: number }
type Field = Range & { key: string, value: string, frame?: Range }
type RecordBlock = Range & { type: string, endFields: number, newline: string, fields: Field[] }
type NormalRow = { min: string, max: string, text: string, destMin: string, destMax: string, extended: boolean }
type OptionRow = { title: string, mode: 'default' | 'empty' | 'custom', response: string }
export type FlexNormal = { id: number, variable: string, title: string, origin: string, destination: string, rows: NormalRow[] }
export type FlexOptions = { id: number, position: number, title: string, width: string, legend: boolean, first: string, format: string, rows: OptionRow[] }
export type FlexRecords = { normals: FlexNormal[], options: FlexOptions[], print: string | null }

const startFrame = '%%?INI?%%'
const endFrame = '%%?FIM?%%'
const simpleNormal = 'M/M/NOR'
const extendedNormal = 'M/M/NOR/MD/MED'
const optionalFrameKeys = new Set(['TOPCAO'])
const nonControls = new Set(['VN', 'FC', 'OPC', 'IM', 'GU'])

function scan(text: string) {
  const lines = [...text.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/g)]
  const records: RecordBlock[] = []
  let record: RecordBlock | undefined
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!
    const value = line[1]!
    const start = line.index!
    const end = start + line[0].length
    if (value.startsWith('TP:')) {
      record = { type: value.slice(3), start, end: text.length, endFields: text.length, newline: line[2]!, fields: [] }
      records.push(record)
    } else if (record && value === 'F-TP:#') {
      record.endFields = start
      record.end = end
      record = undefined
    } else if (record) {
      const colon = value.indexOf(':')
      if (colon < 1) continue
      const key = value.slice(0, colon)
      const field: Field = { key, value: value.slice(colon + 1), start, end }
      record.fields.push(field)
      if ((field.value === '#' || optionalFrameKeys.has(key)) && lines[index + 1]?.[1]?.trim() === startFrame) {
        const bodyStart = lines[index + 2]?.index ?? end
        index += 2
        while (index < lines.length && lines[index]?.[1]?.trim() !== endFrame) index++
        const close = lines[index]
        if (!close) throw new Error('Bloco de texto sem fechamento.')
        const body = text.slice(bodyStart, close.index).replace(/(?:\r\n|\r|\n)$/, '')
        field.end = close.index! + close[0].length
        field.frame = { start: bodyStart, end: bodyStart + body.length }
      }
    }
  }
  return records
}

export { scan as scanFlexRecords }

function field(record: RecordBlock, key: string) {
  return record.fields.find(field => field.key === key)
}
const value = (record: RecordBlock, key: string) => field(record, key)?.value ?? ''
const body = (text: string, range?: Range) => range ? text.slice(range.start, range.end) : ''
const isNormal = (row: Field) => row.key === simpleNormal || row.key === extendedNormal
const normalized = (value: string) => value.trim().toUpperCase()

function readRecords(text: string, records: RecordBlock[]): FlexRecords {
  const normals = records.filter(record => record.type === 'VN').map(record => ({
    id: record.start, variable: value(record, 'VAR'), title: value(record, 'TIT'),
    origin: value(record, 'OBJORI'), destination: value(record, 'OBJDES'),
    rows: record.fields.filter(isNormal).map(row => {
      const [min = '', max = '', text = '', destMin = '', destMax = ''] = row.value.split(';')
      return { min, max, text, destMin, destMax, extended: row.key === extendedNormal }
    })
  }))
  const options = records.filter(record => record.type === 'OPC').map((record, index) => ({
    id: record.start, position: index + 1, title: value(record, 'TIT'), width: field(record, 'OPCLARGURA')?.value ?? '3195',
    legend: (field(record, 'OPCLEGENDA')?.value ?? '-1') === '-1',
    first: field(record, 'OPCPRI')?.value ?? '1', format: field(record, 'OPCFOR')?.value ?? '00',
    rows: record.fields.filter(row => row.key === 'TOPCAO').map((row): OptionRow => {
      const response = body(text, row.frame)
      return { title: row.value, mode: !row.frame ? 'default' : response ? 'custom' : 'empty', response }
    })
  }))
  const print = records.find(record => record.type === 'IM' && field(record, 'TMODELO')?.frame)
  return { normals, options, print: print ? body(text, field(print, 'TMODELO')?.frame) : null }
}

export function readFlexRecords(bytes: Uint8Array) {
  const text = decodeFlex(bytes)
  return readRecords(text, scan(text))
}

export function flexRecordControlVariables(bytes: Uint8Array) {
  return scan(decodeFlex(bytes)).filter(record => !nonControls.has(record.type)).map(record => value(record, 'VAR')).filter(Boolean)
}

const comparable = (value: unknown) => JSON.stringify(value)
const number = (value: string) => /^[+-]?\d+(?:[,.]\d+)?$/.test(value.trim()) ? Number(value.replace(',', '.')) : NaN
const decimal = (value: string) => value.trim().replace('.', ',')

export function checkFlexNormal(table: FlexNormal) {
  const issues: string[] = []
  const ranges: { index: number, min: number, max: number }[] = []
  for (const [index, row] of table.rows.entries()) {
    const min = number(row.min)
    const max = number(row.max)
    if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
      issues.push(`Faixa ${index + 1}: informe mínimo e máximo numéricos com mínimo menor que o máximo.`)
    } else {
      for (const prior of ranges) {
        if (min < prior.max && prior.min < max) issues.push(`As faixas ${prior.index + 1} e ${index + 1} se sobrepõem.`)
      }
      ranges.push({ index, min, max })
    }
    if (row.destMin || row.destMax) {
      const lower = number(row.destMin)
      const upper = number(row.destMax)
      if (!Number.isFinite(lower) || !Number.isFinite(upper) || lower > upper) {
        issues.push(`Faixa ${index + 1}: confira os limites do valor de destino.`)
      }
    }
    if (/[;|\r\n\0]/.test(row.text)) issues.push(`Faixa ${index + 1}: o texto contém delimitadores reservados (; ou |).`)
  }
  return issues
}

function inline(value: string) {
  if (/[\r\n\0]/.test(value)) throw new Error('Use somente uma linha neste campo.')
  return value
}

function normalizeText(value: string, newline: string) {
  const text = value.replace(/\r\n|\r|\n/g, newline)
  if (text.includes(endFrame) || text.includes(startFrame) || text.includes('\0')) {
    throw new Error('O texto contém um marcador reservado do arquivo.')
  }
  return text
}

type Change = Range & { value: string }
type Replace = (range: Range, value: string) => void
function editor(text: string, record: RecordBlock, replace: Replace) {
  const lines = (key: string, value: string) => key + ':' + inline(value) + record.newline
  return {
    property(key: string, next: string, previous: string) {
      if (next === previous) return
      const old = field(record, key)
      const insertAt = record.fields.find(f => f.key === 'TOPCAO' || isNormal(f))?.start ?? record.endFields
      replace(old ?? { start: insertAt, end: insertAt }, lines(key, next))
    },
    rows<T>(oldFields: Field[], previous: T[], next: T[], render: (row: T) => string) {
      const available = new Map<string, string[]>()
      for (const [index, old] of previous.entries()) {
        const range = oldFields[index]!
        const key = comparable(old)
        const raw = text.slice(range.start, range.end)
        available.set(key, [...available.get(key) ?? [], raw])
      }
      const output = next.map(row => available.get(comparable(row))?.shift() ?? render(row))
      for (const [index, old] of oldFields.entries()) replace(old, output[index] ?? '')
      if (output.length > oldFields.length) {
        const position = oldFields.at(-1)?.end ?? record.endFields
        replace({ start: position, end: position }, output.slice(oldFields.length).join(''))
      }
    }
  }
}

export function writeFlexRecords(bytes: Uint8Array, next: FlexRecords, originalIds?: FlexRecords) {
  const text = decodeFlex(bytes)
  const records = scan(text)
  const before = readRecords(text, records)
  const normalRecords = records.filter(r => r.type === 'VN')
  const optionRecords = records.filter(r => r.type === 'OPC')
  const names = new Set(records.map(r => normalized(value(r, 'VAR'))).filter(Boolean))
  const controls = records.filter(r => !nonControls.has(r.type))
  const newline = records[0]?.newline || '\r\n'
  // Visual and function changes may shift byte offsets. Existing record identities are matched by original order.
  const normalIds = originalIds?.normals ?? before.normals
  const optionIds = originalIds?.options ?? before.options
  const changes: Change[] = []
  const replace: Replace = (range, value) => {
    if (text.slice(range.start, range.end) !== value) changes.push({ start: range.start, end: range.end, value })
  }
  const drop = (r: RecordBlock) => replace(r, '')
  const insert = (start: number, value: string) => replace({ start, end: start }, value)
  const boundary = records.find(r => r.type === 'IM')?.start ?? records.at(-1)?.end ?? text.length
  const renderNormal = (row: NormalRow, eol: string) => {
    const extended = row.extended || !!(row.destMin || row.destMax)
    const values = [decimal(row.min), decimal(row.max), row.text]
    if (extended) values.push(decimal(row.destMin), decimal(row.destMax))
    return (extended ? extendedNormal : simpleNormal) + ':' + values.join(';') + eol
  }
  const normalReferences = (name: string, own: RecordBlock) => !!name && records.some(r => r !== own &&
    r.fields.some(f => ((f.key === 'VAR' || f.key.startsWith('OBJ')) && normalized(f.value) === name)
      || (f.frame && body(text, f.frame).toUpperCase().match(/\bVR_[\p{L}\d_]+\b/gu)?.includes(name))))
  const validateNormal = (table: FlexNormal, previous?: FlexNormal) => {
    if (!table.title.trim()) throw new Error('Informe o título da normalidade.')
    for (const key of ['origin', 'destination'] as const) {
      if (table[key] !== previous?.[key] && !controls.some(r => value(r, 'VAR') === table[key])) {
        throw new Error('Selecione controles válidos para Valor por e Valor para.')
      }
    }
    if (comparable(table.rows) !== comparable(previous?.rows)) {
      const issues = checkFlexNormal(table)
      if (issues.length) throw new Error(issues.join(' '))
    }
  }
  for (const [i, old] of before.normals.entries()) {
    const rec = normalRecords[i]!
    const table = next.normals.find(n => n.id === normalIds[i]?.id)
    if (!table) {
      if (normalReferences(normalized(old.variable), rec)) throw new Error('Esta tabela de normalidade está em uso.')
      drop(rec)
      continue
    }
    if (old.variable !== table.variable) throw new Error('A variável da tabela importada permanece fixa.')
    if (comparable({ ...table, id: old.id }) === comparable(old)) continue
    validateNormal(table, old)
    const update = editor(text, rec, replace)
    update.property('TIT', table.title, old.title)
    update.property('OBJORI', table.origin, old.origin)
    update.property('OBJDES', table.destination, old.destination)
    update.rows(rec.fields.filter(isNormal), old.rows, table.rows, row => renderNormal(row, rec.newline))
  }
  for (const table of next.normals.filter(n => n.id < 0)) {
    validateNormal(table)
    const name = normalized(table.variable)
    if (!/^VR_[A-Z][A-Z0-9_]*$/.test(name) || names.has(name)) throw new Error('Informe uma variável VR_ única para a tabela.')
    names.add(name)
    insert(boundary, ['TP:VN', 'TIT:' + inline(table.title), 'VAR:' + name, 'OBJORI:' + table.origin,
      'OBJDES:' + table.destination, ''].join(newline) + table.rows.map(row => renderNormal(row, newline)).join('') + 'F-TP:#' + newline + newline)
  }
  if (next.options.length > 255) throw new Error('O modelo comporta até 255 posições de listas.')
  const renderOption = (row: OptionRow, eol: string) => {
    if (!row.title.trim()) throw new Error('Informe o título da opção.')
    const title = 'TOPCAO:' + inline(row.title) + eol
    if (row.mode === 'default') return title
    const response = row.mode === 'custom' ? normalizeText(row.response, eol) : ''
    return title + startFrame + eol + (response ? response + eol : '') + endFrame + eol
  }
  for (const [i, old] of before.options.entries()) {
    const rec = optionRecords[i]!
    const list = next.options[i]
    if (!list || list.id < 0) {
      if (i < before.options.length - 1 || records.some(r => r.type !== 'IMG' && r.fields.some(f => f.key === 'NOPC' && Number(f.value) === old.position))) {
        throw new Error('Apenas a última lista, sem campos vinculados, pode ser excluída.')
      }
      drop(rec)
      continue
    }
    if (list.id !== optionIds[i]?.id) throw new Error('As posições das listas existentes precisam ser preservadas.')
    if (comparable({ ...list, id: old.id }) === comparable(old)) continue
    validateOption(list, old)
    const update = editor(text, rec, replace)
    update.property('TIT', list.title, old.title)
    update.property('OPCLARGURA', list.width === old.width ? old.width : list.width ? decimal(list.width) : '3195', old.width)
    update.property('OPCLEGENDA', list.legend ? '-1' : '0', old.legend ? '-1' : '0')
    update.property('OPCPRI', list.first || '1', old.first)
    update.property('OPCFOR', list.format, old.format)
    update.rows(rec.fields.filter(f => f.key === 'TOPCAO'), old.rows, list.rows, row => renderOption(row, rec.newline))
  }
  for (const list of next.options.filter(o => o.id < 0)) {
    validateOption(list)
    insert(boundary, ['TP:OPC', 'TIT:' + inline(list.title), 'OPCLARGURA:' + (list.width ? decimal(list.width) : '3195'),
      'OPCLEGENDA:' + (list.legend ? '-1' : '0'), 'OPCPRI:' + (list.first || '1'), 'OPCFOR:' + list.format, ''].join(newline)
      + list.rows.map(row => renderOption(row, newline)).join('') + 'F-TP:#' + newline + newline)
  }
  if (next.print !== before.print) {
    const record = records.find(r => r.type === 'IM' && field(r, 'TMODELO')?.frame)
    const print = record && field(record, 'TMODELO')?.frame
    if (!print || next.print === null) throw new Error('O bloco de impressão original não foi encontrado.')
    normalizeText(next.print, record.newline)
    const content = next.print
    // An originally empty frame has no separator before the end marker.
    replace(print, print.start === print.end && content ? content + record.newline : content)
  }
  if (!changes.length) return bytes.slice()
  let offset = 0
  const parts = []
  for (const change of changes.sort((a, b) => a.start - b.start || a.end - b.end)) {
    parts.push(text.slice(offset, change.start), change.value)
    offset = change.end
  }
  return encodeFlex(parts.join('') + text.slice(offset))
}

function validateOption(list: FlexOptions, previous?: FlexOptions) {
  if (!list.title.trim()) throw new Error('Informe o título da lista.')
  if (list.width !== previous?.width && list.width && (!Number.isFinite(number(list.width)) || number(list.width) < 0)) {
    throw new Error('Informe uma largura numérica a partir de zero.')
  }
  if (list.first !== previous?.first && list.first && (!/^-?\d+$/.test(list.first) || Number(list.first) < -2147483648 || Number(list.first) > 2147483647)) {
    throw new Error('O índice inicial precisa ser um inteiro.')
  }
  if (list.format !== previous?.format && !/^\d*$/.test(list.format)) throw new Error('O formato da legenda aceita somente dígitos.')
}
