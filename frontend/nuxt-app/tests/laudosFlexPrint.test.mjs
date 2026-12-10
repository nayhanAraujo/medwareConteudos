import assert from 'node:assert/strict'
import test from 'node:test'
import { flexPrintInputRange, flexPrintMarkerAtDeleteEdge, searchFlexPrintVariableGroups, updateFlexPrint } from '../utils/laudosFlexPrint.ts'
import { flexNativePrintVariables, isNativeFlexPrintVariable, searchNativeFlexPrintVariables } from '../utils/laudosFlexNativeVariables.ts'
import { flexSignatureSelection } from '../utils/laudosFlexSignature.ts'
import { isDesktopFlexVariable } from '../utils/laudosFlexSplitDependencies.ts'
import { flexPreviewParagraphs, flexPreviewText } from '../utils/laudosFlexPreview.ts'

test('formata a ocorrência selecionada, inclusive com acentos, Unicode e grupos RTF', () => {
  const source = String.raw`{\rtf1{\fonttbl{\f0 Arial;}}A\'e7\u227?o \b0 A{\i \'e7}\u227?o \{ok\}}`
  const preview = flexPreviewText(source)
  assert.equal(preview, 'Ação Ação {ok}')
  const edited = updateFlexPrint(source, preview, 5, preview.length, 'b')
  const [paragraph] = flexPreviewParagraphs(edited)
  assert.equal(flexPreviewText(edited), preview)
  assert.deepEqual(paragraph.runs.map(({ text, bold, italic }) => [text, bold, italic]), [
    ['Ação ', false, false], ['A', true, false], ['ç', true, true], ['ão {ok}', true, false]
  ])
  assert.ok(edited.startsWith(String.raw`{\rtf1{\fonttbl{\f0 Arial;}}A\'e7\u227?o \b0 `))
})

test('centraliza o parágrafo tocado e alinha uma seleção entre parágrafos', () => {
  const raw = String.raw`{\rtf1 \qr A{\b BC}\line D\par Ef\par \pard G{\i hi}}`
  const preview = flexPreviewText(raw)
  const first = updateFlexPrint(raw, preview, 1, 2, 'qc')
  assert.deepEqual(flexPreviewParagraphs(first).map(p => p.align), ['center', 'right', 'left'])
  const lastTwo = updateFlexPrint(raw, preview, preview.indexOf('f'), preview.length, 'qj')
  assert.deepEqual(flexPreviewParagraphs(lastTwo).map(p => p.align), ['right', 'justify', 'justify'])
  assert.equal(flexPreviewText(lastTwo), preview)
})

test('sublinha escapes preservando o fallback Unicode e protege seleção vazia ou desatualizada', () => {
  const raw = String.raw`{\rtf1 \uc2 \u231\'e7? texto}`
  const preview = flexPreviewText(raw)
  assert.equal(preview, 'ç texto')
  const edit = updateFlexPrint(raw, preview, 0, 1, 'ul')
  assert.ok(edit.includes(String.raw`{\ul \u231\'e7?}`))
  assert.equal(flexPreviewParagraphs(edit)[0].runs[0].underline, true)
  assert.throws(() => updateFlexPrint(raw, preview, 0, 0, 'b'), /Selecione o texto/)
  assert.throws(() => updateFlexPrint(raw, 'outra versão', 0, 2, 'b'), /prévia mudou/)
})

test('edita a ocorrência indicada pelo cursor em RTF e mantém variáveis e grupos vizinhos', () => {
  const raw = String.raw`{\rtf1{\fonttbl{\f0 Arial;}}x{\b x}x <<VR_MEDICO>> {\i final}}`
  const previous = flexPreviewText(raw, true)
  const change = flexPrintInputRange(previous, previous.replace('xxx', 'xx'), 2, 1)
  assert.deepEqual(change, { start: 1, end: 2, value: '' })
  const edited = updateFlexPrint(raw, previous, change.start, change.end, 'replace', change.value)
  assert.equal(edited, raw.replace('{\\b x}', '{\\b }'))
  assert.throws(() => updateFlexPrint(raw, previous, 6, 6, 'replace', 'y'), /variável protegida/)
  assert.equal(flexPreviewText(updateFlexPrint(raw, previous, 0, previous.length, 'replace', ''), true), '')
})

test('cola texto com acentos, quebras e caracteres literais, inclusive no fim do RTF', () => {
  const raw = String.raw`{\rtf1 \qc {\b A\'e7\u227?o}\par {\i final}}`
  const previous = flexPreviewText(raw, true)
  const value = 'Órgão {ok} \\ 💡\n'
  const edited = updateFlexPrint(raw, previous, previous.length, previous.length, 'replace', value)
  assert.equal(flexPreviewText(edited, true), previous + value)
  assert.ok(edited.includes(String.raw`{\b A\'e7\u227?o}\par {\i final`))
  assert.equal(flexPreviewParagraphs(edited, true)[1].runs[0].italic, true)
})

test('edita entre parágrafos e preserva CRLF no texto simples', () => {
  const raw = String.raw`{\rtf1 Um\par {\i Dois} <<VR_PESO>>}`
  assert.equal(flexPreviewText(updateFlexPrint(raw, 'Um\nDois <<VR_PESO>>', 1, 4, 'replace', ' e ')), 'U e ois <<VR_PESO>>')
  assert.equal(updateFlexPrint('A\r\nB <<VR_PESO>>', 'A\nB <<VR_PESO>>', 2, 3, 'replace', 'C\nD'), 'A\r\nC\r\nD <<VR_PESO>>')
})

test('insere variáveis nativas e do modelo no ponto indicado e preserva a assinatura', () => {
  const raw = String.raw`{\rtf1 Introdução\par <<VR_ASSINATURA>>\par ____________________________\par <<VR_MEDICO>>\par CRM: <<VR_CRMMEDICO>>}`
  const preview = flexPreviewText(raw, true)
  const selection = flexSignatureSelection(preview)
  assert.equal(selection.line, 1)
  assert.equal(preview.slice(selection.start, selection.end), preview.split('\n').slice(1).join('\n'))
  assert.equal(new Set(flexNativePrintVariables).size, flexNativePrintVariables.length)
  for (const name of ['VR_NOMEPACIENTE', 'VR_CRMMEDICO', 'VR_ASSINATURA', 'VR_CPFMEDICOSOLICITANTE']) {
    assert.equal(isNativeFlexPrintVariable(name.toLowerCase()), true)
    assert.equal(isDesktopFlexVariable(name), true)
  }
  assert.equal(isNativeFlexPrintVariable('VR_ANTECEDENTES'), false)
  const native = '<<VR_CPFMEDICOSOLICITANTE>>'
  const local = '<<VR_ANTECEDENTES>>'
  const first = updateFlexPrint(raw, preview, 0, 0, 'insert', native)
  const second = updateFlexPrint(first, flexPreviewText(first, true), native.length, native.length, 'insert', local)
  assert.equal(flexPreviewText(second, true), native + local + preview)
  assert.ok(second.endsWith(raw.slice(raw.indexOf('Introdução'))))
})

test('digitação progressiva entre marcadores preserva grupos vizinhos e cresce só com o texto', () => {
  const before = String.raw`{\rtf1\uc2{\fonttbl{\f0 Arial;}}<<VR_TEXTOLAUDO>>\par \qc {\b `
  const after = String.raw`}\par {\*\generator Original;}<<VR_ASSINATURA>>\par <<VR_MEDICO>>\par <<VR_CRMMEDICO>>}`
  const original = before + '-' + after
  let raw = original
  let caret = flexPreviewText(raw, true).indexOf('-')
  const first = caret
  const change = (from, to, value) => {
    const previous = flexPreviewText(raw, true)
    const next = previous.slice(0, from) + value + previous.slice(to)
    const edit = flexPrintInputRange(previous, next, to, from + value.length)
    raw = updateFlexPrint(raw, previous, edit.start, edit.end, 'replace', edit.value)
    assert.equal(flexPreviewText(raw, true), next)
    caret = from + value.length
  }
  for (const character of 'Teste de digitaçaõ') change(caret, caret, character)
  change(caret - 2, caret, '')
  for (const character of 'ão\nRevisão') change(caret, caret, character)
  const insert = String.raw`Teste de digita\u231??\u227??o\line Revis\u227??o`
  assert.equal(raw, before + insert + '-' + after)
  const formatted = flexPreviewParagraphs(raw, true)[1]
  assert.equal(formatted.align, 'center')
  assert.equal(formatted.runs[0].bold, true)
  change(first, caret, '')
  assert.equal(raw, original)
})

test('delimita controles sem criar grupos e respeita alterações de uc por escopo', () => {
  const original = String.raw`{\rtf1\uc0 \b-A {\i\uc2 B\u231??}C}`
  const preview = flexPreviewText(original, true)
  const next = updateFlexPrint(original, preview, 0, 0, 'replace', 'Teste ')
  assert.equal(next, original.replace(String.raw`\b-`, String.raw`\b Teste -`))
  const removed = updateFlexPrint(original, preview, 0, 1, 'replace')
  assert.equal(removed, original.replace(String.raw`\b-`, String.raw`\b `))
  const accent = updateFlexPrint(original, preview, 0, 0, 'replace', 'á')
  assert.ok(accent.includes(String.raw`\b\u225 -A`))
  assert.equal(flexPreviewText(accent, true), 'á' + preview)
  assert.equal(flexPreviewParagraphs(accent, true)[0].runs[0].bold, true)
})

test('remove variáveis completas em seleção mista e protege uma seleção parcial', () => {
  const raw = String.raw`{\rtf1{\fonttbl{\f0 Arial;}}{\b Nome: <<VR_MEDICO>> e << VR_CRMMEDICO >>} \i Rodapé}`
  const preview = flexPreviewText(raw, true)
  const start = preview.indexOf('Nome')
  const end = preview.indexOf(' Rodapé')
  assert.throws(() => updateFlexPrint(raw, preview, start, end - 1, 'replace'), /marcador inteiro/)
  assert.throws(() => updateFlexPrint(raw, preview, end - 3, end, 'b'), /marcador inteiro/)
  const edited = updateFlexPrint(raw, preview, start, end, 'replace')
  assert.equal(edited, raw.replace('Nome: <<VR_MEDICO>> e << VR_CRMMEDICO >>', ''))
  assert.equal(flexPreviewParagraphs(edited, true)[0].runs.at(-1).italic, true)
})

test('identifica a variável certa para Backspace e Delete, inclusive com marcadores adjacentes', () => {
  const first = '<<VR_MEDICO>>'
  const second = '<< VR_CRMMEDICO >>'
  const text = first + second
  assert.deepEqual(flexPrintMarkerAtDeleteEdge(text, first.length, true), { start: 0, end: first.length })
  assert.deepEqual(flexPrintMarkerAtDeleteEdge(text, first.length, false), { start: first.length, end: text.length })
  assert.equal(flexPrintMarkerAtDeleteEdge(text, 3, false), undefined)
  assert.equal(updateFlexPrint(text, text, first.length, text.length, 'replace'), first)
})

test('busca variáveis nativas por trecho, com ou sem prefixo e independentemente da caixa', () => {
  const matches = searchNativeFlexPrintVariables('  paciente  ')
  assert.ok(matches.includes('VR_NOMEPACIENTE'))
  assert.ok(matches.includes('VR_CODIGOPACIENTE'))
  assert.deepEqual(searchNativeFlexPrintVariables('vR_pAcIeNtE'), matches)
  assert.deepEqual(searchNativeFlexPrintVariables('sem-correspondência'), [])
  assert.deepEqual(searchNativeFlexPrintVariables(''), flexNativePrintVariables)
})

test('filtra variáveis do modelo sem perder a guia de cada resultado', () => {
  const groups = [
    { id: 1, label: 'Paciente', names: ['VR_PESO', 'VR_ALTURA'] },
    { id: 2, label: 'Acompanhamento', names: ['vr_peso_Anterior'] },
    { id: 3, label: 'Medidas', names: ['VR_AORTA'] },
  ]
  assert.deepEqual(searchFlexPrintVariableGroups(groups, ' vr_PeSo '), [
    { id: 1, label: 'Paciente', names: ['VR_PESO'] },
    groups[1],
  ])
  assert.deepEqual(searchFlexPrintVariableGroups(groups, 'ausente'), [])
  assert.deepEqual(searchFlexPrintVariableGroups(groups, ''), groups)
})
