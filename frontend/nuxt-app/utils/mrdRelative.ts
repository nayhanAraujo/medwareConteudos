import type { MrdDocument, MrdSource } from './mrdTypes.ts'
import type { Proposal, Selection } from './mrdProposal.ts'
import { marker } from './mrdActions.ts'
import { flexMrdSource, uxMrdSource } from './mrdSources.ts'

export async function measureCatalog(file:File, source:MrdSource) {
  if(file.size>20*1024*1024) throw Error('Escolha um modelo de até 20 MB.')
  const model=file.name.toLowerCase().endsWith('.json')
    ? uxMrdSource(file.name,(await file.text()).replace(/^\uFEFF/,''))
    : flexMrdSource(file.name,new Uint8Array(await file.arrayBuffer()))
  if(model.target!==source.target) throw Error('Escolha um modelo do mesmo formato do impresso.')
  const measures=model.fields.filter(f=>f.measure && !source.fields.some(n=>n.native && n.name===f.name))
  if(!measures.length) throw Error('Modelo sem medidas numéricas disponíveis.')
  return [...measures,...source.fields.filter(f=>!measures.some(m=>m.name===f.name))]
}

function normalize(text:string) {
  return text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[:.!?]+$/,'').trim()
    .replace(/\batrio esquerdo\b/g,'ae').replace(/\b(d[oa]|de)\b/g,' ').replace(/\s+/g,' ').trim()
}

// Resolve references locally, including labels intentionally hidden from the provider.
export function relativeMeasure(text:string,doc:MrdDocument,source:MrdSource,selection:Selection,binding='') {
  const match=/^(?:adicione|insira|inclua|coloque)\s+(?:[oa]\s+)?(.+?)\s+(abaixo|acima)\s+d[oae]\s+(.+?)\s*[.!?]?$/iu.exec(text.trim())
  if(!match) return
  const [,label,direction,anchor]=match
  const hits:Selection[]=[]
  for(const p of doc.pages) p.elements.forEach((e,index)=>e.cells?.forEach((line,row)=>{
    if(normalize(line[0]||'')===normalize(anchor!) && line.length>=2)
      hits.push({page:p.number,index,row,col:0})
  }))
  if(!hits.length) throw Error('Referência não encontrada na primeira coluna. Use o rótulo da linha do impresso.')
  const hit=hits.length===1?hits[0]:hits.find(h=>h.page===selection.page && h.index===selection.index && h.row===selection.row)
  if(!hit) throw Error('Há várias linhas com esse nome. Selecione a linha de referência.')
  const options=source.fields.filter(f=>f.measure)
  const matches=options.filter(f=>normalize(f.label)===normalize(label!) || f.name===label!.toUpperCase())
  const field=binding?options.find(f=>f.name===binding):matches.length===1?matches[0]:undefined
  if(!field) return {options,summary:options.length?'Escolha a variável correspondente a “'+label+'”.':'Associe um modelo com a medida “'+label+'” para definir o vínculo.'}
  const table=doc.pages.find(p=>p.number===hit.page)!.elements[hit.index]!
  const line=table.cells![hit.row]!
  if(line[1] && !/^<<VR_\w+>>$/i.test(line[1])) throw Error('Não foi possível identificar a coluna de valor.')
  if(table.cells!.some(row=>row.includes(marker(field.name)))) throw Error('Essa variável já existe na tabela.')
  const after=direction!.toLowerCase()==='abaixo'
  const values=[/^VR_/i.test(label!)?field.label:label!,marker(field.name)]
  if(field.unit) {
    if(line.length<3 || (line[2] && !/^[\p{L}µ%²³/·.\d^-]{1,16}$/u.test(line[2]))) throw Error('Confira a coluna de unidade da tabela.')
    values.push(field.unit)
  }
  const proposal:Proposal={summary:label+' '+direction+' de '+anchor+' · '+field.name,operations:[
    {...hit,axis:'row',action:after?'after':'before'},
    ...values.map((value,col)=>({...hit,action:'set',row:hit.row+Number(after),col,value}))
  ]}
  return {proposal,summary:proposal.summary}
}
