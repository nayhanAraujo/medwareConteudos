import type { GesturePoint, MeasureMove } from './studioGesture'

type Section = { id: string; items: string[] }
export function projectGestureOrder<T extends Section>(sections: T[], moves: MeasureMove[]) {
  const order = sections.map(section => ({ ...section, items: [...section.items] }))
  for (const move of moves) {
    const target = order.find(section => section.id === move.sectionId)
    const source = order.find(section => section.items.includes(move.sourceId))
    if (!source || !target || move.beforeItemId === move.sourceId ||
        (move.beforeItemId !== null && !target.items.includes(move.beforeItemId))) return null
    source.items.splice(source.items.indexOf(move.sourceId), 1)
    target.items.splice(move.beforeItemId === null ? target.items.length : target.items.indexOf(move.beforeItemId), 0, move.sourceId)
  }
  return order
}

type Box = { node: HTMLElement; id?: string; section: string; x: number; y: number; width: number; height: number }

// The server accepts each source only once. Rebuild anchors if a previous
// destination was itself picked up again and moved to another section.
export function stageGestureMove(sections: Section[], pending: MeasureMove[], move: MeasureMove) {
  const target = projectGestureOrder(sections, [...pending, move])
  if (!target) return null
  const next = [...pending.filter(m => m.sourceId !== move.sourceId), move]
  const matches = (moves: MeasureMove[]) => {
    const result = projectGestureOrder(sections, moves)
    return result && result.every((s,i) => s.items.every((id,j) => target[i]?.items[j] === id) && s.items.length === target[i]?.items.length)
  }
  if (matches([])) return []
  if (matches(next)) return next
  const moved = new Set(next.map(m => m.sourceId))
  const rebuilt: MeasureMove[] = []
  for (const section of target) {
    let beforeItemId: string | null = null
    for (const id of [...section.items].reverse()) {
      if (moved.has(id)) rebuilt.push({ sourceId: id, sectionId: section.id, beforeItemId })
      beforeItemId = id
    }
  }
  return matches(rebuilt) ? rebuilt : null
}

export function magneticTarget<T extends Pick<Box,'x'|'y'|'width'|'height'|'node'>>(boxes: T[], point: GesturePoint, previous?: HTMLElement | null) {
  let best: T | undefined
  let score = Infinity
  for (const b of boxes) {
    const dx = Math.max(b.x-point.x, point.x-b.x-b.width, 0)
    const dy = Math.max(b.y-point.y, point.y-b.y-b.height, 0)
    const distance = Math.hypot(dx, dy) - (b.node === previous ? 6 : 0)
    if (distance <= 12 && distance < score) {
      best = b
      score = distance
    }
  }
  return best
}
export function createGestureLayout() {
  let boxes: Box[] = []
  let targets: Box[] = []
  const highlighted = new Set<HTMLElement>()
  let model: HTMLElement | null = null
  let resize: ResizeObserver | undefined
  let dirty = true
  const invalidate = () => { dirty = true }
  // Quantize subpixel noise from DOMRect and computed CSS during transitions.
  const snap = (value: number) => Math.round(value * 64) / 64
  function clear() {
    for (const {node} of boxes) {
      node.style.removeProperty('translate')
      if (!node.dataset.gestureItem) node.style.removeProperty('margin-bottom')
      node.classList.remove('gesture-held','gesture-docked','gesture-parked')
    }
    for (const node of highlighted) node.classList.remove('gesture-hover')
    highlighted.clear()
  }
  function attach(next: HTMLElement | null) {
    clear()
    boxes = []
    targets = []
    resize?.disconnect()
    window.removeEventListener('scroll',invalidate,true)
    window.removeEventListener('resize',invalidate)
    model?.classList.remove('gesture-holographic')
    model = next
    dirty = true
    if (!model) return
    model.classList.add('gesture-holographic')
    resize = new ResizeObserver(invalidate)
    resize.observe(model)
    window.addEventListener('scroll',invalidate,true)
    window.addEventListener('resize',invalidate)
  }
  function measure() {
    if (!model || !dirty) return false
    // Read the current animated translation without removing it. Clearing
    // translate here would restart every pending move after a scroll/resize.
    boxes = Array.from(model.querySelectorAll<HTMLElement>('[data-gesture-section]'), node => {
      const r = node.getBoundingClientRect()
      const [tx,ty] = node.style.translate ? getComputedStyle(node).translate.split(' ') : []
      const x = snap(r.left - (parseFloat(tx ?? '') || 0))
      const y = snap(r.top - (parseFloat(ty ?? '') || 0))
      return {node,id:node.dataset.gestureItem,section:node.dataset.gestureSection!,x,y,width:r.width,height:r.height}
    })
    dirty = false
    return true
  }
  function slots(order: Section[]) {
    const result: Box[] = []
    for (const section of order) {
      const original = boxes.filter(b=>b.section===section.id)
      const end = original.find(b=>!b.id)
      if (!end) continue
      if (original.length === section.items.length+1 && section.items.every((id,i)=>original[i]?.id===id)) {
        result.push(...original)
        continue
      }
      let y = original[0]!.y
      const gap = original.length>1 ? Math.max(0,original[1]!.y-y-original[0]!.height) : 6
      for (const id of section.items) {
        const source = boxes.find(b=>b.id===id)
        if (!source) continue
        result.push({...source,section:section.id,x:end.x,y,width:end.width})
        y += source.height + gap
      }
      result.push({...end,y})
    }
    return result
  }
  function update(committed: Section[], preview: Section[], held: string[], docked: string[], parked: string[]) {
    targets = slots(committed)
    const projected = slots(preview)
    for (const b of projected) {
      const origin = boxes.find(o=>o.node===b.node)!
      const dx = snap(b.x-origin.x), dy = snap(b.y-origin.y)
      if (!held.includes(b.id ?? '') && (dx || dy || b.node.style.translate)) {
        b.node.style.translate = dx+'px '+dy+'px'
      }
      if (!b.id) {
        // Chrome serializes e.g. 130.1875px as 130.188px. Comparing strings
        // keeps the layout dirty forever when the row height is fractional.
        const extra = Math.max(0,dy)
        if (Math.abs((parseFloat(b.node.style.marginBottom) || 0) - extra) > 0.01) {
          b.node.style.marginBottom=extra ? extra+'px' : ''
          dirty=true
        }
      }
      b.node.classList.toggle('gesture-held',!!b.id && held.includes(b.id))
      b.node.classList.toggle('gesture-parked',!!b.id && parked.includes(b.id) && !held.includes(b.id))
      b.node.classList.toggle('gesture-docked',!!b.id && docked.includes(b.id))
    }
    return projected
  }
  function lift(id: string, point: GesturePoint) {
    const origin = boxes.find(b => b.id === id)
    if (!origin) return
    const offset = (point.x-origin.x)+'px '+(point.y-origin.y)+'px'
    origin.node.style.translate = offset
  }
  function hit(p: GesturePoint, previous?: HTMLElement | null) {
    if (previous !== undefined) return magneticTarget(targets, p, previous)
    return targets.find(b=>p.x>=b.x && p.x<b.x+b.width && p.y>=b.y && p.y<b.y+b.height+3)
  }
  function hover(ids: string[]) {
    for (const node of highlighted) {
      if (ids.includes(node.dataset.gestureItem!)) continue
      node.classList.remove('gesture-hover')
      highlighted.delete(node)
    }
    for (const id of ids) {
      const node = boxes.find(b=>b.id===id)?.node
      if (!node || highlighted.has(node)) continue
      node.classList.add('gesture-hover')
      highlighted.add(node)
    }
  }
  return { attach, invalidate, measure, update, hit, hover, lift }
}
