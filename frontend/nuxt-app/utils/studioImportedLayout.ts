import type { CampoScript } from '../types/voice'

function integer(value: number | string | undefined): number | undefined {
  if (value == null || !/^[+-]?\d+$/.test(String(value).trim())) return
  const parsed = Number(value)
  if (parsed >= -2147483648 && parsed <= 2147483647) return parsed
}

export function compareImportedRows(a: CampoScript, b: CampoScript): number {
  const rowA = integer(a.linha) ?? integer(a.ordem) ?? 0
  const rowB = integer(b.linha) ?? integer(b.ordem) ?? 0
  return rowA - rowB
}
