import test from 'node:test'
import assert from 'node:assert/strict'
import {createMrd,writeMrd,readMrd} from '../utils/mrdCodec.ts'
import {paginatePreview,repeatedDoctor,sampleText,layoutIssues,placeElement,measureProposal,proposePrint,suggestMeasures,unknownMrd,textElement,printBounds} from '../utils/mrdActions.ts'
import type {MrdSource} from '../utils/mrdTypes.ts'

for(const target of ['ux','flex'] as const) {
  const source:MrdSource={name:'Exemplo',target,fields:[
    {name:'VR_AO',label:'Aorta',measure:true,unit:'mm'},
    {name:'VR_PESO',label:'Peso',measure:true,inBody:true},
    {name:'VR_NOMEPACIENTE',label:'Paciente',native:true},
    {name:'VR_ASSINATURA',label:'Assinatura',native:true,inBody:true}
  ]}
  test(target+' mantém a tabela abaixo do texto e antes do laudo',()=>{
    const doc=createMrd(source), p=doc.pages[3]!
    placeElement(doc,p,textElement('Título',0,0,300))
    const fields=suggestMeasures(doc,source)
    assert.deepEqual(fields.map(f=>f.name),['VR_AO'])
    measureProposal(doc,p,fields)
    assert.deepEqual(suggestMeasures(doc,source),[])
    assert.deepEqual(layoutIssues(doc),[])
    const [body,title,table]=p.elements
    assert.ok(title!.y>=113.39 && table!.y>=title!.y+title!.height && body!.y>=table!.y+table!.height)
    table!.border=false
    const loaded=readMrd(writeMrd(doc,target),target)
    assert.equal(loaded.pages[3]!.elements[2]!.border,false)
    const expected=JSON.stringify(doc)
    assert.throws(()=>measureProposal(doc,p,Array(50).fill(fields[0])),/espaço/i)
    assert.equal(JSON.stringify(doc),expected)
    title!.y=48
    assert.equal(layoutIssues(doc).length,1)
  })
  test(target+' propõe vínculos sem alterar o impresso nem duplicar assinatura',()=>{
    const doc=createMrd(source), p=doc.pages[3]!
    const before=JSON.stringify(doc)
    const plan=proposePrint('Coloque o nome do paciente no cabeçalho',doc,source,p)
    assert.ok(plan.action==='insert' && plan.page===0)
    assert.equal(proposePrint('Adicione a assinatura',doc,source,p).action,'info')
    assert.equal(proposePrint('Não adicione medidas',doc,source,p).action,'info')
    assert.equal(JSON.stringify(doc),before)
    const h=doc.pages[0]!
    placeElement(doc,h,textElement('<<VR_FALTA>>',0,0,200))
    assert.deepEqual(unknownMrd(doc,source),['VR_FALTA'])
    assert.equal(h.elements[0]!.y,printBounds(doc,h).top)
    assert.equal(sampleText('<<VR_AO>>',source.fields),'12,5')
  })

  test(target+' identifica a caixa avulsa do médico sem remover o solicitante',()=>{
    const model:MrdSource={...source,fields:[
      {name:'VR_MEDICO',label:'Executante',inBody:true},
      {name:'VR_MEDICOSOLICITANTE',label:'Solicitante'}
    ]}
    const doc=createMrd(model)
    const doctor=textElement('<<VR_MEDICO>>',40,120,300)
    const requester=textElement('<<VR_MEDICOSOLICITANTE>>',40,150,300)
    doc.pages[3]!.elements.push(doctor,requester)
    assert.deepEqual(repeatedDoctor(doc,model),[doctor])
    assert.deepEqual(repeatedDoctor(doc,source),[])
    assert.notEqual(sampleText(doctor.text,model.fields),sampleText(requester.text,model.fields))
  })
}

test('mantém a assinatura e as duas últimas linhas juntas na continuação',()=>{
  const body=Array.from({length:120},(_,i)=>'Linha '+i)
  for (const signature of [['Médico','CRM: 00000'],['','_____','Médico','CRM: 00000']]) {
    const lines=[...body,...signature]
    const pages=paginatePreview(lines,40,40)
    assert.equal(pages.length,4)
    assert.equal(pages.at(-1),lines.slice(118).join('\n'))
    assert.equal(pages.join('\n'),lines.join('\n'))
  }
  assert.deepEqual(paginatePreview(['a','b','c'],2,2),['a\nb','c'])
})
