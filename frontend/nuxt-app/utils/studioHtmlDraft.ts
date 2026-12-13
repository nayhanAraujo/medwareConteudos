import { parseFragment, serialize, type DefaultTreeAdapterTypes as T } from 'parse5'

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
    const id = attrs(node, 'id')
    const titleClasses = ['tituloSessao', id, id.replace(/\d+$/, '')].map(name => name.toLowerCase())
    const validTitle = title && classes(title).some(name => titleClasses.includes(name.toLowerCase())) && location(title)
    const located = location(node)
    const nested = children.some(child => walk(child).some(inner => /^Collapse/i.test(attrs(inner, 'id'))))
    const blocked = !validTitle ? 'O bloco não tem um título de seção reconhecido.' :
      nested ? 'O bloco tem seções aninhadas.' : ids.get(id.toLowerCase()) !== 1 ? 'O ID da seção está repetido.' :
      node.tagName !== 'div' || !located || !node.parentNode || !('tagName' in node.parentNode) || !location(node.parentNode) ?
        'Os limites da seção não puderam ser confirmados na fonte.' : ''
    const editable = !blocked
    const fields = children.slice(validTitle ? 1 : 0).flatMap(row => {
      const members = walk(row)
      const controls = members.filter(control)
      return controls.map(element => {
        const id = attrs(element, 'id')
        const label = members.find(item => attrs(item, 'for') === id && !attrs(item, 'id'))
        const unit = members.find(item => attrs(item, 'for') === id && classes(item).includes('unidadeMedida')) ??
          (controls.length === 1 ? members.find(item => !attrs(item, 'for') && classes(item).includes('unidadeMedida')) : undefined)
        const reason = blocked || (controls.length !== 1 ? 'A linha contém mais de um controle VR_.' :
          ids.get(id.toLowerCase()) !== 1 ? 'O ID da medida está repetido.' :
          row === element || !location(row) || !location(element) ? 'Os limites da linha ou do controle não puderam ser confirmados na fonte.' : '')
        return { id, name: label ? plainText(label).replace(/\s+/g, ' ').trim() || id : id, row, element,
          unit: unit ? plainText(unit).trim() : '', inputType: attrs(element, 'type') || element.tagName,
          readOnly: element.attrs.some(attribute => ['readonly', 'disabled'].includes(attribute.name)),
          editable: !reason, reason }
      })
    })
    const titleText = title && elements(title.childNodes).filter(child => classes(child).includes('tituloSessaoTexto'))
    const labelNode = titleText?.length === 1 ? titleText[0] : title
    return { id, name: validTitle && labelNode ? plainText(labelNode).replace(/\s+/g, ' ').trim() || id : id, node, title: labelNode, editable, reason: blocked, fields }
  })
  const represented = new Set(sections.flatMap(section => section.fields.map(field => field.element)))
  return { sections, unclassified: all.filter(node => control(node) && !represented.has(node)).map(node => attrs(node, 'id')),
    ids, children }
}

type HtmlFieldPosition = { section: string, before?: string, atStart?: boolean }

export type HtmlPlacementTarget = HtmlFieldPosition & { label: string }

export function studioHtmlPlacementTargets(structure: ReturnType<typeof inspectStudioHtml>, movingId?: string) {
  return structure.sections.filter(group => group.editable).flatMap(group => {
    const children = elements(group.node.childNodes)
    const positions: HtmlPlacementTarget[] = []
    const current = group.fields.find(field => field.id === movingId)?.row
    const currentIndex = current ? children.indexOf(current) : -1
    if (children.length > 1 && currentIndex !== 1) positions.push({ section: group.id, atStart: true, label: 'Início da seção' })
    for (const field of group.fields) {
      if (field.editable && field.row !== current && field.row !== children[1] &&
          (currentIndex < 0 || field.row !== children[currentIndex + 1])) {
        positions.push({ section: group.id, before: field.id, label: 'Antes de ' + field.name })
      }
    }
    if (currentIndex !== children.length - 1)
      positions.push({ section: group.id, label: children.length === 1 ? 'Inserir na seção vazia' : 'Fim da seção' })
    return positions
  })
}

export type HtmlOperation =
  | { type: 'source', source: string }
  | ({ type: 'add-field', id: string, label: string, unit: string } & HtmlFieldPosition)
  | ({ type: 'move-field', id: string } & HtmlFieldPosition)
  | { type: 'remove-field', id: string }
  | { type: 'add-section', beside: string, id: string, label: string }
  | { type: 'rename-section', id: string, label: string }
  | { type: 'move-section', id: string, before: string }
  | { type: 'undo' }
  | { type: 'redo' }

export type HtmlCommand = HtmlOperation & { commandId: string, baseRevision: number }

function relocate(source: string, start: number, end: number, at: number, replacement?: string) {
  if (at >= start && at <= end) return source
  const fragment = replacement ?? source.slice(start, end)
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
  const fieldPosition = (parent: ReturnType<typeof section>, position: HtmlFieldPosition) => {
    const before = position.before && field(position.before)
    if (before) {
      if (before.row.parentNode !== parent.node) throw new Error('O campo de referência pertence a outra seção.')
      return location(before.row)!.startOffset
    }
    if (position.atStart) return location(elements(parent.node.childNodes)[0]!)!.endOffset
    return location(parent.node)!.endTag!.startOffset
  }
  switch (operation.type) {
    case 'add-field': {
      const parent = section(operation.section)
      const id = operation.id
      if (!variable.test(id) || !operation.label.trim() ||
        [id, id + '_NORMALIDADE', id + '_COMENTARIONORMALIDADE'].some(key => document.ids.has(key.toLowerCase())))
        throw new Error('Variável inválida ou já presente no modelo.')
      const at = fieldPosition(parent, operation)
      const inputGroup = parent.fields.some(item => item.editable && classes(item.row).includes('input-group'))
      const description = `<span for="${id}">${escape(operation.label)}</span>`
      const input = `<input class="campoMedida" type="number" step="any" id="${id}">`
      const details = `<span class="unidadeMedida">${escape(operation.unit)}</span><span for="${id}" class="referencia ml-2" id="${id}_NORMALIDADE"></span><span for="${id}" id="${id}_COMENTARIONORMALIDADE"></span>`
      const row = inputGroup
        ? `<div class="d-flex input-group"><div class="descricaoMedida align-content-center input-group-prepend">${description}</div><div class="d-flex flex-wrap">${input}<div class="p-0 m-0 input-group-text small bg-transparent border-0">${details}</div></div></div>`
        : `<div class="laudo-linha"><div class="descricaoMedida">${description}</div><div class="laudo-campo-wrapper">${input}${details}</div></div>`
      return splice(source, at, at, row)
    }
    case 'move-field': {
      const current = field(operation.id)
      const parent = section(operation.section)
      const range = location(current.row)!
      const at = fieldPosition(parent, operation)
      let fragment = source.slice(range.startOffset, range.endOffset)
      const origin = document.sections.find(group => group.node === current.row.parentNode)!
      if (origin.id !== parent.id) {
        const offsets = walk(current.row).flatMap(node => {
          const attr = node.sourceCodeLocation?.attrs?.['data-parent']
          const value = attrs(node, 'data-parent')
          return attr && (value === origin.id || value === '#' + origin.id) ? [{ attr, value }] : []
        }).sort((a, b) => b.attr.startOffset - a.attr.startOffset)
        for (const { attr, value } of offsets) {
          const start = attr.startOffset - range.startOffset
          const end = attr.endOffset - range.startOffset
          const updated = fragment.slice(start, end).replace(/(=\s*)(["']?)[^"']*?\2$/, (_, equals, quote) =>
            equals + quote + (value.startsWith('#') ? '#' : '') + parent.id + quote)
          fragment = splice(fragment, start, end, updated)
        }
      }
      return relocate(source, range.startOffset, range.endOffset, at, fragment)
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
  const exact = byId.length ? byId : items.filter(item => normalized(item.name) === term)
  const bare = term.replace(/^(?:o|a|os|as)\s+/, '')
  const matches = exact.length || bare === term ? exact : items.filter(item =>
    normalized(item.id) === bare || normalized(item.name) === bare)
  if (matches.length !== 1) throw new Error(matches.length
    ? `“${value}” é ambíguo. Informe o identificador exato.`
    : `“${value}” não foi encontrado. Confira o nome ou informe o identificador.`)
  return matches[0]!
}

const previewTags = new Set(('style div section article main header footer aside nav span p h1 h2 h3 h4 h5 h6 b strong i em u small br hr ' +
  'ul ol li dl dt dd figure figcaption label input button textarea select option optgroup img a table thead tbody tfoot tr th td colgroup col ' +
  'svg g path polygon polyline circle ellipse rect line text tspan defs use symbol clippath mask lineargradient radialgradient stop title desc').split(' '))
const previewResources = new Set('src srcset href xlink:href action formaction ping poster background cite longdesc manifest data'.split(' '))

export function studioHtmlPreview(source: string, structure: ReturnType<typeof inspectStudioHtml>, baseStyles = '') {
  const keys = new Map<number, string>()
  const targets: { section: string, field: string }[] = []
  function register(node: Element, section: string, field = '') {
    const position = node.sourceCodeLocation?.startOffset
    if (position === undefined || keys.has(position)) return
    keys.set(position, String(targets.push({ section, field }) - 1))
  }
  for (const section of structure.sections) {
    if (structure.ids.get(section.id.toLowerCase()) !== 1) continue
    register(section.node, section.id)
    for (const field of section.fields) {
      if (structure.ids.get(field.id.toLowerCase()) === 1 && section.fields.filter(item => item.row === field.row).length === 1) {
        register(field.row, section.id, field.id)
      }
    }
  }
  const fragment = parseFragment(source, { sourceCodeLocationInfo: true })
  function clean(parent: T.DocumentFragment | Element) {
    parent.childNodes = parent.childNodes.filter(node => {
      if ('value' in node) return true
      if (!('tagName' in node) || !previewTags.has(node.tagName.toLowerCase())) return false
      node.attrs = node.attrs.filter(attr => {
        const name = attr.name.toLowerCase()
        if (name.startsWith('on') || name.startsWith('data-studio-preview') || ['is', 'target', 'autofocus', 'form', 'srcdoc'].includes(name)) return false
        return !previewResources.has(name) || node.tagName === 'use' && name === 'href' && /^#[\w:.-]+$/.test(attr.value)
      })
      const marker = keys.get(node.sourceCodeLocation?.startOffset ?? -1)
      if (marker !== undefined) node.attrs.push({ name: 'data-studio-preview-key', value: marker })
      if (classes(node).includes('collapse') && !classes(node).includes('show')) {
        const classAttribute = node.attrs.find(attr => attr.name === 'class')!
        classAttribute.value += ' show'
      }
      clean(node)
      return true
    })
  }
  clean(fragment)
  const csp = "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"
  const styles = '[data-studio-preview-key]{cursor:pointer}[data-studio-preview-selected]{outline:2px solid #1263db!important;outline-offset:-2px}' +
    '[data-studio-preview-key] :is(input,select,textarea,button){pointer-events:none}' +
    '[data-studio-preview-key] [data-studio-preview-control]{pointer-events:auto}' +
    '[data-studio-preview-icon] svg{width:1em;height:1em;vertical-align:-.125em}' +
    '[data-studio-preview-positioning] .collapse[data-studio-preview-key]{display:block!important}' +
    '[data-studio-preview-key] button[data-studio-preview-placement]{pointer-events:auto;display:block;width:100%;min-height:44px;' +
    'margin-block:4px;padding:4px 8px;border:2px dashed #1263db;border-radius:6px;background:#eff6ff;color:#153766;' +
    'font:600 14px system-ui;white-space:normal;overflow-wrap:anywhere;cursor:pointer}' +
    '[data-studio-preview-placement]:hover,[data-studio-preview-placement][aria-pressed=true]{background:#1263db!important;color:white!important}'
  return { html: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>${baseStyles}</style><style>${styles}</style></head><body>${serialize(fragment)}</body></html>`, targets }
}

export async function validateStudioHtml(source: string, validate: (source: string) => Promise<unknown>) {
  const content = source.replace(/^\uFEFF/, '')
  if (!content.trim()) throw new Error('O HTML está vazio. Insira código para validar.')
  const result = await validate(content)
  const messages = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string')
  if (!result || typeof result !== 'object' || !('isValid' in result) || typeof result.isValid !== 'boolean' ||
      !('errors' in result) || !messages(result.errors) || !('warnings' in result) || !messages(result.warnings) ||
      result.isValid !== (result.errors.length === 0)) throw new Error('A API retornou um resultado de validação inválido.')
  return { isValid: result.isValid, errors: result.errors, warnings: result.warnings }
}

export function newStudioHtmlErrors(original: readonly string[], revision: readonly string[]) {
  const remaining = new Map<string, number>()
  for (const message of original) remaining.set(message, (remaining.get(message) ?? 0) + 1)
  return revision.filter(message => {
    const count = remaining.get(message) ?? 0
    if (count === 0) return true
    remaining.set(message, count - 1)
    return false
  })
}

// A legacy copy can be downloaded only when the editor can reproduce it
// from the original using the structural movement commands.
export function canDownloadLegacyHtml(draft: HtmlDraft, originalErrors: string[], revisionErrors: string[]) {
  if (!originalErrors.length || newStudioHtmlErrors(originalErrors, revisionErrors).length) return false
  let replay: HtmlDraft = {
    ...draft, source: draft.original, revision: 0, history: [], past: [], future: []
  }
  try {
    for (const entry of draft.history) {
      const command: HtmlCommand = JSON.parse(entry.payload)
      if (!['move-field', 'move-section', 'undo', 'redo'].includes(command.type) ||
          command.commandId !== entry.id || command.type !== entry.type || entry.revision !== replay.revision + 1) return false
      replay = applyHtmlCommand(replay, command)
    }
    return replay.revision === draft.revision && replay.source === draft.source
  } catch {
    return false
  }
}
