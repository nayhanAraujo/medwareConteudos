import { flexPreviewSourceMap } from './laudosFlexPreview.ts'

export const isFlexRtf = (value: string) => /^\s*\{\\rtf\d/i.test(value)
export type PrintAction = 'replace' | 'insert' | 'b' | 'i' | 'ul' | 'ql' | 'qc' | 'qr' | 'qj'

export function updateFlexPrint(
  raw: string, preview: string, start: number, end: number, action: PrintAction, value = ''
) {
  const selection = preview.slice(start, end)
  const rtf = isFlexRtf(raw)
  if (!rtf) {
    if (action !== 'replace' && action !== 'insert') throw new Error('Este modelo usa texto simples. Use a origem RTF para adicionar formatação.')
    const position = action === 'insert' ? end : start
    const offset = (target: number) => [...raw.matchAll(/\r\n|[\s\S]/g)][target]?.index ?? raw.length
    const newline = raw.match(/\r\n|\r|\n/)?.[0] ?? '\r\n'
    return raw.slice(0, offset(position)) + value.replace(/\r\n|\r|\n/g, newline) + raw.slice(offset(end))
  }
  if (action !== 'replace' && action !== 'insert') return formatSelection(raw, preview, start, end, action)
  const visibleRuns = literalRuns(raw)
  const caret = !selection && action === 'insert'
  const anchor = caret ? preview.slice(Math.max(0, start - 24), start) : selection
  if (!anchor) throw new Error('Selecione um trecho simples para aplicar a alteração ou edite a origem RTF.')
  const first = preview.indexOf(anchor)
  if (preview.indexOf(anchor, first + 1) !== -1) throw new Error('O trecho aparece mais de uma vez. Edite pela origem RTF.')
  const matches = visibleRuns.flatMap(run => {
    const positions: number[] = []
    for (let i = run.value.indexOf(anchor); i >= 0; i = run.value.indexOf(anchor, i + 1)) positions.push(run.offset + i)
    return positions
  })
  if (matches.length !== 1) throw new Error('O trecho tem formatação, caracteres especiais ou múltiplas ocorrências. Edite pela origem RTF.')
  const offset = matches[0]!
  const finish = offset + anchor.length
  if (action === 'insert') return raw.slice(0, finish) + escapeRtf(value) + raw.slice(finish)
  return raw.slice(0, offset) + escapeRtf(value) + raw.slice(finish)
}

function formatSelection(raw: string, preview: string, start: number, end: number, action: Exclude<PrintAction, 'replace' | 'insert'>) {
  const { paragraphs, map, rootEnd } = flexPreviewSourceMap(raw)
  const text = paragraphs.map(paragraph => paragraph.runs.map(run => run.text).join('')).join('\n')
  if (rootEnd < 0 || !map.length) throw new Error('A estrutura deste RTF não permite formatar pela prévia.')
  if (text.replace(/\r\n|\r/g, '\n') !== preview || start < 0 || end < start || end > preview.length) {
    throw new Error('A prévia mudou. Selecione o texto novamente.')
  }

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

function escapeRtf(value: string) {
  return value.replaceAll('\\', '\\\\').replace(/[{}]/g, ch => '\\' + ch).replace(/\r\n|\r|\n/g, '\\line ')
}

function literalRuns(raw: string) {
  const ignored = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'fldinst', 'generator', 'listtable', 'listoverridetable'])
  const stack: boolean[] = []
  const runs: { value: string, offset: number }[] = []
  let hidden = false
  let fallback = 0
  for (const match of raw.matchAll(/\\'([\da-f]{2})|\\([a-z]+)(-?\d+)? ?|\\([^\r\n])|([{}])|([^{}\\\r\n]+)/gi)) {
    const [, hex, word, parameter, symbol, group, text] = match
    if (group === '{') stack.push(hidden)
    else if (group === '}') hidden = stack.pop() ?? false
    else if (symbol === '*' || (word && ignored.has(word))) hidden = true
    else if (word === 'bin') return []
    else if (word === 'u' || hex || symbol) fallback = word === 'u' && parameter !== undefined ? 1 : 0
    else if (!hidden && text) {
      if (!fallback && stack.length) runs.push({ value: text, offset: match.index! })
      fallback = 0
    }
  }
  return runs
}
