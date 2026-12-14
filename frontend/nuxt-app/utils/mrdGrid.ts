import type { CSSProperties } from 'vue'
import type { MrdCellOrigin, MrdElement } from './mrdTypes.ts'
import { alignId, equal, rgb, uxCellOrigin } from './mrdUx.ts'

function uxObject(e:MrdElement) {
  const data=e.raw?.data
  return data && typeof data==='object' ? data : undefined
}

function visual(alignment:number, font:string|undefined, color:number|undefined, background:number|undefined):CSSProperties {
  const wrap=alignment>=9 && alignment<=11
  const horizontal=wrap ? ['left','center','right'][alignment-9] : ['left','right','center'][Math.floor(alignment/3)]
  const vertical=wrap ? 0 : alignment%3
  const [family='Tahoma',size='8pt']=(font ?? 'Tahoma, 8pt').split(',')
  return {
    display:'flex',
    alignItems:['flex-start','center','flex-end'][vertical],
    justifyContent:horizontal==='center'?'center':horizontal==='right'?'flex-end':'flex-start',
    textAlign:horizontal as CSSProperties['textAlign'],
    whiteSpace:wrap?'normal':'nowrap',
    fontFamily:family.replace(/['"]/g,'').trim(),
    fontSize:size.replace(/['"]/g,'').trim(),
    fontWeight:/Bold/i.test(font ?? '')?'bold':'normal',
    fontStyle:/Italic/i.test(font ?? '')?'italic':'normal',
    textDecoration:[/Underline/i.test(font ?? '')?'underline':'',/Strikeout/i.test(font ?? '')?'line-through':''].filter(Boolean).join(' ') || 'none',
    color:rgb(color??0),
    backgroundColor:background===undefined?undefined:rgb(background)
  }
}
function editedStyle(e:MrdElement,base:CSSProperties):CSSProperties {
  const old=e.raw?.base as MrdElement|undefined
  const changed=(key:keyof MrdElement)=>e[key]!==old?.[key]
  return {
    ...base,
    fontFamily:changed('font')?e.font:base.fontFamily,
    fontSize:changed('size')&&e.size?e.size+'pt':base.fontSize,
    fontWeight:changed('bold')?(e.bold?'bold':'normal'):base.fontWeight,
    fontStyle:changed('italic')?(e.italic?'italic':'normal'):base.fontStyle,
    textDecoration:changed('underline')?[e.underline?'underline':'',base.textDecoration?.toString().includes('line-through')?'line-through':''].filter(Boolean).join(' ') || 'none':base.textDecoration,
    color:changed('color')?e.color:base.color
  }
}
export function elementStyle(e:MrdElement):CSSProperties {
  const raw=uxObject(e)
  const old=e.raw?.base as MrdElement|undefined
  const align=(!raw || e.align!==old?.align)?alignId(e,raw?.alinhamento??1):raw.alinhamento??7
  const styles=editedStyle(e,visual(align,raw?.fonte,raw?.corFonte,raw?.corFundo))
  const border=e.kind!=='table' && e.border!==old?.border ? (e.border?1:0) : Math.trunc((raw?.larguraBorda??0)/14)
  return {...styles,border:border>0?border+'px solid '+rgb(raw?.corBorda??0):undefined,
    boxSizing:'border-box',...(e.kind==='memo'?{whiteSpace:'pre-wrap'}:{})}
}

export function cellStyle(e:MrdElement,row:number,col:number):CSSProperties {
  const table=uxObject(e)?.tabela
  const origin=uxCellOrigin(e,row,col)
  const raw=table?.celula?.[origin.col]?.[origin.row]
  const old=e.raw?.base as MrdElement|undefined
  const align=(!raw || e.align!==old?.align)?alignId(e,raw?.alinhamento??1):raw.alinhamento??1
  const border=table && e.border===old?.border ? table.corTabela : e.border?0:-1
  return {...editedStyle(e,visual(align,raw?.fonte,raw?.corFonte,raw?.corFundo)),
    border:border===-1?undefined:'1px solid '+rgb(border??0),boxSizing:'border-box',overflow:'hidden',minWidth:0,minHeight:0}
}

function trackSizes(e:MrdElement,axis:'row'|'col'):number[] {
  const rows=axis==='row'
  const count=(rows?e.cells?.length:e.cells?.[0]?.length)??0
  if (!count) return []
  const size=rows?e.height:e.width
  const values=rows?e.heights:e.widths
  const original=rows?e.raw?.base?.heights:e.raw?.base?.widths
  const table=uxObject(e)?.tabela
  const auto=rows?table?.autoAjusteLinhas:table?.autoAjusteColunas
  if (auto && equal(values,original)) {
    const border=Math.max(0,Math.trunc((uxObject(e)?.larguraBorda??0)/14))
    return Array<number>(count).fill(Math.max(0,size-border*2)/count)
  }
  if (values?.length!==count || values.some(n=>!Number.isFinite(n)||n<=0))
    return Array<number>(count).fill(size/count)
  const tracks=[...values]
  if (!rows) tracks[count-1]=size-tracks.slice(0,-1).reduce((sum,n)=>sum+n,0)
  return tracks.every(n=>n>0)?tracks:Array<number>(count).fill(size/count)
}
export const gridWidths=(e:MrdElement):number[]=>trackSizes(e,'col')
export const gridHeights=(e:MrdElement):number[]=>trackSizes(e,'row')

type GridAction='before'|'after'|'duplicate'|'remove'|'up'|'down'|'reorder'
export function changeGrid(e:MrdElement,axis:'row'|'col',action:GridAction,pos:number,destination?:number):void {
  if (e.kind!=='table'||!e.cells?.length||!e.cells[0]?.length) throw Error('Selecione uma tabela válida.')
  const table=uxObject(e)?.tabela
  if (e.raw && !table) throw Error('A estrutura de tabelas Flex importadas é protegida.')
  const rows=axis==='row'
  const count=rows?e.cells.length:e.cells[0].length
  const inserts=action==='before'||action==='after'||action==='duplicate'
  if (!Number.isInteger(pos)||pos<0||pos>=count) throw Error('Selecione uma linha ou coluna válida.')
  if (inserts && count>=100) throw Error('A tabela aceita até 100 linhas e 100 colunas.')
  if (action==='remove' && count===1) throw Error('Mantenha pelo menos uma linha e uma coluna.')
  const entries=trackSizes(e,axis).map((size,index)=>({size,index,blank:false,inserted:false}))
  const selected=entries[pos]!
  if (inserts) entries.splice(action==='before'?pos:pos+1,0,{...selected,blank:action!=='duplicate',inserted:true})
  else if (action==='remove') entries.splice(pos,1)
  else {
    const dest=action==='reorder'?destination!:pos+(action==='up'?-1:1)
    if (!Number.isInteger(dest) || dest<0 || dest>=count || dest===pos) return
    entries.splice(pos,1)
    entries.splice(dest,0,selected)
  }

  const total=rows?e.height:e.width
  const sum=entries.reduce((acc,entry)=>acc+entry.size,0)
  const sizes=entries.map(entry=>entry.size*total/sum)
  sizes[sizes.length-1]=total-sizes.slice(0,-1).reduce((acc,size)=>acc+size,0)
  if (sizes.some(size=>!Number.isFinite(size)||size<=0)) throw Error('Dimensões inválidas para as células.')
  const cells=e.cells
  const map=<T>(cell:(row:number,col:number,blank:boolean)=>T):T[][]=>rows
    ? entries.map(entry=>cells[entry.index]!.map((_,col)=>cell(entry.index,col,entry.blank)))
    : cells.map((_,row)=>entries.map(entry=>cell(row,entry.index,entry.blank)))
  if (table) {
    const origins=map<MrdCellOrigin>((r,c,blank)=>({...uxCellOrigin(e,r,c),...(blank?{blank:true}:{})}))
    let key=e.grid?.key??table.celulaChave
    const keyIndex=Number(key)-1
    if (!rows && Number.isInteger(keyIndex) && keyIndex>=0 && keyIndex<count) {
      const next=entries.findIndex(entry=>entry.index===keyIndex&&!entry.inserted)
      if (next<0) throw Error('Esta coluna é a chave da tabela e precisa ser preservada.')
      key=typeof key==='string' ? String(next+1) : next+1
    }
    e.grid={origins,key}
  }
  e.cells=map((r,c,blank)=>blank?'':cells[r]![c]!)
  if (rows) e.heights=sizes
  else e.widths=sizes
}
