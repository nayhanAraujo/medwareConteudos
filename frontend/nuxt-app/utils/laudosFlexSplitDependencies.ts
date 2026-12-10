import { flexPreviewSourceMap, flexPreviewText } from './laudosFlexPreview.ts'

import { isNativeFlexPrintVariable } from './laudosFlexNativeVariables.ts'

const marker = /<<\s*(VR_[\p{L}\d_]+)\s*>>/giu
const variableName = /^VR_[\p{L}\d_]+$/iu
const quoted = /"((?:[^"]|"")*)"/g
// ScriptDll supplies these values from the appointment even without a model control.
const legacyHostVariable = new Set(['VR_ASSINATURA', 'VR_MEDICO', 'VR_CRMMEDICO', 'VR_UFCONSELHOMEDICO', 'VR_LAUDO',
  'VR_TEXTOLAUDO', 'VR_ESPECIALIDADEMEDICO', 'VR_CODIGOPACIENTE', 'VR_CODIGOOPERADORA',
  'VR_UFMEDICO', 'VR_HORAAGENDADA', 'VR_DATAAGENDADA', 'VR_SIGLACONSELHO', 'VR_DATAEXAME',
  'VR_NOMEPACIENTE', 'VR_TIPOEXAME', 'VR_NUMEROEXAME', 'VR_NUMEROEXECUCAO', 'VR_DATANASC',
  'VR_DATANASCPACIENTE', 'VR_IDADEPACIENTE', 'VR_SEXO', 'VR_SEXOPACIENTE', 'VR_RGPACIENTE',
  'VR_PESOPACIENTE', 'VR_ALTURAPACIENTE', 'VR_ENDERECOPACIENTE', 'VR_CONVENIO'])
// FuncoesTexto composes its arguments without reading or changing form objects.
const recognizedAccess = new Set(['OBJETOS', 'INDEXVARIAVEL', 'IRPARAOBJETO', 'NAOIMPRIMIRTEXTOLAUDO',
  'TEXTOINSERETXT', 'TEXTOINSERECHK', 'TEXTOINSERE', 'TEXTOCONJUNCAOE'])
export const isDesktopFlexVariable = (name: string) => legacyHostVariable.has(name) || isNativeFlexPrintVariable(name)

export function flexMrdRefs(source: string) {
  if (!source.startsWith('Medware ')) throw new Error('Formato MRD não reconhecido.')
  const refs = new Set<string>()
  for (const line of source.split(/\r\n|\r|\n/)) {
    const property = /^\s*(?:Texto\s*=\s*|CelulaTexto\s+\d+\s+|DefinicaoPagPadrao(?:Continuacao)?\s*=.*,)\s*(VR_[\p{L}\d_]+)\s*$/iu.exec(line)
    if (property) refs.add(property[1]!.toUpperCase())
    for (const markerRef of line.matchAll(marker)) refs.add(markerRef[1]!.toUpperCase())
  }
  return refs
}

export function flexTemplateRefs(value: string, isPrint = false) {
  const rtf = /^\s*\{\\rtf\d/i.test(value)
  if (rtf && isPrint && flexPreviewSourceMap(value).rootEnd < 0) {
    throw new Error('A estrutura do texto de impressão em RTF requer revisão manual.')
  }
  const rendered = rtf ? flexPreviewText(value) : value
  const names = new Set([...rendered.matchAll(marker)].map(match => match[1]!.toUpperCase()))
  const unresolved = /<<\s*VR_/iu.test(rendered.replace(marker, ''))
    || (rtf && [...value.matchAll(marker)].some(match => !names.has(match[1]!.toUpperCase())))
  if (unresolved || isPrint && rtf && rendered === 'Conteúdo RTF incorporado') {
    throw new Error('Referência de impressão/RTF sem identificação inequívoca.')
  }
  return names
}

export function flexPrintTokenSequence(value: string) {
  if (!/^\s*\{\\rtf\d/i.test(value)) return
  const { paragraphs, map, rootEnd } = flexPreviewSourceMap(value)
  if (rootEnd < 0 || !paragraphs.length) return
  const paragraph = paragraphs[0]!.runs.map(run => run.text).join('')
  if (paragraphs.slice(1).some(part => part.runs.some(run => run.text.trim()))) return
  const tokens = [...paragraph.matchAll(marker)]
  if (tokens.length < 2 || paragraph !== tokens.map(token => token[0]).join('')) return
  const start = map[0]?.characters[0]?.start
  const end = map[0]?.characters.at(-1)?.end
  if (start === undefined || end === undefined || value.slice(start, end) !== paragraph) return
  // Only a contiguous, literal token chain is partitionable. Other text and RTF commands are left as written.
  return { start, end, tokens: tokens.map(token => ({ literal: token[0], name: token[1]!.toUpperCase() })) }
}

function vbCode(source: string) {
  // Quoted VBScript strings use doubled quotes. Apostrophes outside strings start comments.
  return source.split(/\r\n|\r|\n/).map(line => {
    const matches = line.matchAll(/"(?:""|[^"])*"|'|\S/g)
    for (const match of matches) if (match[0] === "'") return line.slice(0, match.index)
    return line
  }).join('\n').replace(/(^|:)\s*Rem\b[^\n]*/gim, '$1')
    .replace(/\s+_\s*\n/g, ' ')
}

export function flexUpdateDispatch(source: string, firstNumber: number, count: number) {
  const lines = vbCode(source).split('\n').map(line => line.trim()).filter(Boolean)
  const assignment = /^([A-Z]\w*)\s*=\s*OBJ_CONTROLE\s*\.\s*RETORNAGUIAATUAL(?:\s*\(\s*\))?$/i.exec(lines[0] ?? '')
  const reset = /^OBJ_FORM\s*\.\s*NomeDocumentoMRDInternoScript\s*=\s*""$/i
  if (!assignment || !reset.test(lines[1] ?? '') ||
    lines[2]?.replace(/\s+/g, ' ').toUpperCase() !== 'SELECT CASE ' + assignment[1]!.toUpperCase() ||
    !/^End\s+Select$/i.test(lines.at(-1) ?? '')) return
  type Branch = { calls: string[], statements: string[], mrd?: string }
  const branches = new Map<number, Branch>()
  let branch: Branch | undefined
  for (const line of lines.slice(3, -1)) {
    const condition = /^Case\s+(\d+)$/i.exec(line)
    if (condition) {
      const index = Number(condition[1]) - firstNumber
      if (index < 0 || index >= count || branches.has(index)) return
      branch = { calls: [], statements: [] }
      branches.set(index, branch)
      continue
    }
    if (!branch) return
    const call = /^<<\s*(VR_[\p{L}\d_]+)\s*>>$/iu.exec(line)
    const resource = /^OBJ_FORM\s*\.\s*NomeDocumentoMRDInternoScript\s*=\s*"([^"]+)"$/i.exec(line)
    if (call) branch.calls.push(call[1]!.toUpperCase())
    else if (resource && branch.mrd === undefined) branch.mrd = resource[1]
    else return
    branch.statements.push(line)
  }
  const resetLine = source.split(/\r\n|\r|\n/).find(line => reset.test(line.trim()))
  return resetLine && branches.size ? { branches, reset: resetLine } : undefined
}

export function specializeFlexGuideGuard(source: string, guideNumber: number) {
  const guard = /^([ \t]*If[ \t]+OBJ_CONTROLE\s*\.\s*RETORNAGUIAATUAL(?:\(\))?[ \t]*<>[ \t]*(\d+)[ \t]+Then[ \t]*\r?\n[ \t]*Exit Function[ \t]*\r?\n[ \t]*End If[ \t]*(?:\r?\n|$))/i
  const trimmed = source.trimStart()
  const match = guard.exec(trimmed)
  if (match && Number(match[2]) === guideNumber) return source.slice(0, source.length - trimmed.length) + trimmed.slice(match[0].length)
}

export function specializeFlexGuideDate(source: string, guideNumber: number) {
  const dispatch = /^[ \t]*([A-Z]\w*)[ \t]*=[ \t]*OBJ_CONTROLE\.RETORNAGUIAATUAL[ \t]*\r?\n([\s\S]*?)^[ \t]*Select Case[ \t]+\1[ \t]*\r?\n([\s\S]*?)^[ \t]*End Select[ \t]*(?:\r?\n|$)/im.exec(source)
  if (!dispatch || !/^\s*[A-Z]\w*\s*=\s*""\s*$/i.test(dispatch[2]!)) return
  const selector = dispatch[1]!
  const assignment = /^\s*([A-Z]\w*)/i.exec(dispatch[2]!)![1]!
  const branches = [...dispatch[3]!.matchAll(/^[ \t]*Case[ \t]+(\d+)[ \t]*\r?\n([\s\S]*?)(?=^[ \t]*Case\b|$(?![\s\S]))/gim)]
  if (!branches.length || branches.map(part => part[0]).join('') !== dispatch[3]) return
  const dateBranch = /^\s*If\s+Trim\(\s*(<<VR_[A-Z0-9_]+>>)\s*\)\s*<>\s*""\s+Then\s+([A-Z]\w*)\s*=\s*\1\s+End If\s*$/i
  if (branches.some(branch => dateBranch.exec(branch[2]!)?.[2]?.toUpperCase() !== assignment.toUpperCase())) return
  if (new Set(branches.map(branch => Number(branch[1]))).size !== branches.length) return
  if ([...vbCode(source).matchAll(new RegExp(String.raw`\b${selector}\b`, 'gi'))].length !== 3) return
  const branch = branches.find(part => Number(part[1]) === guideNumber)
  if (!branch) return
  return source.slice(0, dispatch.index) + dispatch[2] + branch[2] + source.slice(dispatch.index + dispatch[0].length)
}

export function flexScriptRefs(source: string, scopeNames?: ReadonlySet<string>, numberedRefs?: Set<string>) {
  const scopeOnly = scopeNames !== undefined
  const code = vbCode(source)
  const refs = new Set([...code.matchAll(marker)].map(match => match[1]!.toUpperCase()))
  // Replace strings with inert tokens before examining lookup syntax.
  const strings: string[] = []
  const tokens = code.replace(quoted, (_, string: string) => { strings.push(string.replaceAll('""', '"')); return `§${strings.length - 1}§` })
  const literal = (token: string) => {
    const index = /^§(\d+)§$/.exec(token.trim())
    return index ? strings[Number(index[1])] : undefined
  }
  const numberedLookup = /\b(?:OBJ_CONTROLE\s*\.\s*)?INDEXVARIAVEL\s*\(\s*(§\d+§)\s*[+&]\s*CStr\s*\(\s*(\w+)\s*\)\s*\)/gi
  const consumedPrefixes = new Set<string>()
  if (scopeNames) {
    // Infer which guides contain the observed numbered family. Validation still
    // rejects the calculated lookups until the runtime range is proved.
    for (const match of tokens.matchAll(numberedLookup)) {
      const prefix = literal(match[1]!)?.toUpperCase()
      if (!prefix || !variableName.test(prefix)) continue
      for (const name of scopeNames) {
        if (name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length))) refs.add(name)
      }
    }
  }
  if (!scopeOnly && (/\bOBJ_CONTROLE\s*\.\s*(?:INDEXANTERIOR|RETORNAGUIAATUAL|IRPARAGUIA)\b/i.test(tokens)
    || /\b(?:ExecuteGlobal|Eval|AddCode|ExecuteStatement)\s*\(/i.test(tokens)
    || /(?:^|[:\n])\s*Execute(?:Global)?\b/i.test(tokens))) {
    throw new Error('O código usa o contexto de outra guia ou avaliação dinâmica.')
  }
  if (!scopeOnly && /\bOBJ_CONTROLE\b(?!\s*\.)/i.test(tokens)) throw new Error('O código usa uma referência indireta ao conjunto de objetos.')
  // Recognize the exact legacy idiom that walks the object array to clear a
  // named field. The effect is selected by variable, independent of position.
  const clearNamed = /^[ \t]*For\s+(\w+)\s*=\s*1\s+To\s+OBJ_CONTROLE\.QUANTIDADEOBJETOS\s*-\s*1[ \t]*\n[ \t]*If\s+OBJ_CONTROLE\.OBJETOS\(\1\)\.VARIAVEL\s*=\s*(§\d+§)\s+Then[ \t]*\n[ \t]*OBJ_CONTROLE\.OBJETOS\(\1\)\.TEXTO\s*=\s*(§\d+§)[ \t]*\n[ \t]*OBJ_CONTROLE\.OBJETOS\(\1\)\.OBJETO\.TEXT\s*=\s*(§\d+§)[ \t]*\n[ \t]*End If[ \t]*\n[ \t]*Next\b/gim
  const usingNamedClear = tokens.replace(clearNamed, (whole, _counter: string, name: string, text: string, input: string) =>
    variableName.test(literal(name) ?? '') && literal(text) === '' && literal(input) === '' ? '' : whole)
  const boundedLoop = /^[ \t]*For[ \t]+([A-Z]\w*)[ \t]*=[ \t]*(\d+)[ \t]+To[ \t]+(\d+)[ \t]*\n((?:(?!^[ \t]*(?:For|Next)\b)[\s\S])*?)^[ \t]*Next(?:[ \t]+\1)?[ \t]*(?=\n|$)/gim
  const usingBoundedLookups = usingNamedClear.replace(boundedLoop, (whole, counter: string, start: string, end: string, body: string) => {
    const first = Number(start)
    const last = Number(end)
    if (last < first || last > 1000 || last - first > 300) return whole
    const lookups = [...body.matchAll(numberedLookup)]
    if (!lookups.length || lookups.some(match => match[2]!.toUpperCase() !== counter.toUpperCase() ||
      !variableName.test(literal(match[1]!) ?? ''))) return whole
    const masked = body.replace(numberedLookup, '§INDEX§')
    if (new RegExp(String.raw`\b${counter}\b`, 'i').test(masked)) return whole
    for (const match of lookups) {
      consumedPrefixes.add(match[1]!)
      const prefix = literal(match[1]!)!.toUpperCase()
      for (let number = first; number <= last; number++) {
        const name = prefix + number
        refs.add(name)
        numberedRefs?.add(name)
      }
    }
    return masked
  })
  strings.forEach((string, index) => {
    if (consumedPrefixes.has(`§${index}§`)) return
    for (const part of string.split('|')) if (variableName.test(part.trim())) refs.add(part.trim().toUpperCase())
  })
  for (const access of usingBoundedLookups.matchAll(/\bOBJ_CONTROLE\s*\.\s*([A-Z]\w*)/gi)) {
    if (!scopeOnly && !recognizedAccess.has(access[1]!.toUpperCase())) {
      throw new Error('O código usa uma operação de formulário sem dependências verificáveis.')
    }
  }
  if (!scopeOnly && /\bOBJ_CONTROLE\s*\.\s*OBJETOS\b(?!\s*\()/i.test(usingBoundedLookups)) {
    throw new Error('O código percorre o conjunto de objetos por posição.')
  }

  const arrays = new Map<string, string[]>()
  const assignments = (name: string) => [...tokens.matchAll(new RegExp(String.raw`\b${name}\s*(?:\([^\n]*?\)\s*)?=`, 'gi'))].length
  for (const match of tokens.matchAll(/\b([A-Z][\w]*)\s*=\s*(Split|Array)\s*\(([^()\r\n]*)\)/gi)) {
    if (assignments(match[1]!) !== 1) continue
    if (new RegExp(String.raw`(?:\bReDim\s+(?:Preserve\s+)?|\bErase\s+)${match[1]}\b`, 'i').test(tokens)) continue
    const values = match[3]!.split(',').map(literal)
    const list = match[2]!.toLowerCase() === 'split' && values.length === 2 && values[1]
      ? values[0]?.split(values[1]) : values
    if (list?.length && list.every(value => value && variableName.test(value))) {
      arrays.set(match[1]!.toUpperCase(), list as string[])
    }
  }

  const lookup = (argument: string) => {
    const fixed = literal(argument)
    if (fixed && variableName.test(fixed)) return [fixed]
    const array = /^([A-Z][\w]*)\s*\(\s*[\w]+\s*\)$/i.exec(argument.trim())
    return array ? arrays.get(array[1]!.toUpperCase()) : undefined
  }
  const assignedIndices = new Set<string>()
  // A named lookup is stable after splitting; an object array position is not.
  const indexPattern = /\b(?:OBJ_CONTROLE\s*\.\s*)?INDEXVARIAVEL\s*\(\s*((?:§\d+§|[A-Z]\w*\s*\(\s*\w+\s*\)))\s*\)/gi
  for (const match of usingBoundedLookups.matchAll(indexPattern)) {
    const names = lookup(match[1]!)
    if (!names) {
      if (scopeOnly) continue
      throw new Error('INDEXVARIAVEL depende de um nome calculado em tempo de execução.')
    }
    for (const name of names) refs.add(name.toUpperCase())
    const before = usingBoundedLookups.slice(0, match.index).match(/(?:^|[:\n])\s*([A-Z]\w*)\s*=\s*$/i)
    if (before && assignments(before[1]!) === 1) assignedIndices.add(before[1]!.toUpperCase())
  }
  const withoutNamedLookups = usingBoundedLookups.replace(indexPattern, '§INDEX§')
  if (!scopeOnly && /\bINDEXVARIAVEL\s*\(/i.test(withoutNamedLookups)) {
    throw new Error('INDEXVARIAVEL depende de um nome calculado em tempo de execução.')
  }
  for (const assignment of withoutNamedLookups.matchAll(/^[ \t]*([A-Z]\w*)[ \t]*=[ \t]*§INDEX§[ \t]*$/gim)) {
    const name = assignment[1]!
    if (assignedIndices.has(name.toUpperCase())) continue
    // Reuse an index variable only when all its uses are named assignments,
    // declaration, or use as an object argument, with a first assignment before use.
    const uses = withoutNamedLookups
      .replace(new RegExp(String.raw`^[ \t]*(?:Dim[ \t]+${name}|\b${name}\s*=\s*§INDEX§)[ \t]*$`, 'gim'), '')
      .replace(new RegExp(String.raw`\bOBJ_CONTROLE\s*\.\s*(?:OBJETOS|IRPARAOBJETO)\s*\(\s*${name}\s*\)`, 'gi'), '')
    if (!new RegExp(String.raw`\b${name}\b`, 'i').test(uses) &&
      !new RegExp(String.raw`\b${name}\b`, 'i').test(withoutNamedLookups.slice(0, assignment.index).replace(
        new RegExp(String.raw`^[ \t]*Dim[ \t]+${name}[ \t]*$`, 'gim'), ''))) assignedIndices.add(name.toUpperCase())
  }
  for (const object of withoutNamedLookups.matchAll(/\bOBJ_CONTROLE\s*\.\s*(?:OBJETOS|IRPARAOBJETO)\s*\(\s*([^)]*)\)/gi)) {
    const index = object[1]!.trim().toUpperCase()
    if (!scopeOnly && index !== '§INDEX§' && !assignedIndices.has(index)) {
      throw new Error('O código acessa OBJ_CONTROLE por índice que pode mudar ao separar as abas.')
    }
  }
  return refs
}
