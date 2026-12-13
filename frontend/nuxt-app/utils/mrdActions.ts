
export function printBounds(doc:MrdDocument, p:MrdPage) {
  const raw=doc.raw
  // Cabeçalho e rodapé compartilhados têm margens zeradas no JSON.
  const paper = p.number <= -100 ? doc.pages.find(page => page.number === 1) : p
  function length(legacy:string, ux:string, fallback:number) {
    const s=raw?.prefix?.match(new RegExp('^\\s*'+legacy+'\\s*=\\s*([\\d,.]+)','m'))?.[1]
    return s ? Number(s.replace(',','.'))/15 : paper?.raw?.[ux] ?? raw?.root?.[ux] ?? fallback
  }
  const left=length('MargemEsquerda','margemEsquerda',37.8)
  const right=doc.width-length('MargemDireita','margemDireita',37.8)
  const top=length('MargemSuperior','margemSuperior',37.8)
  const bottom=doc.height-length('MargemInferior','margemInferior',37.8)
  const header=length('Cabecalho','margemCabecalho',75.6)
  const footer=length('Rodape','margemRodape',75.6)
  return {left,right,top:p.number===-100?top:p.number===-200?bottom-footer:top+header,
    bottom:p.number===-100?top+header:p.number===-200?bottom:bottom-footer}
}

export function placeElement(doc:MrdDocument,p:MrdPage,e:MrdElement) {
  const bounds=printBounds(doc,p)
  const memo=p.elements.find(v=>v.kind==='memo')
  const step=e.height+6
  e.width=Math.min(e.width,bounds.right-bounds.left)
  e.x=bounds.left
  e.y=bounds.top
  for(const old of [...p.elements].sort((a,b)=>a.y-b.y)) {
    if (old===memo || e.y>=old.y+old.height || e.y+e.height<=old.y) continue
    e.y=old.y+old.height+6
  }
  if (e.y+e.height>bounds.bottom+.1) throw Error('Sem espaço nesta região. Reduza ou mova os elementos.')
  if(memo && e.y+e.height>memo.y && e.y<memo.y+memo.height) {
    const offset=e.y+step-memo.y
    if(memo.height-offset<50) throw Error('Falta espaço acima do corpo do laudo.')
    memo.height-=offset
    memo.y+=offset
  }
  p.elements.push(e)
}

export function layoutIssues(doc:MrdDocument) {
  const issues:string[]=[]
  for(const p of doc.pages){
    const b=printBounds(doc,p)
    for(const e of p.elements) {
      const old=e.raw?.base
      if(old && e.x===old.x && e.y===old.y && e.width===old.width && e.height===old.height) continue
      if (e.x<b.left-.1 || e.y<b.top-.1 || e.x+e.width>b.right+.1 || e.y+e.height>b.bottom+.1) {
        issues.push(pageLabel(p.number)+' — elemento fora das margens de impressão.')
        break
      }
    }
  }
  return issues
}

import type { MrdDocument, MrdElement, MrdField, MrdPage, MrdSource } from './mrdTypes.ts'
export const cloneMrd = <T>(value: T): T => JSON.parse(JSON.stringify(value))
export const marker = (name: string) => '<<' + name + '>>'
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
const token = /<<([^<>\r\n]+)>>/g
export function references(e: MrdElement) {
  const names = [e.variable || '']
  for (const text of [e.text, ...(e.cells?.flat() || [])]) {
    for (const match of text.matchAll(token)) names.push(match[1]!.trim())
  }
  return names.filter(Boolean).map(fold)
}
export function unknownMrd(doc: MrdDocument, source: MrdSource) {
  const known = new Set(['VR_TEXTOLAUDO', ...source.fields.map(f => fold(f.name))])
  return [...new Set(doc.pages.flatMap(p => p.elements.flatMap(references)))].filter(n => !known.has(n))
}
export function repeatedDoctor(doc:MrdDocument, source:MrdSource) {
  if (!source.fields.some(f=>f.inBody && fold(f.name)==='VR_MEDICO')) return []
  const page=doc.pages.find(p=>p.number===1)
  if (!page?.elements.some(e=>e.kind==='memo' && e.variable==='VR_TEXTOLAUDO')) return []
  return page.elements.filter(e=>e.kind==='text' && /^(?:<<VR_MEDICO>>|VR_MEDICO)$/i.test(e.text.trim()))
}

export function paginatePreview(lines:string[], first:number, continuation:number) {
  const chunks:string[]=[]
  // Mantenha nome, CRM e eventual linha de assinatura com o último trecho descritivo.
  let end=lines.length
  while (end && !lines[end-1]!.trim()) end--
  let keepFrom=lines.length
  if (end>=2 && /^\s*CRM\b/i.test(lines[end-1]!)) {
    let start=end-2
    while (start>0 && !lines[start]!.trim()) start--
    while (start>0 && /^(?:[_-]{3,}|\[Assinatura\])?$/i.test(lines[start-1]!.trim())) start--
    keepFrom=Math.max(0,start-2)
    if (end-keepFrom>continuation) keepFrom=Math.max(0,end-continuation)
  }
  for (let i=0;i<Math.max(1,end) && chunks.length<50;) {
    let stop=i+(i===0 ? first : continuation)
    if (stop<end && stop>keepFrom && keepFrom>i) stop=keepFrom
    chunks.push(lines.slice(i,stop).join('\n'))
    i=stop
  }
  return chunks
}

export function sampleText(text: string, fields: MrdField[]) {
  const byName = new Map(fields.map(f => [fold(f.name), f]))
  return text.replace(token, (_, key: string) => {
    const f = byName.get(fold(key.trim()))
    if (!f) return '[' + key + ']'
    if (f.name === 'VR_IDADEPACIENTE') return '48 anos'
    if (f.name === 'VR_SEXO') return 'F'
    if (f.name === 'VR_NUMEROEXECUCAO') return '000123'
    if (f.name === 'VR_DATANASC') return '01/01/1978'
    if (f.measure) return '12,5'
    if (/DATA/.test(fold(key))) return '01/01/2026'
    if (/ASSINATURA/.test(fold(key))) return '[Assinatura]'
    if (/CRM/.test(fold(key))) return '00000'
    if (/MEDICOSOLICITANTE/.test(fold(key))) return 'Dr. Bruno Exemplo'
    if (/MEDICO/.test(fold(key))) return 'Dra. Ana Exemplo'
    if (/PACIENTE/.test(fold(key))) return 'Paciente Exemplo'
    return f.label + ' (exemplo)'
  })
}
export function textElement(text: string, x: number, y: number, width: number): MrdElement {
  return { kind:'text', x, y, width, height:26, text, font:'Arial', size:10, color:'#000000', align:'left' }
}
export function tableElement(rows: string[][], x: number, y: number, width: number): MrdElement {
  const count = rows[0]?.length || 0
  if (!count || rows.some(r => r.length !== count)) throw Error('Revise as colunas da tabela.')
  const widths = count === 3 ? [Math.floor(width * .48), Math.floor(width * .36)] : Array(count - 1).fill(Math.floor(width / count))
  widths.push(width - widths.reduce((a, b) => a + b, 0))
  return { ...textElement('', x, y, width), kind:'table', cells:rows, widths, heights:rows.map(() => 27), height:rows.length * 27, border:true }
}

// Only propose measures that are absent from both the model body and the report.
export function suggestMeasures(doc: MrdDocument, source: MrdSource) {
  const seen = new Set(doc.pages.flatMap(p => p.elements.flatMap(references)))
  return source.fields.filter(f => {
    const name = fold(f.name)
    if (!f.measure || f.inBody || seen.has(name)) return false
    seen.add(name)
    return true
  })
}
export function measureProposal(doc:MrdDocument,page: MrdPage, fields: MrdField[]) {
  if(!fields.length) throw Error('Escolha pelo menos uma medida.')
  const b=printBounds(doc,page)
  const table = tableElement([['Medida','Resultado','Unidade'], ...fields.map(f => [f.label,marker(f.name),f.unit || ''])],b.left,b.top,b.right-b.left)
  placeElement(doc,page,table)
}

export function fitTable(e: MrdElement) {
  if (!e.cells?.length) return
  const fit = (prev: number[] | undefined, count: number, size: number) => {
    const values = Array.from({ length:count }, (_,i) => prev?.[i] || size / count)
    const total = values.reduce((a,b) => a+b,0)
    const scaled = values.map(v => Math.round(v * size / total * 100) / 100)
    scaled[count-1] = Number((size - scaled.slice(0,-1).reduce((a,b) => a+b,0)).toFixed(2))
    return scaled
  }
  e.widths = fit(e.widths, e.cells[0]!.length, e.width)
  e.heights = fit(e.heights, e.cells.length, e.height)
}
export function pageLabel(n: number) {
  return n === -100 ? 'Cabeçalho' : n === -200 ? 'Rodapé' : n <= 0 ? 'Padrão ' + Math.abs(n) : 'Página ' + n
}
export function downloadName(name: string, target: MrdSource['target']) {
  return (name.replace(/\.(dll|json|mrd|txt)$/i,'').replace(/[\\/:*?"<>|\x00-\x1f]/g,'-').trim() || 'Laudo') + (target === 'ux' ? '.json' : '.mrd')
}

export type PrintSuggestion =
  | { action:'insert'; label:string; field:MrdField; page:number }
  | { action:'table'|'audit'|'info'; label:string }

export function proposePrint(request:string, doc:MrdDocument, source:MrdSource, current:MrdPage): PrintSuggestion {
  const text=fold(request)
  const info=(label:string):PrintSuggestion=>({action:'info',label})
  if (/\b(VERIFIQUE|REVISAR|REVISE|VERIFICAR|VALIDAR|VALIDE)\b/.test(text)) {
    const missing=unknownMrd(doc,source)
    return {action:'audit',label:missing.length?'Confira os vínculos de '+missing.join(', '):'Todas as variáveis do impresso estão no catálogo deste modelo.'}
  }
  if (!/\b(ADICIONE|INCLUA|INSIRA|COLOQUE|GERE|CRIAR|CRIE|ADICIONAR|INSERIR)\b/.test(text) || /\b(NAO|REMOVA|EXCLUA|APAGUE)\b/.test(text))
    return info('Peça uma tabela de medidas, uma variável, o nome do paciente ou uma revisão dos vínculos.')
  if (/TABELA|MEDIDAS/.test(text)) return suggestMeasures(doc,source).length
    ? {action:'table',label:'Selecione as medidas para a tabela.'} : info('Sem novas medidas disponíveis para a tabela.')
  const explicit=text.match(/\bVR_[A-Z0-9_]+\b/g)
  const names=explicit || (/ASSINATURA/.test(text)?['VR_ASSINATURA']: /NOME (DO |DA )?PACIENTE/.test(text)?['VR_NOMEPACIENTE','VR_PACIENTE']:[])
  if (explicit && explicit.length!==1) return info('Solicite uma variável por vez.')
  const field=names.map(n=>source.fields.find(f=>f.name===n)).find(Boolean)
  if (!field || field.name==='VR_TEXTOLAUDO') return info('Confira a variável no catálogo deste destino.')
  if (field.inBody || doc.pages.some(p=>p.elements.some(e=>references(e).includes(field.name)))) return info('A variável '+field.name+' já aparece no texto ou no impresso.')
  const number=/CABECALHO/.test(text)?-100:/RODAPE/.test(text)?-200:current.number
  const page=doc.pages.findIndex(p=>p.number===number)
  if(page<0) return info('A região solicitada não existe no impresso.')
  return {action:'insert',label:'Inserir '+field.name+' em '+pageLabel(number)+'.',field,page}
}
