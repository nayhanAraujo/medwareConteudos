import test from 'node:test'
import assert from 'node:assert/strict'
import { encodeFlex, decodeFlex, readFlex, writeFlex } from '../utils/laudosFlex.ts'
import { flexCopyVariable, flexVisualVariableNames, readFlexVisual, writeFlexVisual } from '../utils/laudosFlexVisual.ts'

const records = [
  'TP:LB\nMV:00015000300045000150\nTXT:#\n%%?INI?%%\nTP:GU\n%%?FIM?%%\nF-TP:#',
  'TP:GU\nTXT:Antecedentes\nF-TP:#',
  'TP:TG\nVAR:VR_QUADRO\nTIT:Quadro\nMV:00030000600060000150\nF-TP:#',
  'TP:FOO\nMV:00015000150015000150\nVAR:VR_OCUPADO\nF-TP:#',
  'TP:GU\nTXT:Retorno!!Ficha de Retorno\nF-TP:#',
  'TP:FC\nVAR:VR_REGRA\nTFUNCAO:#\n%%?INI?%%\nVALOR = "original"\n%%?FIM?%%\nF-TP:#',
  'TP:IM\nTMODELO:#\n%%?INI?%%\n<<VR_REGRA>>\n%%?FIM?%%\n\x10'
]
const raw = records.join('\n\n').replaceAll('\n', '\r\n')
const fixture = encodeFlex(raw)

test('GU fecha os objetos anteriores e marcadores no texto não criam guias', () => {
  const guides = readFlexVisual(fixture)
  assert.deepEqual(guides.map(g => g.objects.map(o=>o.type)), [['LB'],['TG','FOO']])
  assert.equal(guides[0].objects[0].text, 'TP:GU')
  assert.equal(guides[1].objects[1].editable,false)
  assert.deepEqual(writeFlexVisual(fixture,guides),fixture)
})

test('um arraste só altera MV, mesmo com alteração simultânea de TFUNCAO', () => {
  const guides = readFlexVisual(fixture)
  const model = readFlex(fixture)
  const edited = writeFlex(model,new Map([[model.functions[0].start,'VALOR = "teste longo"']]))
  guides[1].objects[0].x = 180
  assert.equal(decodeFlex(writeFlexVisual(edited,guides)),raw.replace('original','teste longo').replace('00030000600060000150','00180000600060000150'))
  guides[1].objects[0].x = 30
  assert.deepEqual(writeFlexVisual(fixture,guides),fixture)
})

test('objetos novos são inseridos antes do GU, variáveis duplicadas são recusadas', () => {
  const guides = readFlexVisual(fixture)
  const obj = {...guides[1].objects[0], id:-1, variable:'VR_NOVA', title:'Campo de teste'}
  guides[0].objects.push(obj)
  for (const type of ['LB','TX','TG','CHK']) {
    obj.type=type
    const output = writeFlexVisual(fixture,guides)
    const read = readFlexVisual(output)
    assert.equal(read[0].objects[1].variable,'VR_NOVA')
    assert.equal(read[0].objects[1].type,type)
    assert.equal(read[1].objects[0].variable,'VR_QUADRO')
  }
  obj.variable='vr_ocupado'
  assert.throws(()=>writeFlexVisual(fixture,guides),/única/)
})

test('cópias preservam o bloco RTF e propriedades, com nomes globais distintos', () => {
  const rtf = String.raw`{\rtf1 Linha\par Segunda}`
  const original = raw.replace('TIT:Quadro\r\n', [
    'TIT:Quadro', 'NFONTE:Tahoma', 'TFONTE:10', 'NEG:SIM', 'ITAL:SIM', 'OPCAO:legado',
    'TXT:#', '%%?INI?%%', rtf, '%%?FIM?%%', 'PRETXT:#', '%%?INI?%%', 'Antes', '%%?FIM?%%',
    'POSTXT:#', '%%?INI?%%', 'Depois', '%%?FIM?%%', ''
  ].join('\r\n')).replace('VAR:VR_REGRA', 'VAR:VR_QUADRO_COPIA')
  const bytes = encodeFlex(original)
  const guides = readFlexVisual(bytes)
  const source = guides[1].objects[0]
  const names = flexVisualVariableNames(bytes)
  const first = flexCopyVariable(source.variable.toLowerCase(), names)
  const second = flexCopyVariable(source.variable, [...names, first.toLowerCase()])
  assert.deepEqual([first, second, flexCopyVariable('', [])], ['VR_QUADRO_COPIA_2', 'VR_QUADRO_COPIA_3', 'VR_CAMPO_COPIA'])
  guides[0].objects.push({ ...source, id: -1, copiedFrom: source.id, variable: first, x: 255 })
  guides[1].objects.push({ ...source, id: -2, copiedFrom: source.id, variable: second, y: 285 })
  const result = decodeFlex(writeFlexVisual(bytes, guides))
  const chunks = [first, second].map(variable => result.match(new RegExp(`^TP:TG\\r\\nVAR:${variable}\\r\\n[\\s\\S]*?^F-TP:#\\r\\n\\r\\n`, 'm'))?.[0])
  for (const chunk of chunks) {
    assert.ok(chunk?.includes(rtf))
    for (const property of ['NFONTE:Tahoma', 'TFONTE:10', 'NEG:SIM', 'ITAL:SIM', 'OPCAO:legado', 'Antes', 'Depois']) {
      assert.ok(chunk.includes(property))
    }
  }
  assert.equal(chunks.reduce((value, chunk) => value.replace(chunk, ''), result), original)
})

test('edição preserva outros blocos e rejeita VAR importada, cópia com função e delimitadores', () => {
  const guides = readFlexVisual(fixture)
  const label = guides[0].objects[0]
  label.preText = 'Antes\nOutra linha'
  label.postText = 'Depois'
  label.fontFamily = 'Tahoma'
  label.fontSizePoints = 12
  label.bold = label.italic = true
  label.text = String.raw`{\rtf1 Novo}`
  const edited = writeFlexVisual(fixture, guides)
  const reread = readFlexVisual(edited)[0].objects[0]
  assert.equal(reread.text, label.text)
  assert.equal(reread.preText, 'Antes\r\nOutra linha')
  assert.equal(reread.postText, label.postText)
  assert.equal(reread.fontFamily, 'Tahoma')
  assert.equal(reread.fontSizePoints, 12)
  assert.equal(reread.bold && reread.italic, true)
  assert.ok(decodeFlex(edited).endsWith(raw.slice(raw.indexOf('TP:GU\r\nTXT:Antecedentes'))))
  label.variable = 'VR_ALTERADA'
  assert.throws(() => writeFlexVisual(fixture, guides), /campo importado/)
  label.variable = ''
  label.text = 'Linha\n %%?FIM?%% '
  assert.throws(() => writeFlexVisual(fixture, guides), /delimitador/)
  const withFunction = encodeFlex(raw.replace('VAR:VR_REGRA', 'VAR:vr_quadro'))
  const other = readFlexVisual(withFunction)
  const field = other[1].objects[0]
  assert.equal(field.hasFunction, true)
  other[0].objects.push({ ...field, id: -1, copiedFrom: field.id, variable: 'VR_COPIA' })
  assert.throws(() => writeFlexVisual(withFunction, other), /não pode ser copiado/)
})

test('TXT de TX fica em uma linha e TFONTE usa vírgula decimal do leitor', () => {
  const guides = readFlexVisual(fixture)
  const field = { ...guides[1].objects[0], id: -1, variable: 'VR_CURTO', type: 'TX', text: 'Uma linha', fontSizePoints: 9.75 }
  guides[1].objects.push(field)
  const output = writeFlexVisual(fixture, guides)
  assert.ok(decodeFlex(output).includes('TFONTE:9,75\r\n'))
  assert.ok(decodeFlex(output).includes('TXT:Uma linha\r\n'))
  const read = readFlexVisual(output)
  const imported = read[1].objects.at(-1)
  assert.equal(imported.fontSizePoints, 9.75)
  assert.equal(imported.text, 'Uma linha')
  for (const incompatible of ['Linha 1\nLinha 2', String.raw`{\rtf1 texto}`]) {
    imported.text = incompatible
    assert.throws(() => writeFlexVisual(output, read), /uma linha/)
  }
})

test('insere um botão nas coordenadas escolhidas e preserva o evento Click na reimportação', () => {
  const guides = readFlexVisual(fixture)
  const button = {
    id: -1, type: 'BTN', title: 'Abrir ficha', variable: 'VR_ABRIRFICHA', text: 'Abrir ficha',
    x: 735, y: 450, width: 2700, height: 360, editable: true, clickEditable: true
  }
  guides[0].objects.push(button)
  const placed = writeFlexVisual(fixture, guides)
  const placedButton = readFlexVisual(placed)[0].objects.find(item => item.variable === button.variable)
  assert.equal(placedButton?.type, 'BTN')
  assert.equal(placedButton?.clickEditable, true)
  assert.deepEqual([placedButton?.x, placedButton?.y], [735, 450])
  const body = "' Código local"
  guides[0].objects[1] = { ...button, clickScript: body }
  const withEvent = writeFlexVisual(fixture, guides)
  assert.equal(readFlexVisual(withEvent)[0].objects[1].clickScript, body)
  assert.equal(decodeFlex(withEvent).replace(/TP:BTN\r\n[\s\S]+?F-TP:#\r\n\r\n/, ''), raw)
  guides[0].objects.pop()
  assert.deepEqual(writeFlexVisual(fixture, guides), fixture)
})
