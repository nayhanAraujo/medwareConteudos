import test from 'node:test'
import assert from 'node:assert/strict'
import { dictatedRange, formatNormalityLimit, isNormalityInstruction, normalitySeed, normalitySummary } from '../utils/studioNormality.ts'

test('formats decimal limits without losing significant digits', () => {
  assert.equal(formatNormalityLimit('25.700000'), '25,7')
  assert.equal(formatNormalityLimit('36.000000'), '36')
  assert.equal(formatNormalityLimit('0.0000000000130'), '0,000000000013')
  assert.equal(formatNormalityLimit(null), '')
})

test('loads standard and selected reference rows, including an age restriction', () => {
  const item = {}
  const rows = [{ referencia:1, min:0, max:2 }, { referencia:2, min:1, max:5, idadeMin:5 }]
  assert.equal(normalitySeed(item, { referencias:rows }).rows.length, 2)
  assert.match(normalitySeed(item, { referencias:rows }).blocked, /idade/)
  assert.deepEqual(normalitySeed({normality:{origem:'referencia',referencia:1,formato:'faixas'}}, { referencias:rows }).rows, [rows[0]])
})

test('loads both kinds of imported rows and preserves the comment', () => {
  const item = { imported:{ properties:{
    referenciaNormalidade:[{ sexo:'F', valorMin:'25.700000', valorMax:'32.900000' }],
    normalidades:[{ sexo:'F', descricao:'Classe', valorMin:33 }],
    comentario:'Faixa de 2.0 a 3.0',
  }}}
  const seed = normalitySeed(item)
  assert.equal(seed.rows.length, 2)
  assert.equal(seed.rows[1].classe, 'Classe')
  assert.match(normalitySummary(item), /F 25,7 a 32,9/)
  assert.match(normalitySummary(item), /Faixa de 2\.0 a 3\.0/)
})

test('a spoken interval preserves zero, negative values and decimal commas',()=>{
  assert.deepEqual(dictatedRange('Defina a normalidade entre -1,5 e 0'),{min:'-1,5',max:'0'})
  assert.equal(dictatedRange('Escolha uma referência para Peso'),null)
  assert.equal(isNormalityInstruction('Mova Peso antes de Altura'),false)
})
test('an imported field retains its original summary until explicitly replaced',()=>{
  const item={imported:{properties:{referenciaNormalidade:[{sexo:'F',valorMin:'0',valorMax:'2,5'}]}}}
  assert.equal(normalitySummary(item),'F 0 a 2,5')
})
test('a linked reference uses the matching catalog rows at display time',()=>{
  const item={normality:{origem:'referencia',referencia:2,formato:'faixas'}}
  const catalog={referencias:[{referencia:2,sexo:'F',min:0,max:2},{referencia:3,min:7,max:8}]}
  assert.match(normalitySummary(item,catalog),/0 a 2/)
  catalog.referencias[0].max=3
  assert.match(normalitySummary(item,catalog),/0 a 3/)
})
test('a comment reference displays its note without inventing numeric limits',()=>{
  const item={normality:{origem:'referencia',referencia:1,formato:'comentario'}}
  const catalog={referencias:[{referencia:1,sexo:'F',nota:'Comentário do cadastro'}]}
  assert.equal(normalitySummary(item,catalog),'Referência do banco · F Comentário do cadastro')
})
