import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeFlex, encodeFlex, readFlex } from '../utils/laudosFlex.ts'
import { FlexCommandChoice, prepareFlexCommands } from '../utils/laudosFlexCommands.ts'
import { filterFlexCommandGuide, flexCommandGuide } from '../utils/laudosFlexCommandGuide.ts'
import { flexOptionalDecimalsInstruction } from '../utils/laudosFlexDecimalFormats.ts'
import { isFlexSignatureInstruction } from '../utils/laudosFlexSignature.ts'
import { readFlexVisual, writeFlexVisual } from '../utils/laudosFlexVisual.ts'

const lines = [
  'TP:TX', 'TIT:Observações', 'VAR:VR_OBS1', 'MV:00300003000270000360', 'F-TP:#',
  'TP:TG', 'TIT:Observações', 'VAR:VR_OBS2', 'MV:00600006000270000900', 'F-TP:#',
  'TP:BTN', 'TIT:Imprimir', 'VAR:VR_EVT', 'MV:00300003000270000360', 'TFUNCAO:#', '%%?INI?%%', 'VALOR = 1', ' %%?FIM?%%', 'F-TP:#',
  'TP:BTN', 'TIT:Outro', 'VAR:VR_OUTRO', 'MV:00300003000270000360', 'F-TP:#',
  'TP:GU', 'TXT:Guia', 'F-TP:#', ''
]
const text = lines.join('\r\n')
const bytes = encodeFlex(text)
const [guide] = readFlexVisual(bytes)
const selected = new Set([guide.objects[0].id, guide.objects[1].id])

test('os exemplos consultáveis são aceitos pelos comandos do Laudos Flex', () => {
  const scenario = { ...guide, objects: [{ ...guide.objects[0], variable: 'VR_AO' }, { ...guide.objects[1], title: 'Data' }] }
  const selection = new Set([scenario.objects[0].id])
  for (const group of flexCommandGuide) {
    for (const { instruction } of group.examples) {
      if (group.title === 'Formatar medidas') assert.ok(flexOptionalDecimalsInstruction(instruction), instruction)
      else if (group.title === 'Texto de impressão') assert.ok(isFlexSignatureInstruction(instruction), instruction)
      else assert.equal(prepareFlexCommands(instruction, scenario, selection, [], -1).summaries.length, 1, instruction)
    }
  }
  assert.ok(filterFlexCommandGuide('texto impressao').some(group => group.title === 'Texto de impressão'))
  assert.equal(filterFlexCommandGuide('  ITALICO  ')[0].examples[0].title, 'Ativar ou desativar itálico')
  assert.deepEqual(filterFlexCommandGuide('termo inexistente'), [])
})

test('prepara grupo e várias ações sem alterar os campos de entrada', () => {
  const prepared = prepareFlexCommands(
    'Mova os campos selecionados 150 para a direita; redimensione VR_OBS2 para 3000 por 1050; adicione texto curto Notas com variável VR_NOTAS', guide, selected, [], -1)
  assert.equal(prepared.summaries.length, 3)
  assert.deepEqual(prepared.guide.objects.slice(0, 2).map(field => field.x), [450, 750])
  assert.equal(prepared.guide.objects[1].height, 1050)
  assert.equal(prepared.guide.objects.at(-1).variable, 'VR_NOTAS')
  assert.equal(guide.objects[0].x, 300)
  assert.deepEqual(writeFlexVisual(bytes, [guide]), bytes)
})

test('pede desambiguação e impede renomear variável ou aplicar lote parcialmente', () => {
  assert.throws(() => prepareFlexCommands('Duplique Observações', guide, selected, [], -1), error =>
    error instanceof FlexCommandChoice && error.choices.map(choice => choice.variable).join(', ') === 'VR_OBS1, VR_OBS2')
  assert.throws(() => prepareFlexCommands('Mova VR_OBS1 para X 90 Y 80; altere a variável de VR_OBS2 para VR_ALTERADA', guide, selected, [], -1), /permanece fixa/)
  assert.equal(guide.objects[0].x, 300)
  const result = prepareFlexCommands('Duplique VR_OBS1 e renomeie VR_OBS1 para "Padrão; exemplo"', guide, selected, ['VR_OBS1_COPIA'], -1)
  assert.equal(result.guide.objects.at(-1).variable, 'VR_OBS1_COPIA_2')
  assert.equal(result.guide.objects[0].title, 'Padrão; exemplo')
})

test('usa a escolha do usuário como referência para mover um campo selecionado', () => {
  const target = guide.objects.find(field => field.variable === 'VR_EVT')
  const reference = guide.objects.find(field => field.variable === 'VR_OBS2')
  const request = 'Mova este campo para baixo de Observações'
  assert.throws(() => prepareFlexCommands(request, guide, new Set([target.id]), [], -1), FlexCommandChoice)
  const prepared = prepareFlexCommands(request, guide, new Set([target.id]), [], -1, new Map([['Observações', reference.id]]))
  const moved = prepared.guide.objects.find(field => field.id === target.id)
  assert.equal(moved.x, target.x)
  assert.equal(moved.y, reference.y + reference.height + 150)
  assert.equal(moved.clickScript, target.clickScript)
})

test('edita somente o corpo de Click e cria um evento local antes do fim do BTN', () => {
  const [draft] = readFlexVisual(bytes)
  draft.objects[2].clickScript += "\n' conferência"
  draft.objects[3].clickScript = 'VALOR = 2'
  const output = writeFlexVisual(bytes, [draft])
  assert.equal(decodeFlex(output), text.replace('VALOR = 1', "VALOR = 1\r\n' conferência").replace(
    'VAR:VR_OUTRO\r\nMV:00300003000270000360\r\nF-TP:#',
    'VAR:VR_OUTRO\r\nMV:00300003000270000360\r\nTFUNCAO:#\r\n%%?INI?%%\r\nVALOR = 2\r\n%%?FIM?%%\r\nF-TP:#'))
  assert.deepEqual(readFlex(output).functions.map(fn => fn.body), ["VALOR = 1\n' conferência", 'VALOR = 2'])
  draft.objects[2].clickScript = '%%?FIM?%%'
  assert.throws(() => writeFlexVisual(bytes, [draft]), /marcador reservado/)
  assert.deepEqual(writeFlexVisual(bytes, [guide]), bytes)
})
