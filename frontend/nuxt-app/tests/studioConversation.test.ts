import {test} from 'node:test'
import assert from 'node:assert/strict'
import {customize,interval,findFields,localMove} from '../utils/studioConversation.ts'

const field={id:'a',name:'Átrio esquerdo',section:'A',rows:[{sexo:'M',min:1,max:2}]}
test('mantém a outra população, recusa limites invertidos e critérios complexos',()=>{
  const range=interval('de 1,2 até 3','F')
  assert.deepEqual(customize(field,[range]).faixas,[field.rows[0],{sexo:'F',min:1.2,max:3}])
  assert.throws(()=>interval('3 a 1','M'))
  assert.throws(()=>customize({...field,complex:true},[range]))
  assert.throws(()=>customize({...field,rows:[{sexo:'A',min:0,max:1}]},[range]))
})
test('nome exato tem prioridade e homônimos exigem escolha',()=>{
  assert.equal(findFields('átrio esquerdo',[field,{...field,id:'b'}]).length,2)
  assert.equal(findFields('alterar atrio esquerdo',[field])[0].id,'a')
})

test('movimentação direta exige origem e destino exatos, sem descartar ações adicionais',()=>{
  const list=[{...field,position:0,sectionId:'A'},{...field,id:'b',name:'Aorta',position:1,sectionId:'A'}]
  assert.equal(localMove('Mova o Átrio esquerdo abaixo da Aorta',list).position,1)
  assert.throws(()=>localMove('Mova o Átrio esquerdo abaixo da Aorta e altere o gráfico',list))
})
