import { decodeFlex, encodeFlex } from './laudosFlex.ts'
import { FlexCommandChoice } from './laudosFlexCommands.ts'
import { scanFlexRecords } from './laudosFlexRecords.ts'
import type { FlexGuide } from './laudosFlexVisual.ts'

// Script.Carregar adds these seven formats before reading ADD-FORMAT directives.
export const factoryFormats = ['', 'dd/MM/yyyy', '0.0000', '0.000', '0.00', '0.0', '0']
const fixedDecimals = /^0\.(0+)$/
const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').trim().toUpperCase()

export function flexOptionalDecimalsInstruction(instruction: string) {
  const phrase = normalize(instruction).replace(/[.!?]+$/, '').replace(/\s+/g, ' ')
  const match = /^(?:REMOVA|REMOVER|RETIRE|TIRE|ELIMINE) (?:OS )?ZEROS (?:A DIREITA|FINAIS|NO FINAL)(?: (.+))?$/.exec(phrase)
  if (!match || /[;\r\n]/.test(instruction)) return undefined
  const target = (match[1] ?? '').replace(/^(?:DE|DA|DAS|DO|DOS|EM|NA|NAS|NO|NOS) /, '')
  if (!target || /^(?:(?:TODAS AS|TODOS OS) )?(?:MEDIDAS|CAMPOS|MODELO|LAUDO)(?: DO (?:MODELO|LAUDO))?$/.test(target)) return { kind: 'all' } as const
  if (/^(?:(?:MEDIDAS?|CAMPOS?) )?SELECIONAD[OA]S?$|^(?:ESTA|ESSA) MEDIDA$|^(?:ESTE|ESSE) CAMPO$/.test(target)) {
    return { kind: 'selected' } as const
  }
  return { kind: 'named', name: target.replace(/^(?:MEDIDA|CAMPO) /, '').replace(/^["“]|["”]$/g, '') } as const
}

function readFormats(bytes: Uint8Array) {
  const text = decodeFlex(bytes)
  const records = scanFlexRecords(text)
  const frames = records.flatMap(record => record.fields.flatMap(field => field.frame ? [field.frame] : []))
  const formats = [...factoryFormats]
  const lines = [...text.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/g)]
  let lastDirective: RegExpMatchArray | undefined
  let frame = 0
  for (const line of lines) {
    const at = line.index!
    while (frames[frame] && at >= frames[frame]!.end) frame++
    if (frames[frame] && at >= frames[frame]!.start) continue
    const declaration = /^\s*\(ADD-FORMAT\):([^:]*)/.exec(line[1]!.trimEnd())
    if (declaration) {
      formats.push(declaration[1]!)
      lastDirective = line
    }
  }
  const measures = records.flatMap((record, id) => {
    const value = (key: string) => record.fields.findLast(field => field.key.trim() === key)?.value.trim() ?? ''
    if (value('TVVARIAVEL') !== 'T-REAL') return []
    const fields = record.fields.filter(field => field.key.trim() === 'FORMAT')
    const index = fields.at(-1)?.value.trim() ?? '0'
    const before = /^\d+$/.test(index) && Number(index) <= 255 ? formats[Number(index)] ?? '' : ''
    const decimals = fixedDecimals.exec(before)?.[1]?.length
    return [{ id, variable: value('VAR'), title: value('TIT'), fields, index, before,
      after: decimals ? '0.' + '#'.repeat(decimals) : undefined }]
  })
  const eol = lastDirective?.[2] || lines.find(line => line[2])?.[2] || '\r\n'
  return { text, formats, measures, eol, anchor: lastDirective
    ? lastDirective.index! + lastDirective[0].length : records[0]?.start ?? 0 }
}

export function writeFlexOptionalDecimals(bytes: Uint8Array, ids: ReadonlySet<number>) {
  if (!ids.size) return bytes
  const { text, formats, measures, eol, anchor } = readFormats(bytes)
  const patches: { start: number, end: number, value: string }[] = []
  const additions: string[] = []
  for (const measure of measures) {
    if (!ids.has(measure.id) || !measure.after) continue
    let index = formats.indexOf(measure.after)
    if (index < 0 || index > 255) {
      index = formats.length
      if (index > 255) throw new Error('O modelo atingiu o limite de formatos do Laudos Flex.')
      formats.push(measure.after)
      additions.push('(ADD-FORMAT):' + measure.after + eol)
    }
    for (const field of measure.fields.filter(field => /^\d+$/.test(field.value.trim()) && Number(field.value) === Number(measure.index))) {
      const value = text.slice(field.start, field.end).replace(/^(\s*FORMAT:\s*)\d+/, (_, prefix: string) => prefix + index)
      patches.push({ start: field.start, end: field.end, value })
    }
  }
  if (!patches.length) return bytes
  if (additions.length) patches.unshift({ start: anchor, end: anchor,
    value: (anchor && !/[\r\n]/.test(text[anchor - 1]!) ? eol : '') + additions.join('') })
  patches.sort((a, b) => a.start - b.start)
  let cursor = 0
  const output: string[] = []
  for (const patch of patches) {
    output.push(text.slice(cursor, patch.start), patch.value)
    cursor = patch.end
  }
  return encodeFlex(output.join('') + text.slice(cursor))
}

export function prepareFlexOptionalDecimals(bytes: Uint8Array, existing: ReadonlySet<number>,
  target: NonNullable<ReturnType<typeof flexOptionalDecimalsInstruction>>,
  guides: FlexGuide[], selection: ReadonlySet<number>, choices: ReadonlyMap<string, number>) {
  const { measures } = readFormats(bytes)
  const objects = guides.flatMap(guide => guide.objects)
  let selected = measures
  if (target.kind === 'selected') {
    if (!selection.size) throw new Error('Selecione uma medida antes de conferir a instrução.')
    const linked = new Set(measures.filter(measure => selection.has(measure.id) && measure.variable).map(measure => normalize(measure.variable)))
    selected = selected.filter(measure => selection.has(measure.id) || linked.has(normalize(measure.variable)))
  } else if (target.kind === 'named') {
    const displayTitle = (measure: typeof measures[number]) => objects.find(object => object.id === measure.id)?.title || measure.title
    const exact = measures.filter(measure => normalize(measure.variable) === target.name || normalize(displayTitle(measure)) === target.name)
    const matches = exact.length ? exact : measures.filter(measure => normalize(displayTitle(measure).split(/\s+\(/, 1)[0]!) === target.name)
    const unique = matches.filter((measure, index) => !measure.variable || matches.findIndex(item => item.variable === measure.variable) === index)
    if (!unique.length) throw new Error(`Medida “${target.name}” não encontrada no modelo.`)
    const match = unique.length === 1 ? unique[0] : unique.find(item => item.id === choices.get(target.name))
    if (!match) throw new FlexCommandChoice(target.name, unique.map(item => ({
      id: item.id, variable: item.variable, title: displayTitle(item) || item.variable,
    })))
    selected = measures.filter(item => item.id === match.id || !!match.variable && normalize(item.variable) === normalize(match.variable))
  }
  const changes = selected.filter(measure => measure.after && !existing.has(measure.id))
  if (!changes.length) throw new Error('Nenhum formato decimal fixo precisa ser alterado nessa seleção.')
  const next = new Set([...existing, ...changes.map(measure => measure.id)])
  const examples = changes.filter((measure, index) => changes.findIndex(item => item.before === measure.before) === index).slice(0, 4)
  const formatExample = (measure: typeof measures[number], optional: boolean) => {
    const digits = measure.before.length - 2
    const fraction = optional ? '5' : '5'.padEnd(digits, '0')
    return `${optional ? measure.after : measure.before} · 53,${fraction} · ${optional ? '53' : '53,' + '0'.repeat(digits)}`
  }
  return {
    next, count: changes.length,
    comparison: {
      before: examples.map(measure => formatExample(measure, false)).join('\n'),
      after: examples.map(measure => formatExample(measure, true)).join('\n'),
    },
  }
}
