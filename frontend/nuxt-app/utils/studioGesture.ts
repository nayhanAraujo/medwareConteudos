export type MeasureMove = { sourceId: string; sectionId: string; beforeItemId: string | null }
export type MeasureGroupMove = { itemIds: string[]; sectionId: string; beforeItemId: string | null }
export type GesturePoint = { x: number; y: number }
export type GestureSelection = { sectionId: string; itemId?: string }
type Landmark = GesturePoint & { z: number }
export type GestureHand = Landmark[]

export const trackingGapMs = 250
export const minimumNavigationPalm = 0.085
const holdMs = 100
const closeRatio = 0.34
const openRatio = 0.48
const pointingPauseMs = 150

export type HandBounds = { left: number; top: number; right: number; bottom: number }

export function handBounds(hand: GestureHand): HandBounds | null {
  if (!hand.length) return null
  const xs = hand.map(point => point.x)
  const ys = hand.map(point => point.y)
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }
}

export function projectHandBounds(bounds: HandBounds, zoom: number): HandBounds {
  const project = (value: number) => 0.5 + (value - 0.5) * zoom
  return {
    left: project(1 - bounds.right), right: project(1 - bounds.left),
    top: project(bounds.top), bottom: project(bounds.bottom)
  }
}

export function framingHint(bounds: HandBounds | null, palmSize: number, zoom: number) {
  if (!bounds) return 'Mostre a mão à câmera.'
  const nearEdge = bounds.left < 0.05 || bounds.top < 0.05 || bounds.right > 0.95 || bounds.bottom > 0.95
  if (nearEdge) return 'Centralize a mão.'
  if (palmSize < minimumNavigationPalm) return 'Aproxime a mão da câmera.'
  const projected = projectHandBounds(bounds, zoom)
  if (projected.left < 0 || projected.top < 0 || projected.right > 1 || projected.bottom > 1) {
    return 'Volte para 1× para ver a mão inteira.'
  }
  return 'Mão enquadrada.'
}

export function filterGestureCursor(
  previous: GesturePoint | null, next: GesturePoint, precision: boolean, grabbed: boolean, viewport: GesturePoint,
  elapsedMs = 33
): GesturePoint {
  if (!previous) return next
  const dx = next.x - previous.x
  const dy = next.y - previous.y
  const distance = Math.hypot(dx, dy)
  const base = precision ? (grabbed ? 0.12 : 0.16) : 0.24
  const gain = Math.min(1, Math.max(0, (distance - 100) / 180))
  const alpha = 1 - (1 - base - gain * (precision ? 0.36 : 0.48)) ** (Math.max(12, Math.min(80, elapsedMs)) / 33)
  const withinDeadZone = precision && Math.hypot(dx, dy) <= 4
  const axis = (current: number, delta: number, raw: number, size: number) => {
    if (precision && (raw === 0 || raw === size - 1) && Math.abs(delta) <= 4) return raw
    return withinDeadZone ? current : current + delta * alpha
  }
  return { x: axis(previous.x, dx, next.x, viewport.x), y: axis(previous.y, dy, next.y, viewport.y) }
}

export function dropAfterMidpoint(offset: number, previousSide: boolean | undefined) {
  if (previousSide === undefined || Math.abs(offset) > 8) return offset >= 0
  return previousSide
}

export function pinchRatio(hand: GestureHand, aspect: number) {
  // Estimated depth is noisier than image coordinates when the hand appears small.
  const distance = (a: Landmark, b: Landmark) =>
    Math.hypot((a.x - b.x) * aspect, a.y - b.y, (a.z - b.z) * aspect * 0.35)
  const wrist = hand[0], thumb = hand[4], index = hand[8], palm = hand[9]
  if (!wrist || !thumb || !index || !palm) return null
  const palmSize = distance(wrist, palm)
  return palmSize > 0.01 ? distance(thumb, index) / palmSize : null
}

export function createPinch() {
  let state: 'unarmed' | 'open' | 'closed' = 'unarmed'
  let since: number | null = null
  let lastFrame: number | null = null

  function reset() {
    state = 'unarmed'
    since = null
    lastFrame = null
  }

  function sample(ratio: number | null, timestamp: number) {
    if (ratio === null || !Number.isFinite(ratio)) {
      reset()
      return 'lost'
    }
    if (lastFrame !== null && timestamp - lastFrame > trackingGapMs) {
      reset()
      lastFrame = timestamp
      return 'lost'
    }
    lastFrame = timestamp
    const transitioning = state === 'open' ? ratio <= closeRatio : ratio >= openRatio
    if (!transitioning) {
      since = null
      return
    }
    since ??= timestamp
    if (timestamp - since < holdMs) return
    since = null
    if (state === 'unarmed') {
      state = 'open'
      return
    }
    state = state === 'open' ? 'closed' : 'open'
    return state === 'closed' ? 'grab' : 'release'
  }

  return { reset, sample, isClosed: () => state === 'closed' }
}

export function navigationPose(hand: GestureHand, aspect: number, ratio: number | null) {
  if (ratio === null || ratio <= closeRatio || !hand[0] || !hand[9]) return null
  const distance = (a: GesturePoint, b: GesturePoint) => Math.hypot((a.x - b.x) * aspect, a.y - b.y)
  const palm = distance(hand[0], hand[9])
  if (palm < minimumNavigationPalm) return null
  const fingers = [5, 9, 13, 17].map(base => {
    const root = hand[base], joint = hand[base + 1], tip = hand[base + 3]
    if (!root || !joint || !tip) return 'uncertain'
    const extension = (distance(root, tip) - distance(root, joint)) / palm
    return extension > 0.25 ? 'extended' : extension < 0.12 ? 'folded' : 'uncertain'
  })
  if (fingers.every(finger => finger === 'extended')) return ratio >= openRatio ? 'palm' : null
  const otherFingers = fingers.slice(1)
  const folded = otherFingers.filter(finger => finger === 'folded').length
  if (fingers[0] === 'extended' && folded >= 2 && !otherFingers.includes('extended')) return 'point'
  if (fingers[0] !== 'folded' && !otherFingers.includes('extended')) return 'uncertain-point'
  return null
}

export function createGestureNavigation() {
  let target: string | null = null
  let since = 0
  let anchor: GesturePoint | null = null
  let committed = false
  let lastFrame: number | null = null
  let uncertainSince: number | null = null
  let progress = 0

  function reset() {
    target = null
    anchor = null
    committed = false
    lastFrame = null
    uncertainSince = null
    progress = 0
  }

  function sample(key: string, point: GesturePoint, timestamp: number, pose: 'point' | 'uncertain-point' | 'palm' = 'point') {
    if (lastFrame !== null && timestamp - lastFrame > trackingGapMs) reset()
    if (pose === 'uncertain-point') {
      uncertainSince ??= lastFrame ?? timestamp
      if (key !== target || timestamp - uncertainSince > pointingPauseMs) reset()
      else lastFrame = timestamp
      return { progress, selected: false, scrolling: false, speed: 0 }
    }
    if (uncertainSince !== null && timestamp - uncertainSince > pointingPauseMs) reset()
    lastFrame = timestamp
    const palm = pose === 'palm'
    if (key !== target || !anchor || (palm && !committed && Math.hypot(point.x - anchor.x, point.y - anchor.y) > 24)) {
      target = key
      anchor = point
      since = timestamp
      committed = false
    } else if (uncertainSince !== null) {
      since += timestamp - uncertainSince
    }
    uncertainSince = null
    progress = Math.min(1, (timestamp - since) / (palm ? 350 : 600))
    const selected = !palm && !committed && progress === 1
    committed ||= progress === 1
    const delta = point.y - anchor.y
    const speed = palm && committed ? Math.sign(delta) * Math.min(720, Math.max(0, Math.abs(delta) - 24) * 8) : 0
    return { progress, selected, scrolling: palm && committed, speed }
  }

  return { sample, reset }
}

export function resolveMeasureMove(
  sections: readonly { id: string; items: readonly string[] }[],
  { sourceId, sectionId, beforeItemId }: MeasureMove
) {
  const source = sections.find(section => section.items.includes(sourceId))
  const destination = sections.find(section => section.id === sectionId)
  if (!source || !destination) return null
  const index = beforeItemId === null ? destination.items.length : destination.items.indexOf(beforeItemId)
  if (index < 0) return null
  const previous = source.id === sectionId ? source.items.indexOf(sourceId) : -1
  const position = previous >= 0 && previous < index ? index - 1 : index
  return position === previous ? null : position
}

export function canMoveMeasureGroup(
  sections: readonly { id: string; items: readonly string[] }[],
  { itemIds, sectionId, beforeItemId }: MeasureGroupMove
) {
  const destination = sections.find(section => section.id === sectionId)
  const selected = new Set(itemIds)
  if (!destination || !itemIds.length || selected.size !== itemIds.length) return false

  const group = sections.flatMap(section => section.items).filter(id => selected.has(id))
  if (group.length !== selected.size) return false
  const remaining = destination.items.filter(id => !selected.has(id))
  const position = beforeItemId === null ? remaining.length : remaining.indexOf(beforeItemId)
  if (position < 0) return false
  remaining.splice(position, 0, ...group)
  return remaining.length !== destination.items.length || remaining.some((id, index) => id !== destination.items[index])
}
