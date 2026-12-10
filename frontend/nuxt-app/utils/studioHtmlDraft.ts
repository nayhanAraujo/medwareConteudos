import { parseFragment, type DefaultTreeAdapterTypes as T } from 'parse5'

type Element = T.Element
const elements = (nodes: T.ChildNode[]): Element[] => nodes.filter((node): node is Element => 'tagName' in node)
const attrs = (node: Element, name: string) => node.attrs.find(attribute => attribute.name === name)?.value ?? ''
const classes = (node: Element) => attrs(node, 'class').split(/\s+/)
const walk = (node: Element): Element[] => [node, ...elements(node.childNodes).flatMap(walk)]
const plainText = (node: T.ChildNode): string => 'value' in node ? node.value :
  'childNodes' in node ? node.childNodes.map(plainText).join('') : ''
const location = (node: Element) => {
  const loc = node.sourceCodeLocation
  return loc?.startTag && (loc.endTag || node.tagName === 'input') ? loc : undefined
}
const escape = (value: string) => value.replace(/[&<>"]/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!)
const variable = /^VR_[A-Za-z0-9_]+$/
const control = (node: Element) => ['input', 'select', 'textarea'].includes(node.tagName) && variable.test(attrs(node, 'id'))
const normalized = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase()

export function inspectStudioHtml(source: string) {
  const children = elements(parseFragment(source, { sourceCodeLocationInfo: true }).childNodes)
  const containers = children.filter(node => attrs(node, 'id') === 'containerHtml')
  const all = containers.length === 1 ? walk(containers[0]!) : []
  const ids = new Map<string, number>()
  for (const node of children.flatMap(walk)) {
    const id = attrs(node, 'id').toLowerCase()
    if (id) ids.set(id, (ids.get(id) ?? 0) + 1)
  }
  const sections = all.filter(node => /^Collapse\w+/i.test(attrs(node, 'id'))).map(node => {
    const children = elements(node.childNodes)
    const title = children[0]
    const validTitle = title && classes(title).includes('tituloSessao') && location(title)
    const id = attrs(node, 'id')
    const located = location(node)
    const nested = children.some(child => walk(child).some(inner => /^Collapse/i.test(attrs(inner, 'id'))))
    const editable = Boolean(node.tagName === 'div' && located && validTitle && !nested &&
      ids.get(id.toLowerCase()) === 1 && node.parentNode && 'tagName' in node.parentNode && location(node.parentNode))
    const fields = children.slice(validTitle ? 1 : 0).flatMap(row => {
      const members = walk(row)
      const controls = members.filter(control)
      return controls.map(element => {
        const id = attrs(element, 'id')
        const label = members.find(item => attrs(item, 'for') === id && !attrs(item, 'id'))
        return { id, name: label ? plainText(label).trim() || id : id, row, element,
          editable: editable && row !== element && controls.length === 1 && Boolean(location(row)) && ids.get(id.toLowerCase()) === 1 }
      })
    })
    const titleText = title && elements(title.childNodes).filter(child => classes(child).includes('tituloSessaoTexto'))
    const labelNode = titleText?.length === 1 ? titleText[0] : title
    return { id, name: validTitle && labelNode ? plainText(labelNode).trim() || id : id, node, title: labelNode, editable, fields }
  })
  const represented = new Set(sections.flatMap(section => section.fields.map(field => field.element)))
  return { sections, unclassified: all.filter(node => control(node) && !represented.has(node)).map(node => attrs(node, 'id')),
    ids, children }
}

export type HtmlOperation =
  | { type: 'source', source: string }
  | { type: 'add-field', section: string, id: string, label: string, unit: string }
  | { type: 'move-field', id: string, section: string, before?: string }
  | { type: 'remove-field', id: string }
  | { type: 'add-section', beside: string, id: string, label: string }
  | { type: 'rename-section', id: string, label: string }
  | { type: 'move-section', id: string, before: string }
  | { type: 'undo' }
  | { type: 'redo' }

export type HtmlCommand = HtmlOperation & { commandId: string, baseRevision: number }

function relocate(source: string, start: number, end: number, at: number) {
  if (at >= start && at <= end) return source
  const fragment = source.slice(start, end)
  const remainder = source.slice(0, start) + source.slice(end)
  const index = at > end ? at - (end - start) : at
  return remainder.slice(0, index) + fragment + remainder.slice(index)
}

const splice = (source: string, start: number, end: number, value: string) => source.slice(0, start) + value + source.slice(end)

// Removal is intentionally limited to fragments whose scripts and selectors can be determined statically.
function checkRemoval(source: string, document: ReturnType<typeof inspectStudioHtml>, row: Element) {
  const region = location(row)!
  const outside = splice(source, region.startOffset, region.endOffset, '')
  if (walk(row).some(node => node !== row && ['script', 'style', 'iframe', 'object', 'embed'].includes(node.tagName)))
    throw new Error('A linha contém conteúdo auxiliar. Revise pelo código.')
  for (const node of walk(row)) {
    for (const key of ['id', 'name']) {
      const value = attrs(node, key)
      if (value && outside.toLowerCase().includes(value.toLowerCase()))
        throw new Error(`Há referência externa a ${value}. Revise pelo código.`)
    }
    for (const name of classes(node).filter(Boolean)) {
      if (outside.includes('.' + name) || outside.includes('"' + name + '"') || outside.includes("'" + name + "'"))
        throw new Error(`Há seletores que podem referenciar a classe ${name}. Revise pelo código.`)
    }
  }
  const outsideNodes = document.children.flatMap(walk).filter(node => {
    const at = node.sourceCodeLocation?.startOffset
    return at === undefined || at < region.startOffset || at >= region.endOffset
  })
  if (outsideNodes.some(node => node.attrs.some(attr => attr.name.startsWith('on')) ||
    node.tagName === 'script' && (node.attrs.length || !/^\s*function\s+iniciarFuncoes\s*\(\s*\)\s*\{\s*\}\s*iniciarFuncoes\s*\(\s*\)\s*;?\s*$/.test(plainText(node))) ||
    node.tagName === 'style' && plainText(node).trim())) {
    throw new Error('A remoção depende de scripts ou CSS cuja relação não pode ser comprovada. Revise pelo código.')
  }
}

export function editStudioHtml(source: string, operation: Exclude<HtmlOperation, {type: 'undo' | 'redo'}>) {
  if (operation.type === 'source') return operation.source
  const document = inspectStudioHtml(source)
  const section = (id: string) => {
    const found = document.sections.find(item => item.id === id && item.editable)
    if (!found) throw new Error('Seção ambígua ou incompatível com edição visual. Abra a aba Código.')
    return found
  }
  const field = (id: string) => {
    const found = document.sections.flatMap(item => item.fields).find(item => item.id === id && item.editable)
    if (!found) throw new Error('Campo ambíguo ou incompatível com edição visual. Abra a aba Código.')
    return found
  }
  switch (operation.type) {
    case 'add-field': {
      const parent = section(operation.section)
      const id = operation.id
      if (!variable.test(id) || !operation.label.trim() ||
        [id, id + '_NORMALIDADE', id + '_COMENTARIONORMALIDADE'].some(key => document.ids.has(key.toLowerCase())))
        throw new Error('Variável inválida ou já presente no modelo.')
      const at = location(parent.node)!.endTag!.startOffset
      const row = `<div class="campoMedida"><div class="descricaoMedida"><span for="${id}">${escape(operation.label)}</span></div><div><input class="campoMedida" type="number" step="any" id="${id}"></div><div><span>${escape(operation.unit)}</span><span for="${id}" id="${id}_NORMALIDADE"></span><span for="${id}" id="${id}_COMENTARIONORMALIDADE"></span></div></div>`
      return splice(source, at, at, row)
    }
    case 'move-field': {
      const current = field(operation.id)
      const parent = section(operation.section)
      const before = operation.before && field(operation.before)
      if (before && before.row.parentNode !== parent.node) throw new Error('O campo de referência pertence a outra seção.')
      const range = location(current.row)!
      const at = before ? location(before.row)!.startOffset : location(parent.node)!.endTag!.startOffset
      return relocate(source, range.startOffset, range.endOffset, at)
    }
    case 'remove-field': {
      const current = field(operation.id)
      checkRemoval(source, document, current.row)
      const range = location(current.row)!
      return splice(source, range.startOffset, range.endOffset, '')
    }
    case 'rename-section': {
      const current = section(operation.id)
      const title = current.title!
      if (!operation.label.trim() || !location(title) || elements(title.childNodes).length) throw new Error('Título vazio ou com marcação. Revise pelo código.')
      const range = location(title)!
      const original = source.slice(range.startTag!.endOffset, range.endTag!.startOffset)
      const prefix = /^(?:\s|&nbsp;)+/i.exec(original)?.[0] ?? ''
      return splice(source, range.startTag!.endOffset, range.endTag!.startOffset, prefix + escape(operation.label))
    }
    case 'add-section': {
      const neighbor = section(operation.beside)
      if (!/^Collapse[A-Za-z0-9_]+$/.test(operation.id) || !operation.label.trim() ||
        document.ids.has(operation.id.toLowerCase())) throw new Error('Identificador de seção inválido, repetido ou sem título.')
      const indices = document.children.flatMap(walk).map(node => attrs(node, 'indeximpressao')).filter(Boolean)
      if (indices.some(value => !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) throw new Error('Ordem de impressão ambígua. Revise pelo código.')
      const index = Math.max(0, ...indices.map(Number)) + 1
      const percent = attrs(neighbor.node, 'percent')
      if (!/^\d+$/.test(percent) || Number(percent) < 1 || Number(percent) > 100 || attrs(neighbor.node, 'ats') !== 'imprimir')
        throw new Error('Parâmetros de impressão da seção vizinha incompatíveis.')
      const at = location(neighbor.node)!.endOffset
      return splice(source, at, at, `<div id="${operation.id}" ats="imprimir" percent="${percent}" indexImpressao="${index}"><div class="tituloSessao">${escape(operation.label)}</div></div>`)
    }
    case 'move-section': {
      const current = section(operation.id)
      const before = section(operation.before)
      // The complete printable element moves; its print attributes remain unchanged.
      if (walk(current.node).includes(before.node) || walk(before.node).includes(current.node)) throw new Error('Seções aninhadas exigem revisão pelo código.')
      const range = location(current.node)!
      return relocate(source, range.startOffset, range.endOffset, location(before.node)!.startOffset)
    }
  }
}

export interface HtmlDraft {
  id: string
  owner: number
  revision: number
  original: string
  source: string
  past: string[]
  future: string[]
  history: { id: string, payload: string, revision: number, type: HtmlOperation['type'] }[]
}

export function applyHtmlCommand(draft: HtmlDraft, command: HtmlCommand): HtmlDraft {
  const payload = JSON.stringify(command)
  const previous = draft.history.find(item => item.id === command.commandId)
  if (previous) {
    if (previous.payload !== payload) throw new Error('Identificador de comando já usado.')
    return draft
  }
  if (command.baseRevision !== draft.revision) throw new Error('A revisão mudou. Confira o rascunho antes de continuar.')
  let { source, past, future } = draft
  if (command.type === 'undo') {
    if (!past.length) throw new Error('Nenhuma alteração para desfazer.')
    future = [...future, source]
    source = past.at(-1)!
    past = past.slice(0, -1)
  } else if (command.type === 'redo') {
    if (!future.length) throw new Error('Nenhuma alteração para refazer.')
    past = [...past, source]
    source = future.at(-1)!
    future = future.slice(0, -1)
  } else {
    const edited = editStudioHtml(source, command)
    if (edited !== source) {
      past = [...past, source]
      future = []
      source = edited
    }
  }
  const revision = draft.revision + 1
  return { ...draft, source, past, future, revision,
    history: [...draft.history, { id: command.commandId, payload, revision, type: command.type }] }
}

export function resolveHtmlName<T extends {id: string, name: string}>(value: string, items: T[]) {
  const term = normalized(value)
  const byId = items.filter(item => normalized(item.id) === term)
  const matches = byId.length ? byId : items.filter(item => normalized(item.name) === term)
  if (matches.length !== 1) throw new Error(matches.length
    ? `“${value}” é ambíguo. Informe o identificador exato.`
    : `“${value}” não foi encontrado. Confira o nome ou informe o identificador.`)
  return matches[0]!
}
