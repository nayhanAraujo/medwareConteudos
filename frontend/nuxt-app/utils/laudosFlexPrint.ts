import { filterFlexPrintVariableNames } from './laudosFlexNativeVariables.ts'
import { flexPreviewSourceMap, flexPreviewText } from './laudosFlexPreview.ts'

export const isFlexRtf = (value: string) => /^\s*\{\\rtf\d/i.test(value)
export type PrintAction = 'replace' | 'insert' | 'b' | 'i' | 'ul' | 'ql' | 'qc' | 'qr' | 'qj'

export type FlexPrintVariableGroup = { id: number, label: string, names: readonly string[] }

export function searchFlexPrintVariableGroups(groups: readonly FlexPrintVariableGroup[], query: string) {
  return groups.map(group => ({ ...group, names: filterFlexPrintVariableNames(group.names, query) }))
    .filter(group => group.names.length)
}

function* printMarkers(text: string) {
  for (const match of text.matchAll(/<<\s*VR_[\p{L}\d_]+\s*>>/giu)) {
    const start = match.index!
    yield { start, end: start + match[0].length }
  }
}

export function flexPrintMarkerAtDeleteEdge(text: string, caret: number, backward: boolean) {
  for (const marker of printMarkers(text)) {
    if (caret === (backward ? marker.end : marker.start)) return marker
  }
}

export function updateFlexPrint(
  raw: string, preview: string, start: number, end: number, action: PrintAction, value = ''
) {
  const rtf = isFlexRtf(raw)
  const mapped = rtf ? flexPreviewSourceMap(raw, true) : undefined
  const text = mapped ? mapped.paragraphs.map(p => p.runs.map(run => run.text).join('')).join('\n') : raw
  const normalized = text.replace(/\r\n|\r/g, '\n')
  if (normalized !== preview || start < 0 || end < start || end > preview.length) {
    throw new Error('A prévia mudou. Selecione o texto novamente.')
  }
  const position = action === 'insert' ? end : start
  if (action === 'replace' || action === 'insert' || action === 'b' || action === 'i' || action === 'ul') {
    for (const marker of printMarkers(preview)) {
      const touches = position === end ? position > marker.start && position < marker.end : position < marker.end && end > marker.start
      if (touches && !(position <= marker.start && end >= marker.end)) {
        throw new Error('Esta é uma variável protegida. Selecione o marcador inteiro para removê-lo.')
      }
    }
  }
  if (action === 'replace' || action === 'insert') {
    const offsets = [...text.matchAll(/\r\n|[\s\S]/g)]
    const from = offsets[position]?.index ?? text.length
    const to = offsets[end]?.index ?? text.length
    if (!mapped) {
      const newline = raw.match(/\r\n|\r|\n/)?.[0] ?? '\r\n'
      return raw.slice(0, from) + value.replace(/\r\n|\r|\n/g, newline) + raw.slice(to)
    }
    if (mapped.rootEnd < 0) throw new Error('A estrutura deste RTF não permite editar pela prévia.')
    const spans = mapped.map.flatMap((paragraph, index) => index < mapped.map.length - 1
      ? [...paragraph.characters, paragraph.break!] : paragraph.characters)
    const right = spans[from]
    const left = spans.at(-1)
    const firstBreak = mapped.map[0]?.break
    const anchor = right?.start ?? left?.end ?? firstBreak?.start ?? mapped.rootEnd
    const fallback = right?.unicodeFallback ?? left?.unicodeFallback ?? firstBreak?.unicodeFallback ?? mapped.rootUnicodeFallback
    const replacement = fallback > 16 && /[^\x00-\x7f]/.test(value)
      ? '{\\uc1 ' + escapeRtf(value, 1) + '}'
      : escapeRtf(value, fallback)
    const changes: { start: number, end: number }[] = []
    for (const span of spans.slice(from, to)) {
      const previous = changes.at(-1)
      if (previous?.end === span.start) previous.end = span.end
      else changes.push({ ...span })
    }
    if (!changes.length) changes.push({ start: anchor, end: anchor })
    let cursor = 0
    const parts = changes.map((span, index) => {
      const inserted = index === 0 ? replacement : ''
      // A removed delimiter can join a control word to the following text.
      const next = inserted[0] ?? raw[span.end] ?? ''
      const separator = mapped.undelimitedControlEnds.has(span.start) && /^[a-z\d -]/i.test(next) ? ' ' : ''
      const part = raw.slice(cursor, span.start) + separator + inserted
      cursor = span.end
      return part
    })
    const result = parts.join('') + raw.slice(cursor)
    const expected = preview.slice(0, position) + value.replace(/\r\n|\r/g, '\n') + preview.slice(end)
    if (flexPreviewText(result, true).replace(/\r\n|\r/g, '\n') !== expected) {
      throw new Error('Este trecho contém uma estrutura RTF que precisa ser editada pela origem.')
    }
    return result
  }
  if (!mapped) throw new Error('Este modelo usa texto simples. Use a origem RTF para adicionar formatação.')
  return formatSelection(raw, text, start, end, action, mapped)
}

export function flexPrintInputRange(previous: string, next: string, selectionStart: number, caret: number) {
  // Use the edit's caret to distinguish identical text on either side of the change.
  let start = Math.min(selectionStart, caret)
  let end = previous.length - (next.length - caret)
  if (start <= end && previous.slice(0, start) === next.slice(0, start) && previous.slice(end) === next.slice(caret)) {
    return { start, end, value: next.slice(start, caret) }
  }
  start = 0
  while (start < previous.length && start < next.length && previous[start] === next[start]) start++
  let suffix = 0
  while (suffix < previous.length - start && suffix < next.length - start
    && previous[previous.length - suffix - 1] === next[next.length - suffix - 1]) suffix++
  end = previous.length - suffix
  return { start, end, value: next.slice(start, next.length - suffix) }
}

function formatSelection(raw: string, text: string, start: number, end: number, action: Exclude<PrintAction, 'replace' | 'insert'>,
  { map, rootEnd }: ReturnType<typeof flexPreviewSourceMap>) {
  if (rootEnd < 0 || !map.length) throw new Error('A estrutura deste RTF não permite formatar pela prévia.')

  // Textarea indices use LF. Convert offsets back when RTF Unicode escapes encode CRLF.
  if (text.includes('\r\n')) {
    const offsets = [...text.matchAll(/\r\n|[\s\S]/g)]
    start = offsets[start]?.index ?? text.length
    end = offsets[end]?.index ?? text.length
  }

  const paragraphAction = action === 'ql' || action === 'qc' || action === 'qr' || action === 'qj'
  const insertions: { offset: number, value: string }[] = []
  const spans: { start: number, end: number }[] = []
  let position = 0
  for (const paragraph of map) {
    const last = position + paragraph.characters.length
    if (paragraphAction && (start === end ? start >= position && start <= last : start <= last && end > position)) {
      insertions.push({ offset: paragraph.break?.start ?? rootEnd, value: `\\${action} ` })
      if (paragraph.break && paragraph !== map.at(-1)) {
        insertions.push({ offset: paragraph.break.end, value: `\\${paragraph.restoreAlignment} ` })
      }
    } else if (!paragraphAction) {
      for (let index = Math.max(start, position); index < Math.min(end, last); index++) {
        const span = paragraph.characters[index - position]!
        const previous = spans.at(-1)
        // Keep group boundaries and formatting controls intact.
        if (previous?.end === span.start) previous.end = span.end
        else spans.push({ ...span })
      }
    }
    position = last + 1
  }

  for (const span of spans) {
    insertions.push({ offset: span.start, value: `{\\${action} ` }, { offset: span.end, value: '}' })
  }
  if (!insertions.length) throw new Error('Selecione o texto que deseja formatar na prévia.')

  let cursor = 0
  const parts: string[] = []
  for (const { offset, value } of insertions.sort((a, b) => a.offset - b.offset)) {
    parts.push(raw.slice(cursor, offset), value)
    cursor = offset
  }
  return parts.join('') + raw.slice(cursor)
}

function escapeRtf(value: string, unicodeFallback: number) {
  return value.replace(/\r\n|\r|\n|\t|[{}\\]|[^\x20-\x7e]/g, character => {
    if (/^[\r\n]/.test(character)) return '\\line '
    if (character === '\t') return '\\tab '
    if (/[{}\\]/.test(character)) return '\\' + character
    const code = character.charCodeAt(0)
    return `\\u${code > 32767 ? code - 65536 : code}${unicodeFallback ? '?'.repeat(unicodeFallback) : ' '}`
  })
}
