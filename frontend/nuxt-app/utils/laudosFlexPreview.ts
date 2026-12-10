const destination = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'fldinst', 'generator', 'listtable', 'listoverridetable'])
const ansi = new TextDecoder('windows-1252')

type TextStyle = { bold: boolean, italic: boolean, underline: boolean }
type Paragraph = { align: 'left' | 'center' | 'right' | 'justify', runs: (TextStyle & { text: string })[] }
type RtfSpan = { start: number, end: number, unicodeFallback: number }
type MappedParagraph = { characters: RtfSpan[], break?: RtfSpan, restoreAlignment?: string }
const regular: TextStyle = { bold: false, italic: false, underline: false }
const alignment = { ql: 'left', qc: 'center', qr: 'right', qj: 'justify' } as const

export function flexPreviewText(text: string, keepTrailingLine = false) {
  return flexPreviewParagraphs(text, keepTrailingLine).map(p => p.runs.map(run => run.text).join('')).join('\n')
}

export function flexPreviewParagraphs(text: string, keepTrailingLine = false): Paragraph[] {
  return parseFlexPreview(text, false, keepTrailingLine).paragraphs
}

export function flexPreviewSourceMap(text: string, keepTrailingLine = false) {
  return parseFlexPreview(text, true, keepTrailingLine)
}

function parseFlexPreview(text: string, track: boolean, keepTrailingLine: boolean) {
  const source = text.trimStart()
  const base = text.length - source.length
  const map: MappedParagraph[] = []
  const undelimitedControlEnds = new Set<number>()
  let rootUnicodeFallback = 1
  if (!/^\{\\rtf\d/i.test(source)) {
    return { paragraphs: [{ align: 'left', runs: [{ ...regular, text }] }] as Paragraph[], map, rootEnd: -1, rootUnicodeFallback, undelimitedControlEnds }
  }

  let state = { hidden: false, unicodeFallback: 1, ...regular, align: 'left' as Paragraph['align'] }
  const stack: (typeof state)[] = []
  let skip = 0
  const paragraphs: Paragraph[] = []
  let paragraph: Paragraph = { align: 'left', runs: [] }
  let mapped: MappedParagraph = { characters: [] }
  let rootEnd = -1
  let balanced = true
  let fallback: RtfSpan | undefined
  function write(text: string, span: RtfSpan) {
    const { bold, italic, underline, align } = state
    paragraph.align = align
    const last = paragraph.runs.at(-1)
    if (last && last.bold === bold && last.italic === italic && last.underline === underline) last.text += text
    else paragraph.runs.push({ text, bold, italic, underline })
    if (track) mapped.characters.push(span)
  }
  function append(value: string, span: RtfSpan) {
    if (state.hidden) return
    if (skip > 0) {
      if (fallback) fallback.end = span.end
      skip--
    } else write(value, span)
  }

  for (const token of source.matchAll(/\\'([\da-f]{2})|\\([a-z]+)(-?\d+)? ?|\\([^\r\n])|([{}])|([^\r\n])/gi)) {
    const [, hex, control, parameter, symbol, group, literal] = token
    const word = control?.toLowerCase()
    const start = base + token.index!
    const span = { start, end: start + token[0].length, unicodeFallback: state.unicodeFallback }
    if (track && word && !token[0].endsWith(' ')) undelimitedControlEnds.add(span.end)
    if (group === '{') {
      if (!stack.length && rootEnd !== -1) balanced = false
      stack.push(state)
      state = { ...state }
    } else if (group === '}') {
      if (!stack.length) balanced = false
      if (stack.length === 1) rootUnicodeFallback = state.unicodeFallback
      state = stack.pop() ?? state
      skip = 0
      if (!stack.length) rootEnd = start
    } else if (symbol === '*' || (word && destination.has(word))) {
      state.hidden = true
    } else if (word === 'bin' && Number(parameter) > 0) {
      // Embedded binary data cannot be interpreted as preview text.
      return { paragraphs: [{ align: 'left', runs: [{ ...regular, text: 'Conteúdo RTF incorporado' }] }] as Paragraph[], map: [], rootEnd: -1, rootUnicodeFallback, undelimitedControlEnds }
    } else if (state.hidden) {
      continue
    } else if (word === 'uc') {
      state.unicodeFallback = Math.max(0, Number(parameter) || 0)
    } else if (word === 'u' && parameter !== undefined) {
      write(String.fromCharCode(Number(parameter)), span)
      fallback = span
      skip = state.unicodeFallback
    } else if (word === 'b' || word === 'i' || word === 'ul' || word === 'ulnone') {
      state[word === 'b' ? 'bold' : word === 'i' ? 'italic' : 'underline'] = word !== 'ulnone' && parameter !== '0'
    } else if (word && Object.hasOwn(alignment, word)) {
      state.align = alignment[word as keyof typeof alignment]
      paragraph.align = state.align
    } else if (word === 'plain') {
      Object.assign(state, regular)
    } else if (word === 'pard') {
      state.align = 'left'
      paragraph.align = 'left'
    } else if (word === 'par') {
      paragraphs.push(paragraph)
      if (track) {
        mapped.break = span
        mapped.restoreAlignment = state.align === 'center' ? 'qc' : state.align === 'right' ? 'qr' : state.align === 'justify' ? 'qj' : 'ql'
        map.push(mapped)
        mapped = { characters: [] }
      }
      paragraph = { align: state.align, runs: [] }
    } else if (word === 'line') {
      append('\n', span)
    } else if (word === 'tab') {
      append('\t', span)
    } else if (hex) {
      append(ansi.decode(Uint8Array.of(Number.parseInt(hex, 16))), span)
    } else if (symbol && ['{', '}', '\\', '~'].includes(symbol)) {
      append(symbol === '~' ? '\u00a0' : symbol, span)
    } else if (literal && stack.length) {
      append(literal, span)
    }
  }
  if (paragraph.runs.length) {
    paragraphs.push(paragraph)
    if (track) map.push(mapped)
  }
  const last = paragraphs.at(-1)?.runs.at(-1)
  if (!keepTrailingLine && last?.text.endsWith('\n')) {
    last.text = last.text.slice(0, -1)
    map.at(-1)?.characters.pop()
  }
  return { paragraphs, map, rootEnd: balanced && !stack.length ? rootEnd : -1, rootUnicodeFallback, undelimitedControlEnds }
}
