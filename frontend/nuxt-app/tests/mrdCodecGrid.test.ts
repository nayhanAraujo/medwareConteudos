import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readMrd, writeMrd, createMrd } from '../utils/mrdCodec.ts'
import { cellStyle, changeGrid, elementStyle, gridHeights, gridWidths } from '../utils/mrdGrid.ts'

function sample() {
  const doc=createMrd({name:'Teste',target:'ux',fields:[]})
  doc.pages[3]!.elements.push({kind:'table',x:40,y:40,width:150,height:50,text:'',
    cells:[['A','<<VR_B>>'],['C','D']],widths:[55,95],heights:[20,30],border:true})
  const raw=JSON.parse(new TextDecoder().decode(writeMrd(doc,'ux')))
  const obj=raw.pagina[3].objetos[1]
  obj.larguraBorda=14
  Object.assign(obj.tabela,{celulaChave:2,corTabela:0x123456,autoAjusteLinhas:true,larguraColunas:[55,90]})
  Object.assign(obj.tabela.celula[1][0],{fonte:'Verdana, 9pt, style=Bold, Underline',alinhamento:11,
    corFundo:0xabcdef,corFonte:-16777216,extra:{valor:9}})
  const bytes=new TextEncoder().encode(JSON.stringify(raw))
  return {bytes,doc:readMrd(bytes,'ux')}
}
test('UX replica a cor, fonte, alinhamento, borda e dimensões por célula',()=>{
  const {bytes,doc}=sample()
  const e=doc.pages[3]!.elements[1]!
  assert.deepEqual(writeMrd(doc,'ux'),bytes)
  assert.deepEqual(gridWidths(e),[55,95])
  assert.deepEqual(gridHeights(e),[24,24])
  assert.equal(elementStyle(e).border,'1px solid #000000')
  assert.deepEqual(Object.fromEntries(Object.entries(cellStyle(e,0,1)).filter(([k])=>
    ['fontFamily','fontSize','fontWeight','textDecoration','whiteSpace','textAlign','backgroundColor','border'].includes(k))),{
    fontFamily:'Verdana',fontSize:'9pt',fontWeight:'bold',textDecoration:'underline',whiteSpace:'normal',textAlign:'right',
    backgroundColor:'#abcdef',border:'1px solid #123456'
  })
})
test('UX move, duplica, insere e remove sem perder o vínculo nem os atributos da célula',()=>{
  const {doc}=sample()
  const e=doc.pages[3]!.elements[1]!
  changeGrid(e,'col','up',1)
  assert.throws(()=>changeGrid(e,'col','remove',0),/chave/)
  changeGrid(e,'row','duplicate',0)
  changeGrid(e,'col','before',0)
  changeGrid(e,'row','down',1)
  changeGrid(e,'row','remove',1)
  assert.equal(e.widths!.reduce((a,b)=>a+b,0),150)
  assert.equal(e.heights!.reduce((a,b)=>a+b,0),50)
  const bytes=writeMrd(JSON.parse(JSON.stringify(doc)),'ux')
  const out=JSON.parse(new TextDecoder().decode(bytes)).pagina[3].objetos[1].tabela
  assert.equal(out.celulaChave,2)
  assert.equal(out.celula[0][0].variavel,'')
  assert.equal(out.celula[0][0].corFundo,0xabcdef)
  for (const cell of out.celula[1]) {
    assert.equal(cell.variavel,'VR_B')
    assert.deepEqual(cell.extra,{valor:9})
  }
  assert.deepEqual(readMrd(bytes,'ux').pages[3]!.elements[1]!.cells,e.cells)
})
test('Flex importado protege a estrutura da tabela',()=>{
  const {doc}=sample()
  const e=doc.pages[3]!.elements[1]!
  e.raw={data:'CRIAR OBJETO Tabela'}
  assert.throws(()=>changeGrid(e,'row','after',0),/Flex/)
})
