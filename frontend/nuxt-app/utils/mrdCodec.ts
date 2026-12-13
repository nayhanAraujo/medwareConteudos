import type { MrdDocument, MrdElement, MrdSource, MrdTarget } from './mrdTypes.ts'
import { parseDesigner, writeDesigner } from './mrdDesigner.ts'
import { parseUx, writeUx } from './mrdUx.ts'

const paper = { width:793.8, height:1122.6640625 }
export function createMrd(source:MrdSource):MrdDocument {
  return { ...paper, pages:[-100,-200,0,1].map(number=>({
    number, elements:number < 0 ? [] : [{
      kind:'memo', x:37.8, y:113.4, width:718.2, height:895.8,
      text:'Laudo 1', variable:'VR_TEXTOLAUDO', font:'Arial',size:10
    }]
  })), raw:{target:source.target,name:source.name} }
}

export function readMrd(bytes:Uint8Array,target:MrdTarget):MrdDocument {
  if (!bytes.length || bytes.length > 20*1024*1024) throw Error('Selecione um relatório de até 20 MB.')
  const doc = target==='ux' ? parseUx(bytes) : parseDesigner(bytes)
  if (!doc.pages.some(p=>p.number>0) || ![doc.width,doc.height].every(n=>Number.isFinite(n)&&n>0))
    throw Error('Documento sem página de impressão ou com dimensões inválidas.')
  return doc
}

function serialize(doc:MrdDocument,target:MrdTarget) {
  if (doc.raw?.target && doc.raw.target!==target) throw Error('A matriz pertence a outro formato. Crie uma matriz no destino correto.')
  if (![doc.width,doc.height].every(v=>Number.isFinite(v)&&v>0) || !doc.pages.some(p=>p.number>0))
    throw Error('Confira o tamanho do papel e as páginas.')
  const ids=new Set<number>()
  if (!doc.raw?.protectedPages) {
    // Positive pages start at PosLaudo. Page zero resumes the same RTF
    // cursor on overflow, so a second explicit copy would restart the body.
    for (const number of [1,0]) {
      const bodies=doc.pages.find(p=>p.number===number)?.elements.filter(e=>e.kind==='memo')
      if (bodies?.length!==1) throw Error('Mantenha um corpo Laudo 1 na página '+(number?'1.':'padrão de continuação.'))
    }
    if (doc.pages.some(p=>p.number!==0 && p.number!==1 && p.elements.some(e=>e.kind==='memo')))
      throw Error('O corpo Laudo 1 continua automaticamente pela página padrão.')
  }
  for (const p of doc.pages) {
    if (!Number.isInteger(p.number)||ids.has(p.number)) throw Error('Número de página inválido ou repetido.')
    ids.add(p.number)
    for (const e of p.elements) {
      const old:MrdElement|undefined=e.raw?.base
      if (old && JSON.stringify(old)===JSON.stringify({...e,raw:undefined})) continue
      if (e.kind==='other' || (old && e.kind!==old.kind)) throw Error('O tipo deste objeto é protegido.')
      if (![e.x,e.y,e.width,e.height].every(Number.isFinite) || e.width<=0 || e.height<=0 ||
          e.x<0 || e.y<0 || e.x+e.width>doc.width+.1 || e.y+e.height>doc.height+.1)
        throw Error('Confira os limites do objeto na página '+p.number+'.')
      if (e.size!==undefined && (!Number.isFinite(e.size)||e.size<=0) || e.font && /[",#\r\n]/.test(e.font) ||
          e.color && !/^#[a-f0-9]{6}$/i.test(e.color)) throw Error('Fonte, tamanho ou cor inválidos.')
      if (e.kind==='memo') {
        if (e.text!==(old?.text??'Laudo 1') || e.variable!==(old?.variable??'VR_TEXTOLAUDO'))
          throw Error('Preserve o vínculo do corpo do laudo.')
      } else if (e.kind==='table') {
        const n=e.cells?.[0]?.length
        if (!n || !e.cells || e.cells.some(row=>row.length!==n) || n>100 || e.cells.length>100 ||
            e.widths?.length!==n || e.heights?.length!==e.cells.length ||
            [...e.widths,...e.heights].some(v=>!Number.isFinite(v)||v<=0))
          throw Error('Revise as linhas, colunas e dimensões da tabela.')
        if (e.grid && (target!=='ux' || !old?.cells ||
            e.grid.origins.length!==e.cells.length ||
            e.grid.origins.some(row=>row.length!==n || row.some(origin=>
              !Number.isInteger(origin.row) || !Number.isInteger(origin.col) ||
              old.cells?.[origin.row]?.[origin.col]===undefined))))
          throw Error('As origens das células da tabela são inválidas.')
        if ((!old || JSON.stringify(old.widths)!==JSON.stringify(e.widths) || old.width!==e.width) &&
            Math.abs(e.widths.reduce((sum,w)=>sum+w,0)-e.width)>.1 ||
            (!old || JSON.stringify(old.heights)!==JSON.stringify(e.heights) || old.height!==e.height) &&
            Math.abs(e.heights.reduce((sum,h)=>sum+h,0)-e.height)>.1)
          throw Error('A soma das dimensões das células não corresponde ao tamanho da tabela.')
      }
    }
  }
  for (const page of doc.raw?.protectedPages??[]) {
    const current=doc.pages.find(p=>p.number===page.number)
    if (!current || page.keys.some((key:number)=>!current.elements.some(e=>e.raw?.index===key)))
      throw Error('Preserve as páginas, objetos especiais e corpos da matriz importada.')
  }
  const bytes=target==='ux' ? writeUx(doc) : writeDesigner(doc)
  if (bytes.length>20*1024*1024) throw Error('O relatório excede 20 MB.')
  return bytes
}

export function checkMrd(doc:MrdDocument,target:MrdTarget):string[] {
  try { serialize(doc,target); return [] }
  catch (e) { return [e instanceof Error ? e.message : 'Relatório inválido.'] }
}
export function writeMrd(doc:MrdDocument,target:MrdTarget):Uint8Array {
  return serialize(doc,target)
}
