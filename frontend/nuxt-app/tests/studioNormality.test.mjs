import test from 'node:test'
import assert from 'node:assert/strict'
import { dictatedRange, isNormalityInstruction, normalitySummary } from '../utils/studioNormality.ts'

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
