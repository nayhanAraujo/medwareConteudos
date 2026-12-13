import type { MrdDocument, MrdElement, MrdPage } from './mrdTypes.ts'
type RecordData = Record<string,any>
export const equal = (a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
export function remember(e:MrdElement, data:unknown,index:number) {
  return {...e,raw:{data,index,base:JSON.parse(JSON.stringify(e))}}
}
export function protection(pages:MrdPage[]) {
  return pages.map(p=>({number:p.number,keys:p.elements.filter(e=>e.kind==='other'||e.kind==='memo').map(e=>e.raw.index)}))
}
export function display(text:string,variable?:string) {
  const name=variable||text
  return /^VR_[\p{L}\d_]+$/iu.test(name) ? '<<'+name+'>>' : text
}
export function literal(value:string) {
  const name=/^<<(VR_[\p{L}\d_]+)>>$/iu.exec(value)?.[1]
  if (name) return name
  if (/<<|>>|[\r\n\0]/.test(value)) throw Error('Use uma variável por caixa ou célula, separada do texto fixo.')
  return value
}
export function content(e:MrdElement) {
  if (e.variable && e.text && e.text!=='<<'+e.variable+'>>' && e.text!==e.variable)
    throw Error('Confira o texto e a variável vinculada.')
  return literal(e.variable || e.text)
}
export function alignment(n:number):MrdElement['align'] {
  if (n>=9) return (['left','center','right'] as const)[n-9] ?? 'left'
  return (['left','right','center'] as const)[Math.floor((n%9)/3)] ?? 'left'
}
export function alignId(e:MrdElement,prior=1) {
  if (prior>=9) return e.align==='right'?11:e.align==='center'?10:9
  return Math.floor(prior/9)*9 + (e.align==='right'?3:e.align==='center'?6:0) + prior%3
}
export function fontChanged(e:MrdElement) {
  const keys = ['font','size','bold','italic','underline','color'] as const
  return keys.some(k=>e[k]!==e.raw?.base?.[k])
}
export function rgb(n:number) { return '#'+(n&0xffffff).toString(16).padStart(6,'0') }
export function dimensions(e:MrdElement) {
  return {x:e.x,y:e.y,largura:e.width,altura:e.height}
}

function style(o:RecordData) {
  const f=/^(.+?),\s*([\d.]+)pt/i.exec(o.fonte??'')
  return {font:f?.[1]||'Arial',size:Number(f?.[2]||10),bold:/Bold/i.test(o.fonte),italic:/Italic/i.test(o.fonte),
    underline:/Underline/i.test(o.fonte),color:rgb(o.corFonte??0),align:alignment(o.alinhamento??7)}
}
export function uxCellOrigin(e:MrdElement,row:number,col:number) {
  return e.grid?.origins[row]?.[col] ?? {row,col}
}
function readObject(o:RecordData,index:number) {
  const kind=o.tipo===1?'text':o.tipo===3?'table':o.tipo===5?'memo':'other'
  const e:MrdElement={kind,x:o.x,y:o.y,width:o.largura,height:o.altura,text:'',border:!!o.larguraBorda}
  if (kind==='text') Object.assign(e,style(o),{text:display(o.texto??'',o.variavel)})
  if (kind==='memo') {
    e.text='Laudo '+(o.laudoIndex||1)
    e.variable=o.variavel || 'VR_TEXTOLAUDO'
  }
  if (kind==='table') {
    const t=o.tabela
    if (!Array.isArray(t?.celula) || t.celula.length!==t.quantColunas || !t.quantLinhas ||
      t.celula.some((col:any[])=>!Array.isArray(col)||col.length!==t.quantLinhas)) throw Error('Tabela UX incompleta.')
    e.cells=Array.from({length:t.quantLinhas},(_,r)=>t.celula.map((col:any[])=>col[r]?.texto || display('',col[r]?.variavel)))
    e.border=t.corTabela!==-1
    e.widths=t.larguraColunas
    e.heights=t.alturaLinhas
    Object.assign(e,style(t.celula[0][0]??{}))
  }
  return remember(e,o,index)
}
export function parseUx(bytes:Uint8Array):MrdDocument {
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
  const root=JSON.parse(text.replace(/^\uFEFF/,''),(_,value)=>{
    if (typeof value==='number' && (!Number.isFinite(value)|| (Number.isInteger(value)&&!Number.isSafeInteger(value))))
      throw Error('Número fora da precisão suportada no JSON.')
    return value
  })
  if (!Array.isArray(root?.pagina)) throw Error('Esperado um MDocumento UX com páginas.')
  // Some UX exports pad the page array with unused standard-page slots.
  // They are not headers and must stay at their original array offsets.
  const reserved:{index:number;page:RecordData}[]=[]
  const pages:MrdPage[]=root.pagina.filter((p:RecordData,index:number)=>{
    if (p?.numero!==-100 || p.tipo!==1 || !Array.isArray(p.objetos) || p.objetos.length) return true
    reserved.push({index,page:p})
    return false
  }).map((p:RecordData)=>{
    if (!Array.isArray(p.objetos)||!Number.isInteger(p.numero)) throw Error('Página UX inválida.')
    return {number:p.numero,elements:p.objetos.map(readObject),raw:{...p,objetos:null}}
  })
  return {width:root.largura,height:root.altura,pages,raw:{target:'ux',original:text,reserved,root:{...root,pagina:null},protectedPages:protection(pages)}}
}
function font(e:MrdElement, prior?:string) {
  const flags=[e.bold&&'Bold',e.italic&&'Italic',/Strikeout/i.test(prior??'')&&'Strikeout',e.underline&&'Underline'].filter(Boolean)
  return {fonte:(e.font||'Arial')+', '+(e.size||10)+'pt'+(flags.length?', style='+flags.join(', '):''),corFonte:parseInt((e.color||'#000000').slice(1),16)|0xff000000}
}
function putText(o:RecordData,value:string) {
  o.variavel=value
  o.texto=/^VR_/i.test(value)?'':value
}
function writeObject(e:MrdElement,page:number) {
  const old:MrdElement|undefined=e.raw?.base
  const o:RecordData=e.raw ? {...e.raw.data} : {
    tipo:e.kind==='text'?1:e.kind==='table'?3:5,visivel:true,visivelOriginal:true,figura:'',
    corFundo:16777215,corBorda:0,larguraBorda:0,alinhamento:1,laudoIndex:0,laudoNumero:0,
    posLaudo:0,vazio:false,ajustado:false,passou:false,corFonte:0
  }
  if (old && equal(old,{...e,raw:undefined})) return o
  Object.assign(o,dimensions(e))
  if (e.kind!=='table' && old?.border!==e.border) o.larguraBorda=e.border?14:0
  if (e.kind==='memo' && !old) Object.assign(o,{laudoIndex:1,laudoNumero:1,variavel:'VR_TEXTOLAUDO',
    texto:'Laudo 1 ( Parte 1 da Pagina '+(page<=0?'Padrão':page)+')'})
  if (e.kind==='text'||e.kind==='memo') {
    if (e.kind==='text' && (!old||old.text!==e.text||old.variable!==e.variable)) putText(o,content(e))
    if (!old||fontChanged(e)) Object.assign(o,font(e,o.fonte))
    if (!old||old.align!==e.align) o.alinhamento=alignId(e,o.alinhamento)
  }
  if (e.kind==='table') {
    const t=o.tabela??{celulaChave:0,corTabela:0,autoAjusteColunas:false,autoAjusteLinhas:false}
    const cells=e.cells!
    if (old && !e.grid && (cells.length!==t.quantLinhas || cells[0]!.length!==t.quantColunas))
      throw Error('Use as ações de linha e coluna para editar a estrutura importada.')
    const celula=e.widths!.map((_,c)=>cells.map((row,r)=>{
      const origin=uxCellOrigin(e,r,c)
      const prior=t.celula?.[origin.col]?.[origin.row]
      const cell=origin.blank
        ? {fonte:prior?.fonte,corFonte:prior?.corFonte,corFundo:prior?.corFundo,alinhamento:prior?.alinhamento}
        : {...prior}
      if (!old || origin.blank || old.cells?.[origin.row]?.[origin.col]!==row[c]) putText(cell,literal(row[c]!))
      if (!old||fontChanged(e)) Object.assign(cell,font(e,cell.fonte))
      if (!old||old.align!==e.align) cell.alinhamento=alignId(e,cell.alinhamento)
      if (!prior) cell.corFundo=16777215
      return prior==null && old && !Object.keys(cell).some(k=>k!=='corFundo') ? prior : cell
    }))
    o.tabela={...t,celula,quantColunas:e.widths!.length,quantLinhas:cells.length,
      larguraColunas:e.widths,alturaLinhas:e.heights}
    if (e.grid?.key!==undefined) o.tabela.celulaChave=e.grid.key
    if (old?.border!==e.border) o.tabela.corTabela=e.border?0:-1
    if (!equal(old?.widths,e.widths)) o.tabela.autoAjusteColunas=false
    if (!equal(old?.heights,e.heights)) o.tabela.autoAjusteLinhas=false
  }
  return o
}
export function writeUx(doc:MrdDocument) {
  const page={largura:doc.width,altura:doc.height,margemSuperior:37.8,margemInferior:37.8,margemDireita:37.8,
    margemEsquerda:37.8,margemCabecalho:75.6,margemRodape:75.6,orientacao:1}
  const root=doc.raw?.root??{...page,nome:doc.raw?.name??'',autoAjustar:false,autoAjustarAutomatico:false,
    rtfTexto:[{texto:null,variavel:'LAUDODESCRITIVO',tamanho:0,pos:0}]}
  const pagina=doc.pages.map(p=>{
    const tipo=p.number===-100?2:p.number===-200?3:p.number<=0?4:1
    return {...(p.raw??{...(tipo===1||tipo===4?page:{}),tipo}),numero:p.number,objetos:p.elements.map(e=>writeObject(e,p.number))}
  })
  for (const slot of doc.raw?.reserved??[]) pagina.splice(slot.index,0,slot.page)
  const result={...root,largura:doc.width,altura:doc.height,pagina}
  const original=doc.raw?.original
  return new TextEncoder().encode(original && equal(JSON.parse(original.replace(/^\uFEFF/,'')),result)?original:JSON.stringify(result))
}
