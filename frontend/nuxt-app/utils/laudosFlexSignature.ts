import { flexPreviewParagraphs } from './laudosFlexPreview.ts'

const lines = ['<<VR_ASSINATURA>>', '____________________________', '<<VR_MEDICO>>', 'CRM: <<VR_CRMMEDICO>>']
export const flexSignatureVariables = ['VR_ASSINATURA', 'VR_MEDICO', 'VR_CRMMEDICO', 'VR_UFCONSELHOMEDICO'] as const

function signaturePart(value: string) {
  const line = value.trim().toUpperCase()
  if (/^_{20,}$/.test(line)) return 1
  if (/^CRM\s*-\s*<<VR_UFCONSELHOMEDICO>>\s*:\s*<<VR_CRMMEDICO>>$/.test(line)) return 3
  return lines.indexOf(line)
}

export function findFlexSignatureBlock(paragraphs: readonly string[]) {
  const parts = paragraphs.map(signaturePart)
  return parts.findIndex((part, index) => part === 0 && parts[index + 1] === 1
    && parts[index + 2] === 2 && parts[index + 3] === 3)
}

export function flexSignatureSelection(text: string) {
  const lines = text.split('\n')
  const line = findFlexSignatureBlock(lines)
  if (line < 0) return
  const start = lines.slice(0, line).reduce((offset, content) => offset + content.length + 1, 0)
  return { line, start, end: start + lines.slice(line, line + 4).join('\n').length }
}

export function isFlexSignatureInstruction(instruction: string) {
  return /^adicione (?:a )?estrutura da assinatura[.!]?$/iu.test(instruction.trim())
}

// Record the end of each top-level paragraph without interpreting nested RTF destinations.
function rootLayout(rtf: string) {
  let depth = 0
  let end = -1
  const paragraphs: number[] = []
  for (const match of rtf.matchAll(/\\(?:[a-z]+-?\d* ?|'[0-9a-f]{2}|[^\r\n])|[{}]/gi)) {
    const token = match[0]
    if (/^\\bin\d/i.test(token)) throw new Error('O RTF contém dados binários. Confira o texto de impressão manualmente.')
    if (token === '{') {
      if (end >= 0) throw new Error('O RTF contém mais de um grupo principal.')
      depth++
    } else if (token === '}') {
      if (--depth < 0) throw new Error('O RTF tem grupos desbalanceados.')
      if (depth === 0) end = match.index!
    } else if (depth === 1 && /^\\par ?$/i.test(token)) {
      paragraphs.push(match.index! + token.length)
    }
  }
  if (depth || end < 0 || rtf.slice(end + 1).trim()) throw new Error('O RTF tem um fechamento incompatível.')
  return { end, paragraphs }
}

export function prepareFlexSignature(rtf: string | null | undefined) {
  if (!rtf || !/^\s*\{\\rtf\d/i.test(rtf)) throw new Error('O modelo precisa de um TMODELO em RTF para inserir a assinatura.')
  const layout = rootLayout(rtf)
  const paragraphs = flexPreviewParagraphs(rtf)
    .map(paragraph => paragraph.runs.map(run => run.text).join('').trim())
  const visible = paragraphs.join('\n')
  const counts = [
    visible.toUpperCase().split(lines[0]!).length - 1,
    paragraphs.filter(line => line.toUpperCase() === lines[2]).length,
    paragraphs.filter(line => signaturePart(line) === 3).length
  ]
  const found = paragraphs.map((line, index) => ({ index, part: signaturePart(line) }))
    .filter(line => line.part >= 0)
  const anchor = found.find(line => line.part === 0)
  const complete = findFlexSignatureBlock(paragraphs)
  if (complete >= 0 && counts.every(count => count === 1)) {
    const existing = paragraphs.slice(complete, complete + 4).join('\n')
    return { kind: 'complete' as const, before: existing, after: existing, result: rtf }
  }
  const newline = rtf.match(/\r\n|\n|\r/)?.[0] ?? '\r\n'
  const fragment = (part: string) => '{\\pard ' + part + '\\par}' + newline
  if (counts.every(count => count === 0) && !rtf.toUpperCase().includes(lines[0]!)) {
    const result = rtf.slice(0, layout.end) + '\\par' + newline + lines.map(fragment).join('') + rtf.slice(layout.end)
    return { kind: 'insert' as const, before: 'Sem bloco de assinatura.', after: lines.join('\n'), result }
  }
  const signatureTail = anchor ? found.filter(line => line.index >= anchor.index || line.part !== 1) : found
  const actualParts = signatureTail.map(line => line.part)
  const hasUniqueAnchor = !!anchor || actualParts.includes(1) && actualParts.includes(2) && actualParts.includes(3)
  if (!hasUniqueAnchor || counts.some(count => count > 1)
    || counts.some((count, index) => count !== Number(actualParts.includes(index === 0 ? 0 : index + 1)))
    || !signatureTail.every((line, index) => !index || line.part > signatureTail[index - 1]!.part && line.index === signatureTail[index - 1]!.index + 1)
    || paragraphs.slice(signatureTail.at(-1)!.index + 1).some(Boolean)
    || layout.paragraphs.length !== paragraphs.length && layout.paragraphs.length !== paragraphs.length - 1) {
    throw new Error('O bloco de assinatura está disperso ou tem mais de um destino possível. Confira o RTF manualmente.')
  }
  const first = signatureTail[0]!
  const last = signatureTail.at(-1)!
  // Use exact RTF paragraph boundaries only when the partial block is an unambiguous tail.
  const start = first.index === 0 ? undefined : layout.paragraphs[first.index - 1]
  const insertions = new Map<number, string>()
  for (const [index, line] of lines.entries()) {
    if (actualParts.includes(index)) continue
    const preceding = signatureTail.findLast(existing => existing.part < index)
    const offset = preceding ? layout.paragraphs[preceding.index]
      ?? (preceding === last ? layout.end : undefined) : start
    if (offset === undefined) throw new Error('Não foi possível localizar o parágrafo da assinatura com segurança.')
    const closeLast = preceding === last && !layout.paragraphs[preceding.index] && !insertions.has(offset)
    insertions.set(offset, (insertions.get(offset) ?? (closeLast ? '\\par' + newline : '')) + fragment(line))
  }
  let result = rtf
  for (const [offset, value] of [...insertions].sort((a, b) => b[0] - a[0])) {
    result = result.slice(0, offset) + value + result.slice(offset)
  }
  const merged = flexPreviewParagraphs(result).map(paragraph => paragraph.runs.map(run => run.text).join('').trim())
  const mergedBlock = findFlexSignatureBlock(merged)
  if (mergedBlock < 0) {
    throw new Error('O bloco parcial usa formatação que requer revisão manual.')
  }
  return { kind: 'complete-partial' as const, before: signatureTail.map(part => paragraphs[part.index]).join('\n'),
    after: merged.slice(mergedBlock, mergedBlock + 4).join('\n'), result }
}
