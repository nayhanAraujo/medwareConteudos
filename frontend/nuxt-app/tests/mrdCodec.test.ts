import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMrd, readMrd, writeMrd, checkMrd } from '../utils/mrdCodec.ts'
import type { MrdTarget } from '../utils/mrdTypes.ts'

function example(target:MrdTarget) {
  const doc=createMrd({name:'Modelo de teste',target,fields:[]})
  const page=doc.pages.find(p=>p.number===1)!
  page.elements.push({kind:'text',text:'Atenção',font:'Arial',size:9.75,bold:true,italic:true,
    underline:true,align:'right',color:'#12abcc',x:48,y:22,width:150,height:22})
  page.elements.push({kind:'table',text:'',x:48,y:50,width:450,height:54,
    widths:[200,150,100],heights:[24,30],cells:[['Medida','Resultado','Unidade'],['Área','<<VR_AREA>>','m²']]})
  return doc
}
for (const target of ['flex','ux'] as const) {
  test(target+' preserva o mesmo corpo na continuação após reduzir a área da primeira folha',()=>{
    const doc=createMrd({name:'Teste',target,fields:[]})
    const first=doc.pages[3]!.elements[0]!
    first.y+=100
    first.height-=100
    const bytes=writeMrd(doc,target)
    const loaded=readMrd(bytes,target)
    const memo=loaded.pages[2]!.elements[0]!
    assert.equal(memo.y,113.4)
    assert.equal(memo.height,895.8)
    assert.equal(loaded.pages[3]!.elements[0]!.y,213.4)
    if (target==='ux') {
      const root=JSON.parse(new TextDecoder().decode(bytes))
      assert.equal(root.rtfTexto.length,1)
      for (const i of [2,3]) {
        const m=root.pagina[i].objetos[0]
        assert.deepEqual([m.laudoIndex,m.laudoNumero],[1,1])
      }
    } else {
      const text=Buffer.from(bytes).toString('latin1')
      assert.equal(text.match(/LaudoIndex = 1\r\n    LaudoNumero = 1/g)?.length,2)
      assert.match(text,/DefinicaoPagPadraoContinuacao = 1,0,1/)
    }
    doc.pages[2]!.elements=[]
    assert.throws(()=>writeMrd(doc,target),/continuação/)
  })
  test(target+' A4, páginas, memo, fonte, tabela e ciclo após clone',()=>{
    const doc=example(target)
    assert.deepEqual(checkMrd(doc,target),[])
    const out=writeMrd(doc,target)
    const loaded=JSON.parse(JSON.stringify(readMrd(out,target))) as typeof doc
    assert.deepEqual(loaded.pages.map(p=>p.number),[-100,-200,0,1])
    assert.equal(loaded.width,793.8)
    const [memo,text,table]=loaded.pages[3]!.elements
    assert.equal(memo!.kind,'memo')
    assert.equal(text!.text,'Atenção')
    assert.equal(text!.size,9.75)
    assert.equal(text!.color,'#12abcc')
    assert.ok(text!.bold&&text!.italic&&text!.underline)
    assert.equal(text!.align,'right')
    assert.deepEqual(table!.cells,doc.pages[3]!.elements[2]!.cells)
    assert.deepEqual(table!.heights,[24,30])
    assert.deepEqual(table!.widths,[200,150,100])
    assert.deepEqual(writeMrd(loaded,target),out)
    table!.cells![1]![1]='<<VR_AREA_2>>'
    const again=readMrd(writeMrd(loaded,target),target)
    assert.equal(again.pages[3]!.elements[2]!.cells![1]![1],'<<VR_AREA_2>>')
  })
  test(target+' bloqueia destinos incompatíveis, injeção de linhas e vínculos mistos',()=>{
    const doc=example(target)
    assert.throws(()=>writeMrd(doc,target==='ux'?'flex':'ux'))
    const text=doc.pages[3]!.elements[1]!
    for (const value of ['teste\r\nCRIAR OBJETO Texto','Área <<VR_AREA>>','<<inválida']) {
      text.text=value
      assert.ok(checkMrd(doc,target).length)
      assert.throws(()=>writeMrd(doc,target))
    }
    assert.throws(()=>readMrd(new Uint8Array([1,2,3]),target))
  })
}

test('Designer conserva registros, codificação, dimensões e contadores',()=>{
  const bytes=writeMrd(example('flex'),'flex')
  const original=Buffer.from(bytes).toString('latin1').replace('    Texto = Atenção','    Futuro = 998\r\n    Texto = Atenção')
  assert.match(original,/^Medware Designer Report 1\.0\r\n/)
  assert.match(original,/QuantObjetos = 001001000000001/)
  assert.match(original,/PosicaoX = 720\r\n/)
  assert.match(original,/CelulaTexto 0101 VR_AREA\r\n/)
  assert.match(original,/LaudoIndex = 1\r\n    LaudoNumero = 1/)
  const doc=readMrd(Buffer.from(original,'latin1'),'flex')
  const e=doc.pages[3]!.elements[1]!
  e.text='Órgão'
  assert.equal(Buffer.from(writeMrd(doc,'flex')).toString('latin1'),original.replace('Atenção','Órgão'))
  e.text='🙂'
  assert.throws(()=>writeMrd(doc,'flex'),/ISO/)
})

test('Flex aceita o fim após a geometria completa somente na última página',()=>{
  const doc=createMrd({name:'Eco',target:'flex',fields:[]})
  const original=Buffer.from(writeMrd(doc,'flex')).toString('latin1')
  const open=original.slice(0,original.lastIndexOf('}---'))
  const bytes=Buffer.from(open,'latin1')
  const loaded=readMrd(bytes,'flex')
  assert.deepEqual(Buffer.from(writeMrd(loaded,'flex')),bytes)
  assert.throws(()=>readMrd(Buffer.from(open.slice(0,open.lastIndexOf('Altura')),'latin1'),'flex'),/fechamento/)
  assert.throws(()=>readMrd(Buffer.from(open+open.slice(open.lastIndexOf('Pag1')),'latin1'),'flex'),/fechamento/)
})

test('UX preserva slots reservados, extensões de célula e objetos não editáveis',()=>{
  const obj=JSON.parse(new TextDecoder().decode(writeMrd(example('ux'),'ux')))
  obj.pagina.push({numero:-100,tipo:1,objetos:[],extra:42})
  obj.pagina[3].objetos.push({tipo:99,imagem:'preservar'})
  obj.pagina[3].objetos[2].tabela.celula[1][1].extra={tipo:'futuro'}
  const raw=new TextEncoder().encode('\uFEFF'+JSON.stringify(obj,null,2))
  const doc=readMrd(raw,'ux')
  assert.equal(doc.pages.length,4)
  assert.deepEqual(writeMrd(doc,'ux'),raw)
  const elements=doc.pages[3]!.elements
  elements[2]!.cells![1]![1]='<<VR_NOVA>>'
  const after=JSON.parse(new TextDecoder().decode(writeMrd(doc,'ux')))
  obj.pagina[3].objetos[2].tabela.celula[1][1].variavel='VR_NOVA'
  assert.deepEqual(after,obj)
  elements.pop()
  assert.throws(()=>writeMrd(doc,'ux'),/Preserve/)
})
