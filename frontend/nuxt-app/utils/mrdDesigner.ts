import type { MrdDocument, MrdElement, MrdPage } from './mrdTypes.ts'
import { alignment, alignId, content, display, equal, fontChanged, literal, protection, remember, rgb } from './mrdUx.ts'

const header='Medware Designer Report 1.0'
const nl='\r\n'
const bar='---------------------------------------------'
const titles=['Texto','Memo','Retangulo','Imagem','Tabela']
const prop=(name:string)=>new RegExp('^([ \\t]*'+name+'[ \\t]*=[ \\t]*)([^\\r\\n]*)','m')
const get=(s:string,k:string)=>prop(k).exec(s)?.[2]?.trim()??''
const number=(s:string)=>Number(s.replace(',','.'))
const px=(s:string,k:string)=>number(get(s,k))/15
const twips=(v:number)=>String(Number((v*15).toFixed(7))).replace('.',',')
const idx=(c:number,r:number)=>String(c).padStart(2,'0')+String(r).padStart(2,'0')
const fontLine=/^([ \t]*Fonte\s*=[ \t]*\r?\n)([^\r\n]*)/m
const objectType=(s:string)=>/^CRIAR OBJETO (\S+)/.exec(s)?.[1]??''
function asBytes(text:string) {
  if (/[^\x00-\xff]/.test(text)) throw Error('O texto contém caracteres sem representação em ISO-8859-1.')
  return Uint8Array.from(text,ch=>ch.charCodeAt(0))
}
function parseFont(s:string) {
  const a=s.replace(/["#]/g,'').split(',')
  const col=Number(a[6]||0)
  return {font:a[0]||'Arial',size:Number(a[1]||10),bold:a[2]==='TRUE',italic:a[3]==='TRUE',underline:a[5]==='TRUE',
    color:col<0?'#000000':rgb(((col&255)<<16)|(col&65280)|((col>>16)&255))}
}
function writeFont(e:MrdElement, prior='') {
  const flags=(b?:boolean)=>b?'#TRUE#':'#FALSE#'
  const n=parseInt((e.color||'#000000').slice(1),16)
  const a=prior.split(',')
  const color=a[6] && e.color===e.raw?.base.color ? a[6] : ((n&255)<<16)|(n&65280)|(n>>16)
  return ['"'+(e.font||'Arial')+'"',e.size||10,flags(e.bold),flags(e.italic),a[4]||flags(),flags(e.underline),color].join(',')
}
function parseObject(s:string,index:number) {
  const type=objectType(s)
  const kind=type==='Texto'?'text':type==='Memo'?'memo':type==='Tabela'?'table':'other'
  const e:MrdElement={kind,x:px(s,'PosicaoX'),y:px(s,'PosicaoY'),width:px(s,'Largura'),height:px(s,'Altura'),
    text:'',border:!!number(get(s,'LarguraBorda'))}
  if (kind==='text'||kind==='memo') {
    e.text=display(get(s,'Texto'))
    if (kind==='memo') {
      const m=/^\s*Texto\s*=[ \t]*\r?\n([\s\S]*?)^%FimTexto%/m.exec(s)
      if (!m) throw Error('Memo sem fechamento %FimTexto%.')
      e.text=m[1]!.replace(/^%InicioTexto%\r?\n/,'').trim()
      if (/^Laudo\s/i.test(e.text)) e.variable='VR_TEXTOLAUDO'
    }
    Object.assign(e,parseFont(fontLine.exec(s)?.[2]??''),{align:alignment(Number(get(s,'Alinhamento')||7))})
  }
  if (kind==='table') {
    e.border=get(s,'CorTabela')!=='-1'
    const cols=number(get(s,'QuantidadeColunas')),rows=number(get(s,'QuantidadeLinhas'))
    if (![cols,rows].every(v=>Number.isInteger(v)&&v>0&&v<=100)) throw Error('Dimensões da tabela MRD inválidas.')
    e.cells=Array.from({length:rows},()=>Array<string>(cols).fill(''))
    e.widths=Array(cols).fill(e.width/cols)
    e.heights=Array(rows).fill(e.height/rows)
    Object.assign(e,parseFont(/CelulaFonte 0000[ \t]*\r?\n([^\r\n]+)/.exec(s)?.[1]??''))
    e.align=alignment(Number(/CelulaAlinhamento 0000 (\d+)/.exec(s)?.[1]??1))
    for (const m of s.matchAll(/^[ \t]*(CelulaTexto|LarguraColuna|AlturaLinha) (\d\d)(\d\d) ([^\r\n]*)/gm)) {
      const c=Number(m[2]),r=Number(m[3]),value=m[4]!
      if (r>=rows||c>=cols) throw Error('Índice de célula fora da tabela.')
      if (m[1]==='CelulaTexto') e.cells[r]![c]=display(value)
      else if (number(value)>0) {
        if (m[1]==='AlturaLinha') e.heights![r]=number(value)/15
        else e.widths![c]=number(value)/15
      }
    }
  }
  return remember(e,s,index)
}

export function parseDesigner(bytes:Uint8Array):MrdDocument {
  let text=''
  for (let i=0;i<bytes.length;i+=8192) text+=String.fromCharCode(...bytes.subarray(i,i+8192))
  if (!text.startsWith(header+nl) || !/^\s*DOCUMENTO\s*$/m.test(text)) throw Error('Esperado um Medware Designer Report 1.0 com linhas CRLF.')
  const pages:MrdPage[]=[]
  const starts=[...text.matchAll(/^[ \t]*(Cabecalho|Rodape|Pag-?\d+)[ \t]*\r\n\{-+/gm)]
  const prefix=text.slice(0,starts[0]?.index)
  for (const [i,m] of starts.entries()) {
    const number=m[1]==='Cabecalho'?-100:m[1]==='Rodape'?-200:Number(m[1]!.slice(3))
    const block=text.slice(m.index,starts[i+1]?.index)
    let end=block.search(/^}-+/m)
    if (end<0) {
      // Algumas matrizes 1.0 terminam após a geometria do último objeto.
      const lastObject=block.lastIndexOf(nl+'CRIAR OBJETO ')
      const tail=block.slice(lastObject)
      const geometry=['PosicaoX','PosicaoY','Largura','Altura']
      const complete=geometry.every(key=>/^-?\d+(?:,\d+)?$/.test(get(tail,key)))
      const finished=/\r\n[ \t]*(?:Altura = \d+(?:,\d+)?|Complemento (?:Memo|Texto) \d+)(?:\r\n)+$/.test(tail)
      if (i!==starts.length-1 || number<=0 || lastObject<0 || !complete || !finished)
        throw Error('Página sem fechamento no MRD.')
      end=block.length
    }
    const parts=block.slice(0,end).split(/(?=^CRIAR OBJETO )/m)
    const start=parts.shift()!
    const elements=parts.map(parseObject)
    pages.push({number,elements,raw:{start,end:block.slice(end),types:parts.map(objectType)}})
  }
  return {width:px(prefix,'Largura'),height:px(prefix,'Altura'),pages,raw:{target:'flex',prefix,protectedPages:protection(pages)}}
}

function documentHeader(doc:MrdDocument) {
  return [header,'                  DOCUMENTO','{'+bar,
    '    Sistema = MEDWARE Sistemas Médicos','    Autor = ','    NomeRelatorio = ','    Empresa = ','    Comentario = ',
    '    Largura = '+twips(doc.width),'    Altura = '+twips(doc.height),
    '    MargemSuperior = 567','    MargemInferior = 567','    MargemDireita = 567','    MargemEsquerda = 567',
    '    Cabecalho = 1134','    Rodape = 1134','    Proporcao = 1','    TotalFolhas = '+doc.pages.filter(p=>p.number>0).length,
    '    Nomepapel = A4','    Orientacao = 1','    Imagem Dimensionada = 0','    Imagem = ',
    '    QuantidadePagPadrao = 1','    AutoAjustar = 0','    DefinicaoPagPadrao = 1,0,1,-1,',
    '    DefinicaoPagPadraoContinuacao = 1,0,1','}'+bar,''].join(nl)
}
function set(s:string,k:string,value:string) {
  if (prop(k).test(s)) return s.replace(prop(k),(_,before)=>before+value)
  const line='    '+k+' = '+value+nl
  const i=s.search(/^[ \t]*(?:Complemento |Constroi )/m)
  return i<0?s+line:s.slice(0,i)+line+s.slice(i)
}
function tableData(e:MrdElement,s:string) {
  const old:MrdElement|undefined=e.raw?.base
  const rows=e.cells!,cols=rows[0]!.length
  if (old && (rows.length!==old.cells!.length || cols!==old.cells![0]!.length))
    throw Error('Para alterar a estrutura de uma tabela importada, crie outra tabela.')
  if (!old) s+='    Constroi ;'+nl+'    Repintar ;'+nl
  const extra:string[]=[]
  const put=(k:string,key:string,v:string)=>{
    const value=(k==='CelulaFonte'?nl:'')+v
    if (!old) {
      extra.push('        '+k+' '+key+' '+value+nl)
      return
    }
    const re=new RegExp('^([ \\t]*'+k+' '+key+' )'+(k==='CelulaFonte'?'[ \\t]*\\r\\n':'')+'[^\\r\\n]*','m')
    if (re.test(s)) s=s.replace(re,(_,before)=>before+value)
    else {
      const at=s.search(/^[ \t]*Repintar /m)
      if (at<0) throw Error('Tabela sem Repintar. Não foi possível incluir a célula.')
      s=s.slice(0,at)+'        '+k+' '+key+' '+value+nl+s.slice(at)
    }
  }
  if (!equal(old?.widths,e.widths)) {
    s=set(s,'AutoAjusteColuna','0')
    e.widths!.forEach((w,c)=>put('LarguraColuna',idx(c,0),twips(w)))
  }
  if (!equal(old?.heights,e.heights)) {
    s=set(s,'AutoAjusteLinha','0')
    e.heights!.forEach((h,r)=>put('AlturaLinha',idx(0,r),twips(h)))
  }
  rows.forEach((row,r)=>row.forEach((value,c)=>{
    const key=idx(c,r)
    if (value!==old?.cells?.[r]?.[c]) put('CelulaTexto',key,literal(value))
    if (!old||e.align!==old.align) put('CelulaAlinhamento',key,String(alignId(e)))
    if (!old||fontChanged(e)) put('CelulaFonte',key,writeFont(e))
  }))
  return old ? s : s.replace('    Repintar ;',()=>extra.join('')+'    Repintar ;')
}
function objectBlock(e:MrdElement,page:number):string {
  const old:MrdElement|undefined=e.raw?.base
  let s:string=e.raw?.data??''
  if (old && equal(old,{...e,raw:undefined})) return s
  if (!old) {
    const type=e.kind==='text'?'Texto':e.kind==='memo'?'Memo':'Tabela'
    s='CRIAR OBJETO '+type+nl
    if (e.kind==='table') s+=['    CorTabela = 0','    Complemento Memo 010',
      '    QuantidadeColunas = '+e.widths!.length,'    QuantidadeLinhas = '+e.heights!.length,''].join(nl)
    else {
      s+='    Texto = '+(e.kind==='memo'?nl+'Laudo 1 ( Parte 1 da Pagina '+(page<=0?'Padrão':page)+')'+nl+'%FimTexto%':content(e))+nl
      s+='    Fonte = '+nl+writeFont(e)+nl
      s+=e.kind==='memo'?'    LaudoIndex = 1'+nl+'    LaudoNumero = 1'+nl+'    Complemento Memo 011010'+nl:'    Complemento Texto 0101101'+nl
    }
  } else {
    if (e.kind==='text'&&(old.text!==e.text||old.variable!==e.variable)) s=set(s,'Texto',content(e))
    if (e.kind!=='table' && fontChanged(e)) {
      if (!fontLine.test(s)) throw Error('Fonte em formato desconhecido.')
      s=s.replace(fontLine,(_,start,prior)=>start+writeFont(e,prior))
    }
  }
  if (!old||e.border!==old.border) s=set(s,'LarguraBorda',e.border?'14':'0')
  if (e.kind==='table' && old?.border!==e.border) s=set(s,'CorTabela',e.border?'0':'-1')
  if (e.kind!=='table' && (!old||e.align!==old.align)) s=set(s,'Alinhamento',String(alignId(e,Number(get(s,'Alinhamento')||1))))
  for (const [k,field] of [['PosicaoX','x'],['PosicaoY','y'],['Largura','width'],['Altura','height']] as const)
    if (old?.[field]!==e[field]) s=set(s,k,twips(e[field]))
  return e.kind==='table'?tableData(e,s):s
}
export function writeDesigner(doc:MrdDocument) {
  let result=doc.raw?.prefix??documentHeader(doc)
  if (doc.raw?.prefix && (doc.width!==px(result,'Largura')||doc.height!==px(result,'Altura')))
    throw Error('Preserve as dimensões originais do papel.')
  for (const p of doc.pages) {
    const name=p.number===-100?'Cabecalho':p.number===-200?'Rodape':'Pag'+p.number
    const blocks=p.elements.map(e=>objectBlock(e,p.number))
    const types=blocks.map(objectType)
    let start=p.raw?.start??['                  '+name,'{'+bar,'    QuantObjetos = ','    ChavePagina = 1',''].join(nl)
    if (!equal(types,p.raw?.types)) {
      if (types.some(t=>!titles.includes(t))) throw Error('A página contém tipos sem contador conhecido.')
      const counts=titles.map(t=>types.filter(v=>v===t).length)
      if (counts.some(n=>n>999)) throw Error('Quantidade de objetos acima do limite do Designer.')
      start=set(start,'QuantObjetos',counts.map(n=>String(n).padStart(3,'0')).join(''))
    }
    const end=p.raw?.end==='' && !equal(types,p.raw.types) ? undefined : p.raw?.end
    result+=start+blocks.join('')+(end??'}'+bar+nl)
  }
  return asBytes(result)
}
