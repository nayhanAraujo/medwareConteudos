import { decodeFlex, encodeFlex, readFlex } from './laudosFlex.ts'
import { readFlexRecords, scanFlexRecords } from './laudosFlexRecords.ts'
import { readFlexVisual } from './laudosFlexVisual.ts'
import { flexMrdRefs, flexPrintTokenSequence, flexScriptRefs, flexTemplateRefs, flexUpdateDispatch, isDesktopFlexVariable,
  specializeFlexGuideDate, specializeFlexGuideGuard } from './laudosFlexSplitDependencies.ts'
import { replaceFlexSplitPlaceholder, type FlexSplitCandidate, type FlexSplitIssue } from './laudosFlexSplitRepair.ts'

type LegacyRecord = ReturnType<typeof scanFlexRecords>[number]
type Copy = { name: string, variable: string, from: string }
type Result = { guideId: number, title: string, name: string, copied: Copy[], diagnostics: string[], omittedPrintTokens: number,
  usedFunctions: string[],
  printResource?: string, issues: FlexSplitIssue[], bytes?: Uint8Array<ArrayBuffer> }
const meta = new Set(['OPC', 'FC', 'VN', 'IM', 'GU'])
const nonVisible = new Set([...meta, 'OC'])
const controls = new Set(['LN', 'TX', 'TG', 'LB', 'OC', 'IMG', 'BTN', 'CHK', 'OBT', 'FRM'])
const gap = 150

function property(record: LegacyRecord, key: string) {
  return record.fields.find(field => field.key === key)?.value.trim() ?? ''
}
function variable(record: LegacyRecord) {
  return property(record, 'VAR').toUpperCase()
}
function title(record: LegacyRecord) {
  return (property(record, 'TIT') || property(record, 'VAR') || record.type).slice(0, 120)
}

export function flexSplitName(title: string, used: Set<string>) {
  let base = title.normalize('NFC').replace(/!!/g, ' - ').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ').trim().slice(0, 88).replace(/[ .]+$/g, '') || 'Aba'
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(base)) base = '_' + base
  let name = base + '.DLL'
  for (let number = 2; used.has(name.normalize('NFC').toUpperCase()); number++) name = `${base} (${number}).DLL`
  used.add(name.normalize('NFC').toUpperCase())
  return name
}

function mv(record: LegacyRecord) {
  const field = record.fields.find(item => item.key === 'MV')
  const value = field?.value.trim() ?? ''
  if (!field || !/^\d{15}(?:\d{5})?$/.test(value)) return
  return { field, x: +value.slice(0, 5), y: +value.slice(5, 10), height: value.length === 20 ? +value.slice(15) : 150 }
}

function references(text: string, record: LegacyRecord, limit: number,
  options: { print?: string, script?: string, scopeNames?: ReadonlySet<string>, numberedRefs?: Set<string> } = {}) {
  const names = new Set<string>()
  for (const field of record.fields) {
    const original = field.frame ? text.slice(field.frame.start, field.frame.end) : field.value
    const content = field.key === 'TMODELO' ? options.print ?? original
      : field.key === 'TFUNCAO' ? options.script ?? original : original
    if (field.key === 'NOPC' && record.type !== 'IMG' &&
      (!/^\d+$/.test(content.trim()) || Number(content) > limit || Number(content) > 255)) {
      throw new Error('NOPC aponta para uma lista de opções indisponível.')
    }
    if ((field.key === 'OBJORI' || field.key === 'OBJDES') && content.trim()) names.add(content.trim().toUpperCase())
    const dependents = field.key === 'TFUNCAO' ? flexScriptRefs(content, options.scopeNames, options.numberedRefs)
      : flexTemplateRefs(content, field.key === 'TMODELO')
    dependents.forEach(name => names.add(name))
  }
  return names
}

export function prepareFlexSplit(input: Uint8Array, originalName = '', printResources?: ReadonlyMap<string, string>) {
  readFlex(input, { allowEmpty: true })
  const text = decodeFlex(input)
  const records = scanFlexRecords(text)
  const original = readFlexVisual(input)
  if (original.length < 2) throw new Error('Abra um modelo com pelo menos duas abas para desmembrar.')
  const originalPrint = readFlexRecords(input)
  const used = new Set(originalName ? [originalName.normalize('NFC').toUpperCase()] : [])
  const byName = new Map<string, LegacyRecord[]>()
  for (const record of records) {
    const name = variable(record)
    if (name && !['GU', 'IM', 'OPC'].includes(record.type)) byName.set(name, [...byName.get(name) ?? [], record])
  }
  const owners = new Map<LegacyRecord, typeof original[number]>()
  for (const guide of original) for (const object of guide.objects) owners.set(records[object.id]!, guide)
  const recordIds = new Map(records.map((record, id) => [record, id]))
  const candidateFor = (record: LegacyRecord): FlexSplitCandidate => ({
    id: recordIds.get(record)!, guideId: owners.get(record)?.id,
    name: title(record), variable: property(record, 'VAR'), type: record.type, valueType: property(record, 'TVVARIAVEL').toUpperCase(),
    guide: owners.get(record)?.title.replaceAll('!!', ' / ') ?? 'Registro compartilhado',
    duplicate: (byName.get(variable(record))?.length ?? 0) > 1,
    eligible: ['TX', 'TG', 'CHK', 'OBT', 'OC'].includes(record.type) && !!mv(record)
      && byName.get(variable(record))?.length === 1 && !record.fields.some(field => field.key === 'TFUNCAO'),
  })
  const fields = [...owners.keys()].filter(record => controls.has(record.type)
    && /^VR_[\p{L}\d_]+$/iu.test(property(record, 'VAR'))).map(candidateFor)
    .sort((a, b) => a.guide.localeCompare(b.guide, 'pt-BR') || a.name.localeCompare(b.name, 'pt-BR'))
  const optionRecords = records.filter(record => record.type === 'OPC')
  const shared = records.filter(record => record.type === 'IM'
    || record.type === 'FC' && variable(record) === 'VR_MAIN'
    || record.type === 'IMG' && !mv(record)
    || !owners.has(record) && !controls.has(record.type) && !meta.has(record.type) && !mv(record))
  const normalities = records.filter(record => record.type === 'VN')
  const normalLinks = new Map<string, LegacyRecord[]>()
  for (const record of normalities) {
    for (const name of new Set([variable(record), property(record, 'OBJORI').toUpperCase(), property(record, 'OBJDES').toUpperCase()])) {
      if (name) normalLinks.set(name, [...normalLinks.get(name) ?? [], record])
    }
  }
  const dependencyCache = new Map<LegacyRecord, Set<string> | Error>()
  const scopeCache = new Map<LegacyRecord, Set<string> | Error>()
  const scopeNames = new Set(byName.keys())
  const dependencies = (record: LegacyRecord, options: Parameters<typeof references>[3] = {}) => {
    const cache = options.print !== undefined || options.script !== undefined || options.numberedRefs !== undefined ? undefined
      : options.scopeNames ? scopeCache : dependencyCache
    const cached = cache?.get(record)
    if (cached) return cached
    let result
    try { result = references(text, record, originalPrint.options.length, options) }
    catch (cause) { result = cause instanceof Error ? cause : new Error('Dependência inválida.') }
    cache?.set(record, result)
    return result
  }
  const printRecords = records.filter(record => record.type === 'IM')
  const printRecord = printRecords.length === 1 ? printRecords[0] : undefined
  const printFrame = printRecord?.fields.find(field => field.key === 'TMODELO')?.frame
  const printBody = printFrame ? text.slice(printFrame.start, printFrame.end) : ''
  const printChain = flexPrintTokenSequence(printBody)
  const updateRecords = (byName.get('VR_EVENTO_ATUALIZAR') ?? []).filter(record => record.type === 'FC')
  const updateRecord = updateRecords.length === 1 ? updateRecords[0] : undefined
  const updateFrame = updateRecord?.fields.find(field => field.key === 'TFUNCAO')?.frame
  // In the desktop reader a hierarchical report reserves number 1 for the parent level.
  const firstGuideNumber = original[0]?.title.includes('!!') ? 2 : 1
  const compatibleGuides = firstGuideNumber === 2
    ? original.every(guide => !guide.title.includes('!!') || guide.title.split('!!').filter(Boolean).length === 2)
    : original.every(guide => !guide.title.includes('!!'))
  const dispatch = updateFrame && compatibleGuides
    ? flexUpdateDispatch(text.slice(updateFrame.start, updateFrame.end), firstGuideNumber, original.length)
    : undefined
  const printScopes = new Map<string, Set<number>>()
  if (printChain && !(dependencies(printRecord!) instanceof Error)) {
    for (const { name } of printChain.tokens) {
      if (isDesktopFlexVariable(name) || name.startsWith('VR_ASSINATURA')) continue
      const roots = byName.get(name) ?? []
      if (roots.length !== 1) continue
      const numberedRefs = new Set<string>()
      const scope = new Set<number>()
      const visited = new Set<LegacyRecord>()
      const queue = [...roots]
      let resolved = true
      for (const record of queue) {
        if (visited.has(record)) continue
        visited.add(record)
        const owner = owners.get(record)
        if (owner) scope.add(owner.id)
        const refs = dependencies(record, { scopeNames, numberedRefs: record === roots[0] ? numberedRefs : undefined })
        if (refs instanceof Error) { resolved = false; break }
        for (const ref of refs) {
          if (!isDesktopFlexVariable(ref)) queue.push(...byName.get(ref) ?? [])
        }
      }
      if (!resolved || !scope.size) continue
      // Each iteration reads controls from the same panel. Dependencies such
      // as a shared note or date can still be copied without assigning its
      // entire print producer to the extra guide.
      const numberedOwners = new Set([...numberedRefs].flatMap(ref =>
        (byName.get(ref) ?? []).flatMap(record => owners.get(record)?.id ?? [])))
      const completeFamily = numberedRefs.size > 0 && [...numberedRefs].every(ref =>
        (byName.get(ref) ?? []).some(record => owners.has(record)))
      printScopes.set(name, completeFamily && numberedOwners.size === 1 ? numberedOwners : scope)
    }
    // An unresolved print placeholder can be confined only when exactly one scoped
    // print producer directly uses that same name. Its own guide still blocks.
    for (const { name } of printChain.tokens) {
      if (byName.has(name) || isDesktopFlexVariable(name) || name.startsWith('VR_ASSINATURA')) continue
      const producers = [...printScopes].filter(([producer]) => {
        const root = byName.get(producer)?.[0]
        if (root?.type !== 'FC') return false
        const refs = dependencies(root, { scopeNames })
        return !(refs instanceof Error) && refs.has(name)
      })
      if (producers.length === 1) printScopes.set(name, producers[0]![1])
    }
  }
  const reread = (output: Uint8Array, guide: typeof original[number], copied: LegacyRecord[], expectedPrint: string) => {
    const model = readFlex(output, { allowEmpty: true })
    const visual = readFlexVisual(output)
    if (visual.length !== 1 || visual[0]?.title !== guide.title) throw new Error('A reimportação não confirmou uma única aba válida.')
    // OC and resource records can be outside the visual grouping in the original.
    const expected = guide.objects.map(object => object.variable.trim()).concat(copied.map(record => property(record, 'VAR')))
    const actual = new Map<string, number>()
    for (const item of visual[0].objects) {
      const name = item.variable.trim()
      actual.set(name, (actual.get(name) ?? 0) + 1)
    }
    for (const name of expected) {
      const count = actual.get(name) ?? 0
      if (!count) throw new Error(`A reimportação encontrou um campo ausente na aba gerada (${name || 'sem variável'}).`)
      actual.set(name, count - 1)
    }
    const options = readFlexRecords(output)
    if (options.print !== expectedPrint || JSON.stringify(options.options.map(({ id, ...rest }) => rest)) !==
      JSON.stringify(originalPrint.options.map(({ id, ...rest }) => rest))) {
      throw new Error('A reimportação encontrou alteração no texto ou nas posições das listas.')
    }
    return model
  }

  const results = original.map((guide, guideIndex): Result => {
    const name = flexSplitName(guide.title, used)
    const tab = records[guide.id]!
    const diagnostics = new Set<string>()
    const issues = new Map<string, FlexSplitIssue>()
    const updateBranch = dispatch?.branches.get(guideIndex)
    const sourceGuideNumber = guideIndex + firstGuideNumber
    const scriptOverrides = new Map<LegacyRecord, { start: number, end: number, body: string }>()
    if (dispatch && updateRecord && updateFrame) {
      const eol = text.slice(updateFrame.start, updateFrame.end).match(/\r\n|\n|\r/)?.[0] ?? '\r\n'
      scriptOverrides.set(updateRecord, {
        ...updateFrame, body: [dispatch.reset, ...updateBranch?.statements ?? []].join(eol),
      })
    } else if (updateRecords.length) {
      diagnostics.add('EVENTO_ATUALIZAR — não foi possível confirmar a relação entre o evento e as guias.')
    }
    const keptTokens = printChain?.tokens.filter(token => !printScopes.has(token.name) || printScopes.get(token.name)!.has(guide.id))
    const omittedPrintTokens = printChain && keptTokens ? printChain.tokens.length - keptTokens.length : 0
    const scopedPrint = omittedPrintTokens && printChain && keptTokens
      ? printBody.slice(0, printChain.start) + keptTokens.map(token => token.literal).join('') + printBody.slice(printChain.end)
      : undefined
    const originalFields = guide.objects.map(object => records[object.id]!)
    const required = new Set<LegacyRecord>([...originalFields, tab, ...shared, ...updateRecords])
    const queue = [...required]
    const include = (record: LegacyRecord) => {
      if (required.has(record)) return
      required.add(record)
      queue.push(record)
    }
    const requireRef = (ref: string, location: string, record?: LegacyRecord) => {
      const candidates = byName.get(ref) ?? []
      const controls = candidates.filter(candidate => !['FC', 'VN'].includes(candidate.type))
      const functions = candidates.filter(candidate => candidate.type === 'FC')
      const tables = candidates.filter(candidate => candidate.type === 'VN')
      if (controls.length > 1 || functions.length > 1 || tables.length > 1) {
        const origins = [...new Set(candidates.map(candidate => owners.get(candidate)?.title.replaceAll('!!', ' / ') ?? 'Registro compartilhado'))]
        const message = `${location} — ${ref} tem mais de um registro possível (${origins.join(', ')}).`
        diagnostics.add(message)
        issues.set(message, { message, kind: 'duplicate', reference: ref, location, candidates: candidates.map(candidateFor) })
      } else if (!candidates.length && !isDesktopFlexVariable(ref)) {
        const message = `${location} — ${ref} não foi localizada no modelo.`
        diagnostics.add(message)
        const frame = record?.fields.filter(field => field.key === 'TFUNCAO')
        const bodyRange = frame?.length === 1 ? frame[0]?.frame : undefined
        const preview = record?.type === 'FC' && bodyRange && !scriptOverrides.has(record) && byName.get(variable(record))?.length === 1
          ? replaceFlexSplitPlaceholder(text.slice(bodyRange.start, bodyRange.end), ref, 'VR_STUDIO_SUBSTITUICAO').preview
          : []
        const sourceFunction = preview.length && record ? variable(record) : undefined
        issues.set(message, { message, kind: 'missing', reference: ref, location, sourceFunction,
          code: preview.slice(0, 3).map(line => line.before), candidates: [] })
      } else candidates.forEach(include)
    }
    if (printResources && updateBranch?.mrd) {
      const name = updateBranch.mrd
      const mrd = printResources.get(name.toUpperCase())
      if (mrd === undefined) diagnostics.add(`MRD ${name} — recurso externo indisponível para validação.`)
      else {
        try { for (const ref of flexMrdRefs(mrd)) requireRef(ref, `MRD ${name}`) }
        catch (cause) { diagnostics.add(`MRD ${name} — ${cause instanceof Error ? cause.message : 'Falha na análise.'}`) }
      }
    }
    for (let index = 0; index < queue.length; index++) {
      const record = queue[index]!
      const functionFrames = record.fields.filter(field => field.key === 'TFUNCAO')
      const frame = functionFrames.length === 1 ? functionFrames[0]?.frame : undefined
      if (record.type === 'FC' && frame && updateBranch && record !== updateRecord) {
        const code = text.slice(frame.start, frame.end)
        const adapted = updateBranch.calls.includes(variable(record)) ? specializeFlexGuideGuard(code, sourceGuideNumber)
          : specializeFlexGuideDate(code, sourceGuideNumber)
        if (adapted !== undefined) scriptOverrides.set(record, { ...frame, body: adapted })
      }
      for (const normal of normalLinks.get(variable(record)) ?? []) include(normal)
      if (record.type !== 'IMG') {
        const option = optionRecords[Number(property(record, 'NOPC')) - 1]
        if (option) include(option)
      }
      const label = title(record)
      const fnName = record.type === 'FC' ? property(record, 'VAR') : ''
      const location = record.type === 'IM' ? 'Texto de impressão' : fnName && fnName !== label ? `${label} (${fnName})` : label
      const depends = dependencies(record, {
        print: record === printRecord ? scopedPrint : undefined,
        script: scriptOverrides.get(record)?.body,
      })
      if (depends instanceof Error) {
        diagnostics.add(`${location} — ${depends.message}`)
        continue
      }
      for (const ref of depends) requireRef(ref, location, record)
    }
    // Option positions are one-based in the desktop reader. Retain unused lists before and after referenced ones.
    optionRecords.forEach(record => required.add(record))

    const copied = records.filter(record => required.has(record) && !nonVisible.has(record.type)
      && !(record.type === 'IMG' && !mv(record)) && (owners.get(record) || mv(record)) && owners.get(record) !== guide)
    const preview = copied.map(record => ({ name: title(record), variable: property(record, 'VAR'),
      from: owners.get(record)?.title.replaceAll('!!', ' / ') || 'Sem aba de origem' }))
    const result: Result = { guideId: guide.id, title: guide.title.replaceAll('!!', ' / '), name, copied: preview, diagnostics: [],
      omittedPrintTokens, printResource: updateBranch?.mrd, issues: [],
      usedFunctions: [...required].filter(record => record.type === 'FC').map(variable) }
    const additions = new Map<number, string>()
    const append = (offset: number, content: string) => additions.set(offset, (additions.get(offset) ?? '') + content)
    const relocated = new Set(copied)
    let nextY = Math.max(0, ...guide.objects.map(object => object.y + object.height)) + gap
    for (const record of diagnostics.size ? [] : copied) {
      const geometry = mv(record)
      if (!geometry || nextY + geometry.height > 99999) {
        diagnostics.add(`${title(record)} — não há geometria válida para posicionar a cópia abaixo dos campos originais.`)
        break
      }
      const line = geometry.field
      const rawLine = text.slice(line.start, line.end)
      const newLine = rawLine.replace(/^(MV:\s*\d{5})\d{5}/, (_, prefix: string) => prefix + String(nextY).padStart(5, '0'))
      append(tab.start, text.slice(record.start, line.start) + newLine + text.slice(line.end, record.end))
      nextY += geometry.height + gap
    }
    for (const record of normalities) {
      if (!required.has(record)) continue
      // VN resolves OBJORI/OBJDES as it is read. Relocate only when a copied control would otherwise be later.
      const linked = [property(record, 'OBJORI'), property(record, 'OBJDES')].flatMap(name => byName.get(name.toUpperCase()) ?? [])
        .filter(target => target !== record && !meta.has(target.type))
      if (linked.some(target => (relocated.has(target) ? tab.start : target.start) > record.start)) {
        const lastControl = Math.max(tab.end, ...linked.map(target => relocated.has(target) ? tab.end : target.end))
        append(lastControl, text.slice(record.start, record.end))
        relocated.add(record)
      }
    }
    if (!diagnostics.size) {
      try {
        const chunks: string[] = []
        let cursor = 0
        for (const record of records) {
          // Keep header and global directives between records, including the original line endings.
          if (additions.has(cursor)) { chunks.push(additions.get(cursor)!); additions.delete(cursor) }
          chunks.push(text.slice(cursor, record.start), additions.get(record.start) ?? '')
          additions.delete(record.start)
          if (required.has(record) && !relocated.has(record)) {
            const script = scriptOverrides.get(record)
            if (record === printRecord && printFrame && scopedPrint !== undefined) {
              chunks.push(text.slice(record.start, printFrame.start) + scopedPrint + text.slice(printFrame.end, record.end))
            } else if (script) {
              chunks.push(text.slice(record.start, script.start) + script.body + text.slice(script.end, record.end))
            } else chunks.push(text.slice(record.start, record.end))
          }
          cursor = record.end
        }
        chunks.push(additions.get(cursor) ?? '', text.slice(cursor))
        const output = encodeFlex(chunks.join(''))
        const reimported = reread(output, guide, copied, scopedPrint ?? originalPrint.print)
        for (const [record, script] of scriptOverrides) {
          if (!reimported.functions.some(item => item.variable.toUpperCase() === variable(record)
            && item.body === script.body.replace(/\r\n|\r/g, '\n'))) {
            throw new Error(`A reimportação não confirmou o script adaptado (${title(record)}).`)
          }
        }
        result.bytes = output
      } catch (cause) {
        diagnostics.add(cause instanceof Error ? cause.message : 'Falha ao reimportar a DLL.')
      }
    }
    result.diagnostics = [...diagnostics]
    result.issues = result.diagnostics.map(message => issues.get(message) ?? { message, kind: 'manual', candidates: [] })
    return result
  })

  const blocked = results.some(result => result.diagnostics.length)
  return { blocked, entries: results, fields }
}
