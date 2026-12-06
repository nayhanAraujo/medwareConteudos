export type FlexPoint = { x: number, y: number }
export type FlexRect = FlexPoint & { width: number, height: number }
export const flexTwipsPerPixel = 15
export const flexMaxTwips = 99999

export function flexSelectionRect(start: FlexPoint, end: FlexPoint): FlexRect {
  return {
    x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
    width: Math.abs(start.x - end.x), height: Math.abs(start.y - end.y)
  }
}

export function flexIntersectingFields<T extends FlexRect & { editable: boolean }>(fields: T[], area: FlexRect) {
  return fields.filter(field => field.editable
    && field.x <= area.x + area.width && field.x + field.width >= area.x
    && field.y <= area.y + area.height && field.y + field.height >= area.y)
}

export function moveFlexFields<T extends FlexPoint>(fields: T[], delta: FlexPoint): T[] {
  if (!fields.length) return []
  let dx = Math.round(delta.x)
  let dy = Math.round(delta.y)
  for (const field of fields) {
    dx = Math.min(flexMaxTwips - field.x, Math.max(-field.x, dx))
    dy = Math.min(flexMaxTwips - field.y, Math.max(-field.y, dy))
  }
  return fields.map(field => ({ ...field, x: field.x + dx, y: field.y + dy }))
}
