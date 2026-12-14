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

import { namedMeasureEdit, relativeMeasure } from '../utils/mrdRelative.ts'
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

test('Comandos por nome movem uma linha completa e permitem revisar antes de excluir',()=>{
  const doc=createMrd(source)
  const page=doc.pages[3]!
  const left=tableElement([['Aorta','<<VR_AO_SEIOS>>','mm'],['Átrio esquerdo','<<VR_AE>>','mm']],70,250,240)
  const right=tableElement([['Outra medida','','ml'],['Ventrículo','','mm']],340,250,240)
  page.elements.push(left,right)
  const selection={page:page.number,index:-1,row:-1,col:-1}
  const transfer=namedMeasureEdit('Mova “Átrio esquerdo” abaixo de “Ventrículo”.',doc,source,selection)!
  const {next,changes}=reviewPrint(doc,source,transfer)
  assert.equal(left.cells!.length,2)
  const reopened=readMrd(writeMrd(next,'ux'),'ux')
  const [from,to]=reopened.pages[3]!.elements.filter(e=>e.cells)
  assert.deepEqual(from!.cells,[['Aorta','<<VR_AO_SEIOS>>','mm']])
  assert.deepEqual(to!.cells![2],['Átrio esquerdo','<<VR_AE>>','mm'])
  assert.match(changes[0]!,/Mover Átrio esquerdo.+Ventrículo/)

  const reposition=namedMeasureEdit('Mova VR_AE acima da Aorta',doc,source,selection)!
  const relocated=reviewPrint(doc,source,reposition).next
  assert.equal(relocated.pages[3]!.elements.find(e=>e.cells)!.cells![0]![0],'Átrio esquerdo')

  const removal=namedMeasureEdit('Exclua o átrio esquerdo da tabela',doc,source,selection)!
  assert.match(reviewPrint(doc,source,removal).changes[0]!,/Remover.*Átrio esquerdo/)
  assert.equal(namedMeasureEdit('Remova a linha selecionada',doc,source,selection),undefined)
  right.cells![0]![0]='Aorta'
  assert.throws(()=>namedMeasureEdit('Exclua Aorta',doc,source,selection),/mais de uma linha/)
  assert.throws(()=>namedMeasureEdit('Mova Aorta acima de desconhecido',doc,source,
    {...selection,index:page.elements.indexOf(left),row:0}),/referência de destino/)
})
