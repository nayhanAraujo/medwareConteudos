import type { NormalityRange, StudioNormality } from '../types/studioDraft.ts'

export interface ChatField {
  id:string
  name:string
  section:string
  sectionId?:string
  position?:number
  unit?:string
  summary?:string
  rows?:NormalityRange[]
  complex?:boolean
  formula?:string
  dependencies?:string[]
  graph?:boolean
  imported?:boolean
  precision?:string
}
export interface Task {
  revision:number
  item?:string
  intent?:'normality'|'read'|'delete'|'formula'|'graph'|'restore'
  stage:'choose'|'population'|'interval'
  populations:string[]
  changes:NormalityRange[]
}
export interface ChatCommand {
  type:string
  payload:Record<string,unknown>
}
export interface Thread {
  title:string
  messages:{user:boolean;text:string;date:number;origin?:string}[]
  task?:Task
  last?:string
  previous?:string
  suspended?:Task
  preferences?:{wake:string;read:boolean;proactive:boolean}
  proposal?:{revision:number;summary:string;commands:ChatCommand[]}
}
export function normalized(value:string) {
  return value.normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase().replace(/[.!?]+$/,'')
}
export function interval(value:string,sexo:string):NormalityRange {
  const match=/^(?:de |entre )?(-?\d+(?:[,.]\d+)?)\s*(?:a|ate|e|-)\s*(-?\d+(?:[,.]\d+)?)$/.exec(normalized(value))
  if(!match) throw Error('Informe mínimo e máximo, por exemplo “de X a Y”, na unidade exibida.')
  const min=Number(match[1]!.replace(',','.'))
  const max=Number(match[2]!.replace(',','.'))
  if(!Number.isFinite(min)||!Number.isFinite(max)||min>max) throw Error('Confira a ordem e os valores dos limites.')
  return {sexo,min,max}
}
export function customize(field:ChatField,changes:NormalityRange[]):StudioNormality {
  if(field.complex) throw Error('Use o editor detalhado para preservar classes, notas e critérios de idade.')
  const existing=field.rows ?? []
  if(existing.some(r=>r.sexo==='A') && changes.length===1 && changes[0]?.sexo!=='A')
    throw Error('A faixa geral cobre ambos os sexos. Informe ambos ou use o editor detalhado.')
  const keep=changes.some(r=>r.sexo==='A')?[]:existing.filter(r=>r.sexo!=='A' && !changes.some(c=>c.sexo===r.sexo))
  return {origem:'personalizada',formato:'faixas',referencia:null,comentario:null,faixas:[...keep,...changes]}
}
export function findFields(text:string,fields:ChatField[]) {
  const term=normalized(text)
  const exact=fields.filter(field=>normalized(field.name)===term)
  if(exact.length) return exact
  const included=fields.filter(field=>normalized(field.name) && (' '+term+' ').includes(' '+normalized(field.name)+' '))
  const longest=Math.max(0,...included.map(f=>f.name.length))
  return included.filter(f=>f.name.length===longest)
}
export const newThread=():Thread=>({title:'Nova conversa',messages:[]})

export interface LinkedMove {
  summary:string
  apply:(action:'move'|'undo'|'redo')=>Promise<void>
}

export function localMove(text:string,fields:ChatField[],current?:ChatField) {
  const value=normalized(text.replace(/["“”]/g,''))
  const move=/^mova (.+?) (acima|abaixo) d[aoe] (.+)$/.exec(value)
  if(!move) return
  const exact=(name:string)=>fields.filter(field=>normalized(field.name)===name.replace(/^[oa] /,''))
  const origins=/^(ela|ele|essa medida)$/.test(move[1]!) && current?[current]:exact(move[1]!)
  const targets=exact(move[3]!)
  const target=targets[0]
  const item=origins[0]
  if(origins.length!==1 || targets.length!==1 || !item || !target?.sectionId || target.position==null || item.id===target.id)
    throw Error('Indique duas medidas distintas pelos nomes completos.')
  const position=target.position+Number(move[2]==='abaixo')-Number(item.sectionId===target.sectionId && item.position!<target.position)
  return {item,target,position,description:item.name+' '+move[2]+' de '+target.name+' em '+target.section}
}
