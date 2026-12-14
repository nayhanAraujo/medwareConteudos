import { test } from 'node:test'
import assert from 'node:assert/strict'
import {createMrd,readMrd,writeMrd} from '../utils/mrdCodec.ts'
import {textElement,placeElement,tableElement,unknownMrd} from '../utils/mrdActions.ts'
import {printContext,reviewPrint} from '../utils/mrdProposal.ts'
import {uxMrdSource} from '../utils/mrdSources.ts'

const source=uxMrdSource('Exemplo',JSON.stringify({camposScript:[
  {nome:'AO_SEIOS',tipo:'numero',descricao:'Seios de Valsalva',medida:'mm'},
  {nome:'AE',tipo:'numero',descricao:'Átrio esquerdo',medida:'mm'}
]}))
function matrix() {
  const doc=createMrd(source)
  const page=doc.pages[3]!
  placeElement(doc,page,tableElement([['Rótulo privado','<<VR_AO>>']],0,0,320))
  placeElement(doc,page,textElement('Texto reservado',0,0,320))
  return readMrd(writeMrd(doc,'ux'),'ux')
}
test('Contexto de proposta contém somente dados estruturais e catálogo',()=>{
  const doc=matrix()
  const data=JSON.stringify(printContext(doc,source,{page:1,index:1,row:0,col:1}))
  assert.doesNotMatch(data,/Rótulo privado|Texto reservado|raw|rtfTexto/)
  assert.match(data,/VR_AO_SEIOS/)
  assert.deepEqual(unknownMrd(doc,source),['VR_AO'])
})
test('Vínculos, criação de linha e estilo em uma proposta reversível',()=>{
  const doc=matrix()
  const before=writeMrd(doc,'ux')
  const base={page:1,index:1,row:0,col:1}
  const suggestion={summary:'Revisão',operations:[
    {...base,action:'set',value:'<<VR_AO_SEIOS>>'},
    {...base,action:'after',axis:'row' as const},
    {...base,action:'set',row:1,value:'<<VR_AE>>'},
    {...base,action:'style',bold:true}
  ]}
  const {next}=reviewPrint(doc,source,suggestion)
  const result=readMrd(writeMrd(next,'ux'),'ux')
  assert.deepEqual(result.pages[3]!.elements[1]!.cells,[['Rótulo privado','<<VR_AO_SEIOS>>'],['','<<VR_AE>>']])
  assert.deepEqual(unknownMrd(result,source),[])
  assert.throws(()=>reviewPrint(doc,source,{...suggestion,operations:[...suggestion.operations,{...base,action:'set',value:'<<VR_INEXISTENTE>>'}]}))
  assert.deepEqual(writeMrd(doc,'ux'),before)
})

import { relativeMeasure } from '../utils/mrdRelative.ts'
test('Inserção acima exige escolha entre homônimos e preserva a linha antiga',()=>{
  const doc=matrix()
  const page=doc.pages[3]!
  const index=page.elements.findIndex(e=>e.cells)
  const selection={page:page.number,index,row:0,col:0}
  const cmd='Insira o Átrio esquerdo acima do Rótulo privado'
  const ambiguous={...source,fields:[...source.fields,{name:'VR_AE2',label:'Átrio esquerdo',measure:true}]}
  assert.ok(relativeMeasure(cmd,doc,ambiguous,selection)?.options?.length)
  const result=relativeMeasure(cmd,doc,ambiguous,selection,'VR_AE2')!
  const {next}=reviewPrint(doc,ambiguous,result.proposal!)
  assert.deepEqual(next.pages[3]!.elements[index]!.cells,[['Átrio esquerdo','<<VR_AE2>>'],['Rótulo privado','<<VR_AO>>']])
  assert.equal(page.elements[index]!.cells!.length,1)
  assert.throws(()=>relativeMeasure('Inclua AE abaixo de desconhecido',doc,source,selection),/Referência/)
})
test('Referência estrutural só reproduz palavras da instrução',()=>{
  const doc=matrix()
  const data=JSON.stringify(printContext(doc,source,{page:1,index:1,row:0,col:1},'Edite o Rotulo privado'))
  assert.match(data,/Rotulo privado/)
  assert.doesNotMatch(data,/Rótulo privado|Texto reservado/)
})
