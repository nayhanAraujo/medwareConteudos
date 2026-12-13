import type { MrdDocument, MrdElement, MrdPage } from './mrdTypes.ts'
import { changeGrid, gridHeights } from './mrdGrid.ts'
import { printBounds } from './mrdActions.ts'

// Only propagate new vertical collisions. Existing overlaps can be intentional
// (e.g. the page counter drawn on top of a footer background).
export function fitBelow(doc:MrdDocument, page:MrdPage, table:MrdElement, oldHeight:number) {
  if (table.height<=oldHeight) return
  const bounds=printBounds(doc,page)
  const previousBottom=table.y+oldHeight
  const occupied=[table]
  const below=page.elements.filter(e=>e!==table && e.y>=previousBottom-.1).sort((a,b)=>a.y-b.y)
  for (const next of below) {
    let top=next.y
    for (const prior of occupied) {
      if (prior.x < next.x+next.width && next.x < prior.x+prior.width)
        top=Math.max(top,prior.y+prior.height)
    }
    const delta=top-next.y
    if (delta<.1) continue
    if (next.kind==='other') throw Error('Há um objeto protegido abaixo da tabela.')
    if (next.kind==='memo') {
      if (next.height-delta<50) throw Error('Falta espaço para manter o corpo do laudo.')
      next.height-=delta
    }
    next.y=top
    occupied.push(next)
  }
  if (occupied.some(e=>e.y+e.height>bounds.bottom+.1))
    throw Error('O conteúdo ultrapassa a área de impressão. Reduza a altura ou remova linhas.')
}

export function editGrid(doc:MrdDocument,page:MrdPage,e:MrdElement,axis:'row'|'col',action:Parameters<typeof changeGrid>[2],pos:number) {
  const original=e.height
  const previous=gridHeights(e)
  changeGrid(e,axis,action,pos)
  if (axis==='row' && ['before','after','duplicate'].includes(action)) {
    // Keep the imported row height when redistribution would clip the font.
    const minHeight=Math.ceil((e.size || 10)*4/3*1.2)
    const heights=e.heights!
    if (heights.some(n=>n<minHeight)) {
      previous.splice(action==='before'?pos:pos+1,0,previous[pos]!)
      e.heights=previous
      e.height=previous.reduce((sum,h)=>sum+h,0)
      fitBelow(doc,page,e,original)
    }
  }
}
