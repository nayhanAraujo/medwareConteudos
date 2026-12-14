import type { MrdDocument, MrdSource } from './mrdTypes.ts'
import { editGrid } from './mrdLayout.ts'
import { changeGrid } from './mrdGrid.ts'
import { checkMrd } from './mrdCodec.ts'
import { cloneMrd, fitTable, layoutIssues, marker, placeElement, repeatedDoctor, textElement, unknownMrd } from './mrdActions.ts'

export interface Selection {page:number; index:number; row:number; col:number}
interface Operation extends Partial<Selection> {
  action:string
  destination?:Selection
  after?:boolean
  axis?:'row'|'col'
  value?:string
  x?:number
  y?:number
  width?:number
  height?:number
  size?:number
  bold?:boolean
  align?:'left'|'center'|'right'
}
export interface Proposal {model?:string; summary:string; operations:Operation[]; alternatives?:string[]}

export function printContext(doc:MrdDocument,source:MrdSource,selection:Selection,instruction='') {
  // Never forward the memo, raw document, samples, script code or registration values.
  const labels=new Set(source.fields.flatMap(f=>[f.label,f.unit]).filter(Boolean))
  // Echo only words already supplied by the user, never the private original.
  const words=instruction.match(/[\p{L}\d²³%/]+/gu) || []
  const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
  const tokens=words.map(fold)
  function describe(value:string) {
    if (!value || /^<<VR_[\p{L}\d_]+>>$/iu.test(value)) return value
    if(labels.has(value) || /^(?:mm|cm|m|ml|g|kg|mmHg|bpm|%|m²|cm²|ml\/m²)$/i.test(value)) return value
    const parts=(value.match(/[\p{L}\d²³%/]+/gu)||[]).map(fold)
    if(parts.length && parts.length<=tokens.length && parts.join('').length>=3) {
      const start=tokens.findIndex((word,i)=>word===parts[0] && parts.every((part,j)=>part===tokens[i+j]))
      if(start>=0) return words.slice(start,start+parts.length).join(' ')
    }
    return '[texto fixo]'
  }
  const pages=doc.pages.map(p=>({
    number:p.number,
    elements:p.elements.map(({kind,x,y,width,height,text,cells})=>({
      kind,x,y,width,height,text:kind==='text'?describe(text):'',cells:cells?.map(line=>line.map(describe))
    }))
  }))
  const fields=source.fields.map(({name,label,unit,group,inBody,measure})=>({name,label,unit,group,inBody,measure}))
  return {target:source.target,selection,fields,pages,unknown:unknownMrd(doc,source)}
}

function content(value:string|undefined,source:MrdSource) {
  if (typeof value!=='string'||value.length>1000 || /[\r\n\0]/.test(value)) throw Error('Texto da proposta inválido.')
  const key=/^<<(VR_[\p{L}\d_]+)>>$/iu.exec(value)?.[1] ?? (/^VR_[\p{L}\d_]+$/iu.test(value)?value:null)
  if (key) {
    const field=source.fields.find(f=>f.name.toUpperCase()===key.toUpperCase())
    if (!field) throw Error('Variável ausente no modelo: '+key)
    return marker(field.name)
  }
  if (value.includes('<<') || value.includes('>>')) throw Error('Use uma variável por célula.')
  return value
}

export function reviewPrint(doc:MrdDocument,source:MrdSource,proposal:Proposal) {
  if(!Array.isArray(proposal.operations) || !proposal.operations.length || proposal.operations.length>200)
    throw Error('A proposta precisa de uma lista válida de alterações.')
  const next=cloneMrd(doc)
  const changes:string[]=[]
  for(const op of proposal.operations) {
    const p=next.pages.find(p=>p.number===op.page)
    if(!p) throw Error('Página da proposta inválida.')
    if(op.action==='insert') {
      const value=content(op.value,source)
      placeElement(next,p,textElement(value,0,0,330))
      changes.push('Inserir '+value+' em '+region(p.number))
      continue
    }
    const e=p.elements[op.index!]
    if(!Number.isInteger(op.index)||!e||e.kind==='other') throw Error('Elemento inválido ou protegido.')
    const label=region(p.number)+' · objeto '+(op.index!+1)
    if(op.action==='move-measure') {
      const destination=op.destination!
      const targetPage=next.pages.find(page=>page.number===destination.page)
      const target=targetPage?.elements[destination.index]
      const row=op.row!
      const values=e.cells?.[row]
      const anchor=target?.cells?.[destination.row]
      if(!targetPage || !target || !values || !anchor || e.kind!=='table' || target.kind!=='table')
        throw Error('Não foi possível localizar as linhas da movimentação.')
      if(e===target) {
        if(row===destination.row) throw Error('Escolha outra linha como destino.')
        const position=destination.row+Number(op.after)-Number(row<destination.row)
        if(position===row) throw Error('A medida já está na posição pedida.')
        changeGrid(e,'row','reorder',row,position)
      } else {
        if(values.length!==anchor.length) throw Error('As tabelas precisam ter o mesmo número de colunas para transferir a linha completa.')
        editGrid(next,p,e,'row','remove',row)
        editGrid(next,targetPage,target,'row',op.after?'after':'before',destination.row)
        target.cells![destination.row+Number(op.after)]=values
      }
      changes.push('Mover '+values[0]+' · '+label+' · linha '+(row+1)+' → '+region(destination.page)+' · objeto '+(destination.index+1)+' · '+(op.after?'depois':'antes')+' de '+anchor[0])
      continue
    }
    if(op.action==='set') {
      const value=content(op.value,source)
      if(e.cells) {
        const r=op.row!, c=op.col!
        if(!Number.isInteger(r)||!Number.isInteger(c)||typeof e.cells[r]?.[c]!=='string') throw Error('Célula inválida.')
        changes.push(label+' · L'+(r+1)+' C'+(c+1)+' · '+e.cells[r]![c]+' → '+(value||'(vazio)'))
        e.cells[r]![c]=value
      } else if(e.kind==='text') {
        changes.push(label+' · '+e.text+' → '+value)
        e.text=value
      } else throw Error('O vínculo do corpo é protegido.')
    } else if(op.action==='style'||op.action==='move') {
      const attrs:string[]=[]
      if(op.action==='style') {
        if(typeof op.bold==='boolean') {e.bold=op.bold;attrs.push(op.bold?'Negrito':'Regular')}
        if(op.size!=null && Number.isFinite(op.size)) {e.size=op.size;attrs.push(op.size+' pt')}
        if(op.align && ['left','center','right'].includes(op.align)) {e.align=op.align;attrs.push({left:'Esquerda',center:'Centro',right:'Direita'}[op.align])}
      } else {
        for(const key of ['x','y','width','height'] as const) {
          if(op[key]!=null && Number.isFinite(op[key])) {
            e[key]=op[key]!
            attrs.push(({x:'X',y:'Y',width:'Largura',height:'Altura'})[key]+' '+op[key])
          }
        }
        if(op.width!=null||op.height!=null) fitTable(e)
      }
      if(!attrs.length) throw Error('Proposta sem propriedades válidas.')
      changes.push(label+' · '+attrs.join(', '))
    } else {
      const actions={before:'Inserir antes',after:'Inserir depois',duplicate:'Duplicar',up:'Mover antes',down:'Mover depois',remove:'Remover'}
      if(!Object.hasOwn(actions,op.action)||!['col','row'].includes(op.axis!)) throw Error('Ação de tabela inválida.')
      const action=op.action as keyof typeof actions
      const pos=op.axis==='row'?op.row!:op.col!
      const rowName=op.axis==='row'?e.cells?.[pos]?.[0]:undefined
      editGrid(next,p,e,op.axis!,action,pos)
      changes.push(label+' · '+actions[action]+' · '+(op.axis==='row'?'linha ':'coluna ')+(pos+1)+(rowName?' · '+rowName:''))
    }
  }
  for (const p of next.pages) {
    const old=doc.pages.find(page=>page.number===p.number)!
    p.elements.forEach((e,i)=>{
      const prior=old.elements[i]
      if (prior && (prior.y!==e.y || prior.height!==e.height))
        changes.push(region(p.number)+' · objeto '+(i+1)+' · Y '+Math.round(e.y)+' px, altura '+Math.round(e.height)+' px')
    })
  }
  if(repeatedDoctor(next,source).length>repeatedDoctor(doc,source).length) throw Error('O médico já consta no corpo do laudo.')
  const issues=[...layoutIssues(next),...checkMrd(next,source.target)]
  if(issues.length) throw Error(issues.join(' '))
  if(JSON.stringify(next)===JSON.stringify(doc)) throw Error('O impresso já corresponde à proposta.')
  return {next,changes}
}

function region(n:number) {
  if(n===-100) return 'Cabeçalho'
  if(n===-200) return 'Rodapé'
  return n===0?'Continuação':'Página '+n
}
