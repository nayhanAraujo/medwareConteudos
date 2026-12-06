import assert from 'node:assert/strict'
import test from 'node:test'
import { flexPreviewText } from '../utils/laudosFlexPreview.ts'

test('mantém linhas do rótulo e extrai texto RTF sem interpretar marcação', () => {
  assert.equal(flexPreviewText('A\r\n\r\nB'), 'A\r\n\r\nB')
  const rtf = String.raw`{\rtf1{\fonttbl{\f0 Arial;}}{\*\generator omit;} A\'e7\u227?o\par <img src=x onerror=alert(1)>}`
  assert.equal(flexPreviewText(rtf), ' Ação\n<img src=x onerror=alert(1)>')
  assert.equal(flexPreviewText(String.raw`{\rtf1\bin3 abc}`), 'Conteúdo RTF incorporado')
})
