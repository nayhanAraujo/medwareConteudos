import { flexMaxTwips, moveFlexFields } from './laudosFlexGeometry.ts'
import { flexCopyVariable, type FlexGuide, type FlexObject } from './laudosFlexVisual.ts'

const types = { 'rotulo': 'LB', 'texto curto': 'TX', 'texto longo': 'TG', 'caixa de selecao': 'CHK' } as const
const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase()
const literal = (text: string) => text.trim().replace(/^["“](.*)["”]$/s, '$1')
type Properties = Partial<Pick<FlexObject, 'title' | 'text' | 'preText' | 'postText' | 'fontFamily' | 'fontSizePoints' | 'bold' | 'italic'>>
type Instruction =
  | { kind: 'add', type: FlexObject['type'], title: string, variable: string }
  | { kind: 'move', name: string, x: number, y: number, absolute: boolean }
  | { kind: 'relative', name: string, reference: string, edge: 'below' | 'above' | 'right' | 'left' }
  | { kind: 'resize', name: string, width: number, height: number }
  | { kind: 'duplicate', name: string }
  | { kind: 'properties', name: string, changes: Properties }

function clauses(text: string) {
  return (text.match(/(?:["“][^"”]*["”]|[^;\r\n"“])+|["“]/g) ?? [])
    .flatMap(line => line.split(/\s+e\s+(?=(?:adicione|mova|redimensione|duplique|altere|renomeie)\s)(?=(?:[^"“”]*["“][^"“”]*["”])*[^"“”]*$)/i))
    .map(line => line.trim().replace(/\.$/, '')).filter(Boolean)
}

function parse(line: string): Instruction {
  let match = /^adicione\s+(?:um |uma )?(r[oó]tulo|texto curto|texto longo|caixa de sele[cç][aã]o)\s+(?:chamad[oa]\s+)?(.+?)\s+(?:com (?:a )?vari[aá]vel\s+)?(VR_[A-Z][A-Z0-9_]*)$/i.exec(line)
  if (match) return { kind: 'add', type: types[normalize(match[1]!) as keyof typeof types], title: literal(match[2]!), variable: match[3]!.toUpperCase() }
  match = /^mova\s+(.+?)\s+(?:para\s+)?(baixo|abaixo|cima|acima|(?:[aà]\s+)?direita|(?:[aà]\s+)?esquerda)\s+(?:de|do|da)\s+(.+)$/i.exec(line)
  if (match) {
    const direction = normalize(match[2]!)
    const edge = direction.endsWith('direita') ? 'right' : direction.endsWith('esquerda') ? 'left'
      : direction.endsWith('cima') ? 'above' : 'below'
    return { kind: 'relative', name: match[1]!, reference: match[3]!, edge }
  }
  match = /^mova\s+(.+?)\s+para\s+x\s*=?\s*(\d+)\s*[,;]?\s*(?:e\s+)?y\s*=?\s*(\d+)$/i.exec(line)
  if (match) return { kind: 'move', name: match[1]!, x: +match[2]!, y: +match[3]!, absolute: true }
  match = /^mova\s+(.+?)\s+(\d+)\s*(?:twips?\s+)?(?:para\s+[oa]\s+)?(direita|esquerda|cima|baixo)$/i.exec(line)
    ?? /^mova\s+(.+?)\s+(\d+)\s*(?:twips?\s+)?para\s+(cima|baixo)$/i.exec(line)
  if (match) {
    const amount = Number(match[2])
    const direction = normalize(match[3]!)
    return { kind: 'move', name: match[1]!, x: direction === 'direita' ? amount : direction === 'esquerda' ? -amount : 0,
      y: direction === 'baixo' ? amount : direction === 'cima' ? -amount : 0, absolute: false }
  }
  match = /^redimensione\s+(.+?)\s+para\s+(\d+)\s*(?:x|por)\s*(\d+)$/i.exec(line)
  if (match) return { kind: 'resize', name: match[1]!, width: +match[2]!, height: +match[3]! }
  match = /^duplique\s+(.+)$/i.exec(line)
  if (match) return { kind: 'duplicate', name: match[1]! }
  match = /^renomeie\s+(.+?)\s+para\s+(.+)$/i.exec(line)
  if (match) return { kind: 'properties', name: match[1]!, changes: { title: literal(match[2]!) } }
  match = /^altere\s+(?:[oa]\s+)?(t[ií]tulo|texto|pr[eé]-texto|p[oó]s-texto|fonte|tamanho da fonte|negrito|it[aá]lico|vari[aá]vel)\s+(?:de|do|da)\s+(.+?)\s+para\s+(.+)$/i.exec(line)
  if (match) {
    const property = normalize(match[1]!)
    const value = literal(match[3]!)
    const name = match[2]!
    if (property === 'variavel') throw new Error('A variável de um campo existente permanece fixa.')
    if (property === 'negrito' || property === 'italico') {
      if (!['sim', 'nao'].includes(normalize(value))) throw new Error('Informe “sim” ou “não” para negrito ou itálico.')
      return { kind: 'properties', name, changes: { [property === 'negrito' ? 'bold' : 'italic']: normalize(value) === 'sim' } }
    }
    if (property === 'tamanho da fonte') {
      const size = Number(value.replace(',', '.'))
      if (!Number.isFinite(size) || size < 1 || size > 144) throw new Error('Informe um tamanho de fonte entre 1 e 144 pontos.')
      return { kind: 'properties', name, changes: { fontSizePoints: size } }
    }
    const keys = { titulo: 'title', texto: 'text', 'pre-texto': 'preText', 'pos-texto': 'postText', fonte: 'fontFamily' } as const
    return { kind: 'properties', name, changes: { [keys[property as keyof typeof keys]]: value } }
  }
  throw new Error('Instrução fora do formato. Use um dos exemplos e separe as ações por ponto e vírgula.')
}

const label = (field: FlexObject) => field.title || field.variable || field.type
export class FlexCommandChoice extends Error {
  nameToResolve: string
  choices: { id: number, title: string, variable: string }[]

  constructor(nameToResolve: string, choices: FlexCommandChoice['choices']) {
    super(`Há mais de um campo chamado “${nameToResolve}”. Escolha o campo antes de continuar.`)
    this.nameToResolve = nameToResolve
    this.choices = choices
  }
}

function resolveFields(fields: FlexObject[], name: string, selection: ReadonlySet<number>, choices: ReadonlyMap<string, number>, reference = false) {
  const named = normalize(literal(name))
  const query = named.replace(/^(?:o |a |os |as )/, '')
  const selected = /^(?:(?:este|esse) campo|(?:esta|essa) medida|(?:campos? |itens? )?selecionad[oa]s?|sele[cç][aã]o)$/.test(query)
  const exactVariable = fields.filter(field => field.variable && normalize(field.variable) === query)
  const withTitle = (title: string) => fields.filter(field => [field.title, field.type === 'LB' ? field.text : '']
    .some(value => value && normalize(value) === title))
  const exactTitle = withTitle(named)
  let result = selected ? fields.filter(field => selection.has(field.id))
    : exactVariable.length ? exactVariable
      : exactTitle.length ? exactTitle : withTitle(query)
  if (!result.length) throw new Error(selected ? 'Selecione um campo na guia antes de aplicar a instrução.' : `Campo “${literal(name)}” não encontrado nesta guia.`)
  if (!selected && result.length > 1) {
    const chosen = choices.get(name)
    if (!result.some(field => field.id === chosen)) {
      throw new FlexCommandChoice(name, result.map(field => ({ id: field.id, title: label(field), variable: field.variable })))
    }
    result = result.filter(field => field.id === chosen)
  }
  if (!reference && result.some(field => !field.editable)) throw new Error('A seleção contém um campo disponível somente para consulta.')
  return result
}

export function prepareFlexCommands(
  input: string, guide: FlexGuide, selected: ReadonlySet<number>, reserved: Iterable<string>, firstId: number,
  choices: ReadonlyMap<string, number> = new Map()
) {
  if (input.length > 8000) throw new Error('A instrução deve ter até 8.000 caracteres.')
  const lines = clauses(input)
  if (!lines.length || lines.length > 12) throw new Error('Informe de uma a doze ações por instrução.')
  const ops = lines.map(parse)
  const used = new Set([...reserved, ...guide.objects.map(field => field.variable)].map(name => normalize(name)))
  let fields = guide.objects
  let nextId = firstId
  const summaries = []
  const select = new Set<number>()
  for (const operation of ops) {
    if (operation.kind === 'add') {
      if (!operation.title || used.has(normalize(operation.variable))) throw new Error('Informe título e variável única para o novo campo.')
      const y = Math.min(flexMaxTwips, Math.max(300, ...fields.map(field => field.y + field.height + 150)))
      const item = { id: nextId--, editable: true, type: operation.type, variable: operation.variable, title: operation.title,
        text: operation.type === 'LB' ? operation.title : '', x: 300, y, width: 2700, height: operation.type === 'TG' ? 900 : 360 }
      fields = [...fields, item]
      used.add(normalize(item.variable))
      select.add(item.id)
      summaries.push(`Adicionar ${item.title} (${item.variable}).`)
      continue
    }
    const targets = resolveFields(fields, operation.name, selected, choices)
    const description = targets.map(label).join(', ')
    let changes: FlexObject[]
    switch (operation.kind) {
    case 'relative': {
      const references = resolveFields(fields, operation.reference, selected, choices, true)
      const reference = references[0]!
      if (references.length !== 1 || targets.some(target => target.id === reference.id)) {
        throw new Error('Escolha um campo de referência diferente dos campos que serão movidos.')
      }
      const gap = 150
      const x = operation.edge === 'right' ? reference.x + reference.width + gap - Math.min(...targets.map(field => field.x))
        : operation.edge === 'left' ? reference.x - gap - Math.max(...targets.map(field => field.x + field.width)) : 0
      const y = operation.edge === 'below' ? reference.y + reference.height + gap - Math.min(...targets.map(field => field.y))
        : operation.edge === 'above' ? reference.y - gap - Math.max(...targets.map(field => field.y + field.height)) : 0
      changes = moveFlexFields(targets, { x, y })
      if (changes[0]!.x - targets[0]!.x !== x || changes[0]!.y - targets[0]!.y !== y) {
        throw new Error('Não há espaço nessa posição dentro dos limites do formulário.')
      }
      const edges = { below: 'abaixo', above: 'acima', left: 'à esquerda', right: 'à direita' }
      summaries.push(`Mover ${description} ${edges[operation.edge]} de ${label(reference)}.`)
      break
    }
    case 'move': {
      if (![operation.x, operation.y].every(value => Number.isSafeInteger(value) && Math.abs(value) <= flexMaxTwips)) throw new Error('Informe coordenadas de até 99999 twips.')
      const x = operation.absolute ? operation.x - Math.min(...targets.map(item => item.x)) : operation.x
      const y = operation.absolute ? operation.y - Math.min(...targets.map(item => item.y)) : operation.y
      changes = moveFlexFields(targets, { x, y })
      const dx = changes[0]!.x - targets[0]!.x
      const dy = changes[0]!.y - targets[0]!.y
      summaries.push(`Mover ${description} em X ${dx}, Y ${dy} twips.`)
      break
    }
    case 'resize':
      if (targets.length !== 1) throw new Error('Escolha um único campo para redimensionar.')
      if ([operation.width, operation.height].some(value => !Number.isSafeInteger(value) || value < 15 || value > flexMaxTwips)) {
        throw new Error('Largura e altura devem ficar entre 15 e 99999 twips.')
      }
      changes = targets.map(field => ({ ...field, width: operation.width, height: operation.height }))
      summaries.push(`Redimensionar ${description} para ${operation.width} × ${operation.height} twips.`)
      break
    case 'duplicate': {
      if (targets.some(field => field.type === 'BTN' || field.hasFunction)) throw new Error('Botões e campos com função própria ficam fora da duplicação por instrução.')
      const copies = moveFlexFields(targets, { x: 225, y: 225 }).map(field => {
        const variable = flexCopyVariable(field.variable, used)
        used.add(normalize(variable))
        return { ...field, id: nextId--, variable, copiedFrom: field.copiedFrom ?? (field.id >= 0 ? field.id : undefined) }
      })
      fields = [...fields, ...copies]
      copies.forEach(field => select.add(field.id))
      summaries.push(`Duplicar ${description} como ${copies.map(field => field.variable).join(', ')}.`)
      continue
    }
    case 'properties':
      changes = targets.map(field => ({ ...field, ...operation.changes }))
      summaries.push(`Editar ${description} · ${Object.values(operation.changes).map(String).join(', ')}.`)
      break
    }
    const byId = new Map(changes.map(field => [field.id, field]))
    fields = fields.map(field => byId.get(field.id) ?? field)
    changes.forEach(field => select.add(field.id))
  }
  return { guide: { ...guide, objects: fields }, summaries, select, nextId }
}
