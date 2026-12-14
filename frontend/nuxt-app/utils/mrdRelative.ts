import type { MrdDocument, MrdSource } from './mrdTypes.ts'
import type { Proposal, Selection } from './mrdProposal.ts'
import { marker } from './mrdActions.ts'
import { flexMrdSource, uxMrdSource } from './mrdSources.ts'

export async function printableCatalog(file:File, source:MrdSource) {
  if(file.size>20*1024*1024) throw Error('Escolha um modelo de até 20 MB.')
  const model=file.name.toLowerCase().endsWith('.json')
    ? uxMrdSource(file.name,(await file.text()).replace(/^\uFEFF/,''))
    : flexMrdSource(file.name,new Uint8Array(await file.arrayBuffer()))
  if(model.target!==source.target) throw Error('Escolha um modelo do mesmo formato do impresso.')
  const native=new Set(source.fields.filter(f=>f.native).map(f=>f.name))
  const printable=model.fields.filter(f=>!f.native && !native.has(f.name))
  if(!printable.length) throw Error('Modelo sem campos imprimíveis disponíveis.')
  const names=new Set(printable.map(f=>f.name))
  return [...printable,...source.fields.filter(f=>!names.has(f.name))]
}

function normalize(text:string) {
  return text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[\s:.!?]+$/,'').trim()
    .replace(/\batrio esquerdo\b/g,'ae').replace(/\b(d[oa]|de)\b/g,' ').replace(/\s+/g,' ').trim()
}

// Resolve references locally, including labels intentionally hidden from the provider.
export function relativeMeasure(text:string,doc:MrdDocument,source:MrdSource,selection:Selection,binding='') {
  const match=/^(?:adicionar|inserir|incluir|adicione|insira|inclua|coloque)\s+(?:[oa]\s+)?(.+?)\s+(abaixo|acima)\s+d[oae]\s+(.+?)\s*[.!?]?$/iu.exec(text.trim())
  if(!match) return
  const [,requested,direction,reference]=match
  const label=requested!
  const nativeLabel=label.replace(/^(?:a |o )?(?:medida|campo|variável|variavel)\s+/iu,'')
  const patientSection=/\s+em (?:dados|tabela de dados) do paciente$/iu
  const anchor=reference!.replace(patientSection,'')
  const native=source.fields.filter(f=>f.native && (!patientSection.test(reference!) || /paciente/i.test(f.group||'')) &&
    (normalize(f.label)===normalize(nativeLabel) || f.name===nativeLabel.toUpperCase()))
  const systemField=native.length===1?native[0]:undefined
  if(native.length>1) throw Error('Use o código VR_ da variável do sistema.')
  const hits:Selection[]=[]
  for(const p of doc.pages) p.elements.forEach((e,index)=>e.cells?.forEach((line,row)=>{
    const col=systemField ? line.findIndex((cell,i)=>i+1<line.length && normalize(cell)===normalize(anchor) &&
      /^<<VR_[\p{L}\d_]+>>$/iu.test(line[i+1]!)) :
      normalize(line[0]||'')===normalize(anchor) && line.length>=2 ? 0 : -1
    if(col>=0) hits.push({page:p.number,index,row,col})
  }))
  if(!hits.length) throw Error('Referência não encontrada. Use o rótulo da linha do impresso e confira se ele tem uma célula de valor.')
  const hit=hits.length===1?hits[0]:hits.find(h=>h.page===selection.page && h.index===selection.index && h.row===selection.row)
  if(!hit) throw Error('Há várias linhas com esse nome. Selecione a linha de referência.')
  const options=source.fields.filter(f=>f.measure)
  const matches=options.filter(f=>normalize(f.label)===normalize(label!) || f.name===label!.toUpperCase())
  const field=systemField ?? (binding?options.find(f=>f.name===binding):matches.length===1?matches[0]:undefined)
  if(!field) return {options,summary:options.length?'Escolha a variável correspondente a “'+label+'”.':'Associe um modelo com a medida “'+label+'” para definir o vínculo.'}
  const table=doc.pages.find(p=>p.number===hit.page)!.elements[hit.index]!
  const line=table.cells![hit.row]!
  if(line[hit.col+1] && !/^<<VR_[\p{L}\d_]+>>$/iu.test(line[hit.col+1]!)) throw Error('Não foi possível identificar a coluna de valor.')
  if(table.cells!.some(row=>row.includes(marker(field.name)))) throw Error('Essa variável já existe na tabela.')
  const after=direction!.toLowerCase()==='abaixo'
  const values=[systemField || /^VR_/i.test(label)?field.label:label,marker(field.name)]
  if(field.unit) {
    if(line.length<3 || (line[2] && !/^[\p{L}µ%²³/·.\d^-]{1,16}$/u.test(line[2]))) throw Error('Confira a coluna de unidade da tabela.')
    values.push(field.unit)
  }
  const proposal:Proposal={summary:label+' '+direction+' de '+anchor+' · '+field.name,operations:[
    {...hit,axis:'row',action:after?'after':'before'},
    ...values.map((value,col)=>({...hit,action:'set',row:hit.row+Number(after),col:hit.col+col,value}))
  ]}
  return {proposal,summary:proposal.summary}
}

// Named edits are resolved locally. The selected row can disambiguate an exact match.
export function namedMeasureEdit(text:string,doc:MrdDocument,source:MrdSource,selection:Selection):Proposal|undefined {
  const command=text.trim().replace(/[.!?]+$/,'')
  const removal=/^(?:exclua|remova|apague)\s+(.+?)$/iu.exec(command)
  const move=/^(?:mova|transfira|desloque|coloque)\s+(.+?)\s+(?:para\s+)?(abaixo|acima|depois|antes)\s+d[oae]\s+(.+)$/iu.exec(command)
  const name=move?.[1] ?? removal?.[1]
  if(!name || /^(?:[oa] )?(?:linha|coluna|tabela|c[eé]lula|elemento|texto)(?:\s|$)/iu.test(name)) return

  function findRow(reference:string,role:string):Selection {
    const key=normalize(reference.replace(/^(?:a medida|o campo|[oa])\s+/iu, '').replace(/^["“]|["”]$/g,''))
    const aliases=new Set(source.fields.filter(field=>field.measure && normalize(field.label)===key).map(field=>normalize(field.name)))
    aliases.add(key)
    const matches:Selection[]=[]
    for(const page of doc.pages) page.elements.forEach((element,index)=>element.cells?.forEach((cells,row)=>{
      if(normalize(cells[0]||'')===key || cells.some(cell=>/^<<VR_/i.test(cell) && aliases.has(normalize(cell.slice(2,-2)))))
        matches.push({page:page.number,index,row,col:0})
    }))
    const match=matches.length===1?matches[0]:matches.find(row=>row.page===selection.page && row.index===selection.index && row.row===selection.row)
    if(!match) throw Error(matches.length
      ? 'Há mais de uma linha para '+role+' “'+reference+'”. Selecione a linha correspondente ou use o código da variável.'
      : 'Não encontrei '+role+' “'+reference+'” nas tabelas. Use o rótulo da primeira coluna ou o código da variável.')
    return match
  }

  const origin=findRow(name.replace(/\s+da tabela$/iu, ''),'a medida')
  if(!move) return {summary:'Excluir a linha de '+name+' do impresso.',
    operations:[{...origin,action:'remove',axis:'row'}]}
  const destination=findRow(move[3]!,'a referência de destino')
  const after=/^(abaixo|depois)$/i.test(move[2]!)
  return {summary:'Mover '+name+' '+move[2]+' de '+move[3]+'.',
    operations:[{...origin,action:'move-measure',destination,after}]}
}
