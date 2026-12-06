import type { FlexFunction } from './laudosFlex.ts'

export type FlexSplitCandidate = {
  id: number, guideId?: number, name: string, variable: string, guide: string,
  type: string, valueType: string, duplicate: boolean, eligible: boolean
}
export type FlexSplitIssue = {
  message: string
  location?: string
  reference?: string
  sourceFunction?: string
  code?: string[]
  kind: 'missing' | 'duplicate' | 'manual'
  candidates: FlexSplitCandidate[]
}

export type FlexSplitChange = { issue: FlexSplitIssue, fieldId: number, guideId: number, searchOtherGuides: boolean }
type EditedFunction = { start: number, before: string | undefined, after: string }

// Only literal placeholder occurrences are editable here. Leave comments, lookups
// by string/index, and names that could be rewritten by the script untouched.
export function replaceFlexSplitPlaceholder(body: string, reference: string, replacement: string) {
  if (![reference, replacement].every(name => /^VR_[\p{L}\d_]+$/iu.test(name))
    || reference.toUpperCase() === replacement.toUpperCase()) return { body, count: 0, preview: [] }
  let count = 0
  const preview: { before: string, after: string }[] = []
  const output = body.split(/(\r\n|\r|\n)/).map((line, index) => {
    if (index % 2 || /^\s*Rem\b/i.test(line)) return line
    const comment = [...line.matchAll(/"(?:""|[^"])*"|'|:\s*Rem\b|\S/gi)]
      .find(token => token[0] === "'" || /^:\s*Rem\b/i.test(token[0]))
    const end = comment?.index ?? line.length
    const code = line.slice(0, end).replace(/<<(\s*)(VR_[\p{L}\d_]+)(\s*)>>/giu, (literal, before, name, after) => {
      if (name.toUpperCase() !== reference.toUpperCase()) return literal
      count++
      return `<<${before}${replacement}${after}>>`
    })
    const updated = code + line.slice(end)
    if (updated !== line) preview.push({ before: line.trim(), after: updated.trim() })
    return updated
  }).join('')
  return { body: output, count, preview }
}

const normalized = (value: string) => value.replace(/^VR_/i, '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
const compact = (value: string) => normalized(value).replace(/[^A-Z0-9]/g, '')
const grams = (value: string) => new Set(Array.from({ length: Math.max(value.length - 2, 0) }, (_, index) => value.slice(index, index + 3)))
const overlap = (a: Set<string>, b: Set<string>) => a.size && b.size ? [...a].filter(item => b.has(item)).length / Math.min(a.size, b.size) : 0

export function flexSplitFields(fields: FlexSplitCandidate[], guideId: number, searchOtherGuides: boolean, search = '') {
  const query = compact(search)
  return fields.filter(field => (searchOtherGuides ? field.guideId !== guideId : field.guideId === guideId)
    && (!query || [field.name, field.variable, field.guide].some(value => compact(value).includes(query))))
}

export function flexSplitSuggestions(issue: FlexSplitIssue, fields: FlexSplitCandidate[], guideId: number) {
  if (!issue.reference) return []
  const reference = compact(issue.reference)
  const query = grams(reference)
  const code = issue.code?.join('\n') ?? ''
  const date = /^DATA|DATA$/.test(reference) || /\bDATA(?:\s+(?:D[EOA]|DO EXAME))?\b/i.test(code)
  const words = [...new Set([...code.matchAll(/"([^"<>\r\n]{3,45}):\s*"/g)]
    .flatMap(match => normalized(match[1]!).match(/[A-Z]{4,}/g) ?? []))]
  const result = fields.filter(field => field.eligible).map(field => {
    const id = overlap(query, grams(compact(field.variable)))
    const label = overlap(query, grams(compact(field.name)))
    const role = words.filter(word => compact(field.name).includes(word) || compact(field.variable).includes(word))
    const reasons: string[] = []
    if (field.guideId === guideId) reasons.push('Campo da aba em revisão')
    if (id >= .35) reasons.push('Identificador semelhante')
    if (label >= .35) reasons.push('Título semelhante')
    if (date && field.valueType === 'T-DATA') reasons.push('Campo de data compatível com o uso')
    if (role.length) reasons.push('Compatível com o rótulo usado na função')
    const context = date ? field.valueType === 'T-DATA' ? .75 : -.45 : 0
    const roleScore = words.length ? role.length / words.length * .8 - (role.length ? 0 : .25) : 0
    return { field, reasons, score: id + label * .6 + context + roleScore + (field.guideId === guideId ? .25 : 0) }
  }).filter(match => match.reasons.some(reason => reason !== 'Campo da aba em revisão'))
    .sort((a, b) => b.score - a.score || a.field.id - b.field.id)
  return result.slice(0, 6).map((item, index) => ({
    ...item, tied: result.some((other, otherIndex) => index !== otherIndex && Math.abs(item.score - other.score) < .025),
  }))
}

export function stageFlexSplitChanges(changes: readonly FlexSplitChange[],
  plan: { fields: FlexSplitCandidate[], entries: { guideId: number, issues: FlexSplitIssue[] }[] },
  functions: readonly FlexFunction[], edits: ReadonlyMap<number, string>) {
  if (!changes.length) throw new Error('Revise pelo menos um vínculo antes de aplicar.')
  const staged = new Map(edits)
  const seen = new Set<string>()
  const batch = new Map<number, EditedFunction>()
  for (const { issue, fieldId, guideId, searchOtherGuides } of changes) {
    const { reference, sourceFunction } = issue
    const field = plan.fields.find(field => field.id === fieldId && field.eligible)
    const entry = plan.entries.find(entry => entry.guideId === guideId)
    if (!reference || !sourceFunction || !field || !entry?.issues.includes(issue)
      || (field.guideId !== guideId) !== searchOtherGuides) {
      throw new Error('A pendência ou o campo mudou. Revise o vínculo novamente.')
    }
    const key = sourceFunction + ':' + reference
    if (seen.has(key)) throw new Error('Escolha um único destino para cada referência da função.')
    seen.add(key)
    const fn = functions.find(fn => fn.recordType === 'FC' && fn.variable.toUpperCase() === sourceFunction)
    if (!fn) throw new Error('Abra a função no editor para revisar essa referência.')
    const updated = replaceFlexSplitPlaceholder(staged.get(fn.start) ?? fn.body, reference, field.variable)
    if (!updated.count) throw new Error('A referência mudou. Reabra a prévia para conferir.')
    staged.set(fn.start, updated.body)
    batch.set(fn.start, { start: fn.start, before: edits.get(fn.start), after: updated.body })
  }
  return { staged, batch: [...batch.values()] }
}
