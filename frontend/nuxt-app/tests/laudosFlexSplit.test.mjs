import assert from 'node:assert/strict'
import test from 'node:test'
import { unzipSync, zipSync } from 'fflate'
import { decodeFlex, encodeFlex, readFlex, writeFlex } from '../utils/laudosFlex.ts'
import { readFlexRecords } from '../utils/laudosFlexRecords.ts'
import { prepareFlexSplit } from '../utils/laudosFlexSplit.ts'
import { flexSplitFields, flexSplitSuggestions, replaceFlexSplitPlaceholder, stageFlexSplitChanges } from '../utils/laudosFlexSplitRepair.ts'
import { readFlexVisual } from '../utils/laudosFlexVisual.ts'

const eol = '\r\n'
const frame = code => ['TFUNCAO:#', '%%?INI?%%', code, '%%?FIM?%%']
const record = (...lines) => [...lines, 'F-TP:#'].join(eol) + eol
const field = (name, ...lines) => record('TP:TX', 'MV:00100002000090000300', 'VAR:' + name, ...lines)
const guide = name => record('TP:GU', 'TXT:' + name)
const option = title => record('TP:OPC', 'TIT:' + title, 'TOPCAO:Sim')
const fn = (name, code) => record('TP:FC', 'VAR:' + name, ...frame(code))
const print = rtf => ['TP:IM', 'TMODELO:#', '%%?INI?%%', rtf, '%%?FIM?%%', '\x10'].join(eol)
const body = String.raw`{\rtf1 Texto <<VR_LAUDO>>\par <<VR_ASSINATURA>>\par <<VR_MEDICO>>}`

test('gera cinco DLLs de uma aba, com acentos, colisões e ZIP sem perdas', () => {
  const names = ['Avaliação/Pré', 'Avaliação:Pré', 'AVALIAÇÃO-PRÉ', 'Retorno', 'CON']
  const input = encodeFlex(names.map((name, i) => field('VR_CAMPO' + i) + guide(name)).join('') + print(body))
  const plan = prepareFlexSplit(input, 'Retorno.DLL')
  assert.equal(plan.blocked, false)
  assert.deepEqual(plan.entries.map(e => e.name), ['Avaliação-Pré.DLL', 'Avaliação-Pré (2).DLL', 'AVALIAÇÃO-PRÉ (3).DLL', 'Retorno (2).DLL', '_CON.DLL'])
  const unpacked = unzipSync(zipSync(Object.fromEntries(plan.entries.map(e => [e.name, e.bytes]))))
  plan.entries.forEach((entry, index) => {
    assert.deepEqual(unpacked[entry.name], entry.bytes)
    assert.deepEqual(readFlexVisual(entry.bytes).map(g => g.title), [names[index]])
    assert.equal(readFlexRecords(entry.bytes).print, body)
  })
})

test('segue funções transitivas, copia campo externo para baixo e conserva TFUNCAO, VN, NOPC e RTF', () => {
  const nested = 'VALOR = OBJ_CONTROLE.OBJETOS(OBJ_CONTROLE.INDEXVARIAVEL(lista(i))).Texto'
  const copiedCode = 'VALOR = <<VR_MEDICO>>'
  const input = option('Primeira') + option('Segunda')
    + field('VR_LOCAL', 'NOPC:2', ...frame('VALOR = <<VR_FUNCAO>>'))
    + guide('Primeira')
    + field('VR_EXTERNO', 'TIT:Detalhe externo', ...frame(copiedCode))
    + guide('Segunda')
    + fn('VR_FUNCAO', 'VALOR = <<VR_OUTRA_FUNCAO>>')
    + fn('VR_OUTRA_FUNCAO', 'lista = Split("VR_EXTERNO|VR_LOCAL", "|")' + eol + nested)
    + record('TP:VN', 'VAR:VR_FAIXA', 'OBJORI:VR_LOCAL', 'OBJDES:VR_EXTERNO', 'M/M/NOR:0;2;Faixa')
    + print(body)
  const plan = prepareFlexSplit(encodeFlex(input))
  assert.equal(plan.blocked, false, JSON.stringify(plan.entries.map(entry => entry.diagnostics)))
  const target = plan.entries[0]
  assert.deepEqual(target.copied, [{ name: 'Detalhe externo', variable: 'VR_EXTERNO', from: 'Segunda' }])
  const [guideModel] = readFlexVisual(target.bytes)
  assert.deepEqual(guideModel.objects.map(o => o.variable), ['VR_LOCAL', 'VR_EXTERNO'])
  assert.equal(guideModel.objects[0].y, 200)
  assert.ok(guideModel.objects[1].y > guideModel.objects[0].y + guideModel.objects[0].height)
  assert.equal(readFlex(target.bytes).functions.find(f => f.variable === 'VR_EXTERNO').body, copiedCode)
  assert.equal(readFlex(target.bytes).functions.length, 4)
  assert.match(decodeFlex(target.bytes), /NOPC:2/)
  const records = readFlexRecords(target.bytes)
  assert.equal(records.print, body)
  assert.equal(records.normals[0].destination, 'VR_EXTERNO')
  assert.deepEqual(records.options.map(o => o.title), ['Primeira', 'Segunda'])
})

test('bloqueia o lote por índices, nomes em colisão e referência RTF incompleta', () => {
  const first = field('VR_A', ...frame('VALOR = OBJ_CONTROLE.OBJETOS(posicao).Texto')) + guide('A')
  const second = field('VR_B', ...frame('VALOR = <<VR_AMBIGUO>>')) + field('VR_AMBIGUO') + guide('B')
  const third = field('VR_AMBIGUO') + guide('C')
  const plan = prepareFlexSplit(encodeFlex(first + second + third + print(String.raw`{\rtf1 <<VR_SEM_FIM}`)))
  assert.equal(plan.blocked, true)
  assert.equal(plan.entries.some(e => e.bytes), false)
  assert.match(plan.entries[0].diagnostics.join(' '), /por índice/)
  assert.match(plan.entries[1].diagnostics.join(' '), /mais de um registro/)
  assert.match(plan.entries[2].diagnostics.join(' '), /RTF/)
})

test('desconsidera menções em comentários e mantém imagens sem MV como recursos', () => {
  const source = record('TP:IMG', 'VAR:VR_IMG', 'NOPC:7')
    + field('VR_A', ...frame("VALOR = \"texto\" ' OBJ_CONTROLE.OBJETOS(42)")) + guide('A')
    + field('VR_B') + guide('B')
  const result = prepareFlexSplit(encodeFlex(source))
  assert.equal(result.blocked, false)
  for (const entry of result.entries) {
    assert.match(decodeFlex(entry.bytes), /TP:IMG\r\nVAR:VR_IMG\r\nNOPC:7/)
    assert.equal(entry.copied.length, 0)
  }
})

test('isola a cadeia literal de impressão por aba e libera apenas a DLL que passa na validação', () => {
  const good = field('VR_HDA') + guide('HDA')
  const bad = field('VR_EXAME') + guide('Exame')
  const funcs = fn('VR_IMPRIMIRHDA', 'VALOR = <<VR_HDA>> & <<VR_ESPECIALIDADEMEDICO>>')
    + fn('VR_IMPRIMIREXAME', 'VALOR = <<VR_EXAME>> & <<VR_OBSERVACAOAUSENTE>>')
  const rtf = String.raw`{\rtf1\ansi{\fonttbl{\f0 Arial;}}\pard <<VR_IMPRIMIRHDA>><<VR_IMPRIMIREXAME>><<VR_OBSERVACAOAUSENTE>><<VR_ASSINATURA>>\par }`
  const plan = prepareFlexSplit(encodeFlex(good + bad + funcs + print(rtf)))
  assert.equal(plan.blocked, true)
  const [hda, exam] = plan.entries
  assert.equal(hda.omittedPrintTokens, 2)
  assert.equal(readFlexRecords(hda.bytes).print, rtf.replace('<<VR_IMPRIMIREXAME>><<VR_OBSERVACAOAUSENTE>>', ''))
  assert.deepEqual(readFlex(hda.bytes).functions.map(item => item.variable), ['VR_IMPRIMIRHDA'])
  assert.equal(exam.bytes, undefined)
  assert.ok(exam.diagnostics.some(diagnostic => diagnostic.includes('VR_OBSERVACAOAUSENTE')))
})

test('mantém o RTF com texto misturado e valida cópia de vínculo com espaço legado', () => {
  const first = field('VR_HDA') + guide('HDA')
  const second = field('VR_EXAME\t') + guide('Exame')
  const rtf = String.raw`{\rtf1\pard Relatório: <<VR_HDA>><<VR_EXAME>>\par }`
  const plan = prepareFlexSplit(encodeFlex(first + second + print(rtf)))
  assert.equal(plan.blocked, false)
  assert.equal(plan.entries[0].omittedPrintTokens, 0)
  assert.equal(readFlexRecords(plan.entries[0].bytes).print, rtf)
  assert.ok(readFlexVisual(plan.entries[0].bytes)[0].objects.some(object => object.variable === 'VR_EXAME\t'))
})

test('isola erros dos dois pedidos da Anamnese e preserva MAIN e o fluxo padrão de atualização', () => {
  const update = [
    'NumGuia = OBJ_CONTROLE.RETORNAGUIAATUAL',
    'OBJ_FORM.NomeDocumentoMRDInternoScript = ""',
    'Select Case NumGuia',
    'Case 3',
    '  OBJ_FORM.NomeDocumentoMRDInternoScript = "MrdImpressao"',
    'Case 4',
    '  <<VR_ACAO_LAB>>',
    '  OBJ_FORM.NomeDocumentoMRDInternoScript = "MrdLaboratorio"',
    'End Select',
  ].join(eol)
  const printFn = (name, prefix) => fn(name,
    `texto = OBJ_CONTROLE.TEXTOINSERETXT(<<VR_DATAEXAME>>, "", "")` + eol
    + `VALOR = OBJ_CONTROLE.TEXTOCONJUNCAOE(OBJ_CONTROLE.OBJETOS(OBJ_CONTROLE.INDEXVARIAVEL("${prefix}" + CStr(cont))).Texto)`)
  const source = field('VR_HDA') + guide('Anamnese!!HDA')
    + field('VR_PEDIDO3') + guide('Pedido')
    + field('VR_LAB1') + guide('Laboratório')
    + fn('VR_MAIN', 'VALOR = <<VR_SIGLACONSELHO>>')
    + fn('VR_EVENTO_ATUALIZAR', update)
    + printFn('VR_PEDIDODEEXAMES', 'VR_PEDIDO')
    + printFn('VR_LABPEDIDODEEXAMES', 'VR_LAB')
    + print(String.raw`{\rtf1 <<VR_HDA>><<VR_PEDIDODEEXAMES>><<VR_LABPEDIDODEEXAMES>>\par }`)
  const [anamnese, pedido, laboratorio] = prepareFlexSplit(encodeFlex(source)).entries
  assert.deepEqual(anamnese.diagnostics, [])
  assert.deepEqual(readFlex(anamnese.bytes).functions.map(item => [item.variable, item.body]), [
    ['VR_MAIN', 'VALOR = <<VR_SIGLACONSELHO>>'],
    ['VR_EVENTO_ATUALIZAR', 'OBJ_FORM.NomeDocumentoMRDInternoScript = ""'],
  ])
  assert.equal(anamnese.omittedPrintTokens, 2)
  assert.equal(pedido.bytes, undefined)
  assert.equal(pedido.printResource, 'MrdImpressao')
  assert.equal(laboratorio.printResource, 'MrdLaboratorio')
  assert.match(pedido.diagnostics.join(' '), /VR_PEDIDODEEXAMES.*INDEXVARIAVEL/)
  assert.match(laboratorio.diagnostics.join(' '), /VR_ACAO_LAB/)
  assert.match(laboratorio.diagnostics.join(' '), /VR_LABPEDIDODEEXAMES.*INDEXVARIAVEL/)
  assert.doesNotMatch(pedido.diagnostics.join(' '), /VR_LABPEDIDODEEXAMES/)
  assert.doesNotMatch(laboratorio.diagnostics.join(' '), /VR_PEDIDODEEXAMES/)
})

test('especializa o evento, a função de impressão e sua data na ordem original', () => {
  const select = [
    'NumGuia = OBJ_CONTROLE.RETORNAGUIAATUAL',
    'OBJ_FORM.NomeDocumentoMRDInternoScript = ""',
    'Select Case NumGuia',
    'Case 3',
    '  <<VR_IMPRIMIR>>',
    '  OBJ_FORM.NomeDocumentoMRDInternoScript = "MrdReceita"',
    'End Select',
  ].join(eol)
  const date = [
    'Dim Guia', 'Guia = OBJ_CONTROLE.RETORNAGUIAATUAL', 'data = ""', 'Select Case Guia',
    'Case 2', 'If Trim(<<VR_DATA_A>>) <> "" Then', '  data = <<VR_DATA_A>>', 'End If',
    'Case 3', 'If Trim(<<VR_DATA_B>>) <> "" Then', '  data = <<VR_DATA_B>>', 'End If',
    'End Select', 'VALOR = data',
  ].join(eol)
  const guard = ['If OBJ_CONTROLE.RETORNAGUIAATUAL <> 3 Then', ' Exit Function', 'End If', 'VALOR = <<VR_DATA>>'].join(eol)
  const source = field('VR_DATA_A') + guide('Anamnese!!HDA')
    + field('VR_DATA_B') + guide('Receita')
    + fn('VR_MAIN', 'VALOR = <<VR_SIGLACONSELHO>>')
    + fn('VR_EVENTO_ATUALIZAR', select) + fn('VR_IMPRIMIR', guard) + fn('VR_DATA', date)
  const plan = prepareFlexSplit(encodeFlex(source))
  assert.equal(plan.blocked, false, JSON.stringify(plan.entries.map(entry => entry.diagnostics)))
  const [anamnese, receita] = plan.entries
  assert.equal(anamnese.printResource, undefined)
  assert.equal(receita.printResource, 'MrdReceita')
  const functions = new Map(readFlex(receita.bytes).functions.map(f => [f.variable, f.body]))
  assert.equal(functions.get('VR_EVENTO_ATUALIZAR'),
    'OBJ_FORM.NomeDocumentoMRDInternoScript = ""\n<<VR_IMPRIMIR>>\nOBJ_FORM.NomeDocumentoMRDInternoScript = "MrdReceita"')
  assert.equal(functions.get('VR_MAIN'), 'VALOR = <<VR_SIGLACONSELHO>>')
  assert.equal(functions.get('VR_IMPRIMIR'), 'VALOR = <<VR_DATA>>')
  assert.match(functions.get('VR_DATA'), /<<VR_DATA_B>>/)
  assert.doesNotMatch(functions.get('VR_DATA'), /VR_DATA_A|RETORNAGUIAATUAL/)
})

test('reconhece limites fixos, verifica todos os campos e recusa contador alterável', () => {
  const lookup = 'VALOR = OBJ_CONTROLE.OBJETOS(OBJ_CONTROLE.INDEXVARIAVEL("VR_ITEM" + CStr(i))).Texto'
  const source = (max, extra) => field('VR_ITEM1') + field('VR_ITEM2')
    + field('VR_PEDIDO', ...frame(['For i = 1 To ' + max, lookup, ...extra, 'Next'].join(eol)))
    + guide('Pedido') + field('VR_OUTRO') + guide('Outro')
  assert.ok(prepareFlexSplit(encodeFlex(source(2, []))).entries[0].bytes)
  const absent = prepareFlexSplit(encodeFlex(source(3, []))).entries[0]
  assert.equal(absent.bytes, undefined)
  assert.match(absent.diagnostics.join(' '), /VR_ITEM3/)
  const dynamic = prepareFlexSplit(encodeFlex(source(2, ['i = outroValor']))).entries[0]
  assert.equal(dynamic.bytes, undefined)
  assert.match(dynamic.diagnostics.join(' '), /INDEXVARIAVEL/)
})

test('o MRD externo inclui funções e campos transitivos e acusa variáveis sem vínculo', () => {
  const update = ['Guia = OBJ_CONTROLE.RETORNAGUIAATUAL', 'OBJ_FORM.NomeDocumentoMRDInternoScript = ""',
    'Select Case Guia', 'Case 2', 'OBJ_FORM.NomeDocumentoMRDInternoScript = "MrdExame"', 'End Select'].join(eol)
  const source = encodeFlex(field('VR_ESCOLHA') + guide('Outra') + field('VR_EXAME') + guide('Exame')
    + fn('VR_EVENTO_ATUALIZAR', update) + fn('VR_MARCA', 'VALOR = <<VR_ESCOLHA>>'))
  const mrd = 'Medware Modelo\r\n    CelulaTexto 0000 VR_MARCA\r\n    Texto = VR_IDADEPACIENTE'
  const [other, exam] = prepareFlexSplit(source, '', new Map([['MRDEXAME', mrd]])).entries
  assert.ok(other.bytes)
  assert.ok(exam.bytes)
  assert.ok(readFlex(exam.bytes).functions.some(item => item.variable === 'VR_MARCA'))
  assert.deepEqual(exam.copied.map(item => item.variable), ['VR_ESCOLHA'])
  const invalid = prepareFlexSplit(source, '', new Map([['MRDEXAME', mrd + '\r\n    Texto = VR_AUSENTE']]))
  assert.equal(invalid.entries[1].bytes, undefined)
  assert.match(invalid.entries[1].diagnostics.join(' '), /MRD MrdExame.*VR_AUSENTE/)
})

test('oferece revisão direta de um vínculo literal ausente e mantém duplicidades e MRD para revisão manual', () => {
  const script = [ 'VALOR = <<VR_PESO_ANTIGO>>', "'Exemplo: <<VR_PESO_ANTIGO>>", 'Rem Exemplo: <<VR_PESO_ANTIGO>>' ].join(eol)
  const source = body => encodeFlex(field('VR_PESO') + guide('Dados') + field('VR_CAMPO')
    + guide('Resultado') + fn('VR_RESULTADO', body) + print(String.raw`{\rtf1 <<VR_RESULTADO>>}`))
  const old = source(script)
  const plan = prepareFlexSplit(old)
  const issue = plan.entries[1].issues.find(candidate => candidate.reference === 'VR_PESO_ANTIGO')
  assert.equal(issue.sourceFunction, 'VR_RESULTADO')
  assert.deepEqual(flexSplitSuggestions(issue, plan.fields, plan.entries[1].guideId).map(candidate => candidate.field.variable), ['VR_PESO'])
  const fixed = replaceFlexSplitPlaceholder(script, issue.reference, 'VR_PESO')
  assert.equal(fixed.count, 1)
  assert.match(fixed.body, /VALOR = <<VR_PESO>>/)
  assert.equal(fixed.body.match(/VR_PESO_ANTIGO/g).length, 2)
  assert.equal(prepareFlexSplit(source(fixed.body)).blocked, false)
  assert.deepEqual(old, source(script))
  const duplicate = prepareFlexSplit(encodeFlex(field('VR_PESO') + guide('A') + field('VR_PESO') + guide('B')
    + print(String.raw`{\rtf1 <<VR_PESO>>}`))).entries[0].issues[0]
  assert.equal(duplicate.kind, 'duplicate')
  assert.deepEqual(duplicate.candidates.map(candidate => candidate.guide), ['A', 'B'])
  assert.equal(duplicate.sourceFunction, undefined)
})

test('filtra campos por aba e permite buscar por título, variável e origem sem selecionar duplicidades', () => {
  const source = encodeFlex(field('VR_DATA', 'TIT:Data da avaliação', 'TVVARIAVEL:T-DATA') + field('VR_CID') + guide('Avaliação')
    + field('VR_DATA_OUTRA', 'TIT:Data anterior', 'TVVARIAVEL:T-DATA') + field('VR_CID') + guide('Histórico'))
  const plan = prepareFlexSplit(source)
  const id = plan.entries[0].guideId
  const here = flexSplitFields(plan.fields, id, false)
  assert.deepEqual(here.map(item => item.variable).sort(), ['VR_CID', 'VR_DATA'])
  assert.equal(here.find(item => item.variable === 'VR_CID').eligible, false)
  assert.equal(here.find(item => item.variable === 'VR_CID').duplicate, true)
  assert.deepEqual(flexSplitFields(plan.fields, id, true, 'historico').map(item => item.variable).sort(), ['VR_CID', 'VR_DATA_OUTRA'])
  assert.deepEqual(flexSplitFields(plan.fields, id, true, 'data anterior').map(item => item.variable), ['VR_DATA_OUTRA'])
})

test('ranqueia pela finalidade do campo sem escolher automaticamente entre opções empatadas', () => {
  const source = encodeFlex(field('VR_NOMEPEDIDO') + field('VR_DATAPEDIDODEEXAMES', 'TIT:Texto 283', 'TVVARIAVEL:T-DATA')
    + field('VR_DATAPEDIDOANTERIOR', 'TIT:Data anterior', 'TVVARIAVEL:T-DATA') + guide('Pedidos')
    + field('VR_EXTERNO') + guide('Outra') + fn('VR_PEDIDO', 'VALOR = "Data do Pedido: " & <<VR_PEDIDOEXAMEDATA>>')
    + print(String.raw`{\rtf1 <<VR_PEDIDO>>}`))
  const plan = prepareFlexSplit(source)
  const entry = plan.entries[0]
  const issue = entry.issues[0]
  const matches = flexSplitSuggestions(issue, flexSplitFields(plan.fields, entry.guideId, false), entry.guideId)
  assert.equal(matches[0].field.variable, 'VR_DATAPEDIDODEEXAMES')
  assert.ok(matches[0].reasons.some(reason => reason.includes('data compatível')))
  const tied = flexSplitSuggestions(issue, [matches[0].field, { ...matches[0].field, id: 999 }], entry.guideId)
  assert.ok(tied.every(item => item.tied))
})

test('prepara lote atômico, protege escolhas de outras abas e recusa prévia obsoleta', () => {
  const source = encodeFlex(field('VR_DATA', 'TVVARIAVEL:T-DATA') + field('VR_MEDIDA') + guide('Principal')
    + field('VR_INDICACAO') + guide('Outra') + fn('VR_SAIDA', 'VALOR = <<VR_DATA_ANTIGA>> & <<VR_INDICACAO_ANTIGA>>')
    + print(String.raw`{\rtf1 <<VR_SAIDA>>}`))
  const plan = prepareFlexSplit(source)
  const entry = plan.entries[0]
  const original = readFlex(source)
  const edits = new Map()
  const [data, indication] = ['VR_DATA_ANTIGA', 'VR_INDICACAO_ANTIGA'].map(reference => entry.issues.find(issue => issue.reference === reference))
  const change = (issue, target, searchOtherGuides) => ({
    issue, fieldId: plan.fields.find(field => field.variable === target).id, guideId: entry.guideId, searchOtherGuides,
  })
  const first = change(data, 'VR_DATA', false)
  const second = change(indication, 'VR_INDICACAO', true)
  assert.throws(() => stageFlexSplitChanges([first, { ...second, searchOtherGuides: false }], plan, original.functions, edits), /mudou/)
  assert.throws(() => stageFlexSplitChanges([first], prepareFlexSplit(source), original.functions, edits), /mudou/)
  assert.throws(() => stageFlexSplitChanges([first, first], plan, original.functions, edits), /único destino/)
  assert.equal(edits.size, 0)
  const { staged, batch } = stageFlexSplitChanges([first, second], plan, original.functions, edits)
  assert.deepEqual(batch.map(item => item.before), [undefined])
  assert.equal(edits.size, 0)
  const repaired = prepareFlexSplit(writeFlex(original, staged))
  assert.equal(repaired.blocked, false)
  assert.ok(repaired.entries[0].copied.some(item => item.variable === 'VR_INDICACAO'))
  assert.deepEqual(writeFlex(original, edits), source)
})
