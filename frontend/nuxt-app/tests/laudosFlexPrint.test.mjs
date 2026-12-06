import assert from 'node:assert/strict'
import test from 'node:test'
import { updateFlexPrint } from '../utils/laudosFlexPrint.ts'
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
