interface RtfRow {
  start: number
  cells: number[]
  end: number
  edges: number[]
}

// rtf.js ignores the table controls. Mark boundaries before rendering
// so the reconstructed table retains the rendered text and run formatting.
export function preparePhraseRtf(value: string) {
  const rows: RtfRow[] = []
  let prefix = 'MdwRtfBoundary'
  while (value.includes(prefix)) prefix += 'X'
  let count = 0
  let edges: number[] = []
  let left = 0
  let row: RtfRow | undefined
  const marker = () => '{' + prefix + count++ + 'Z}'
  const unsupported = () => new Error('a tabela RTF contém uma estrutura não suportada na exportação')

  const source = value.replace(/\\([a-z]+)(-?\d+)? ?|\\[^a-z]/gi, (token, control?: string, argument?: string) => {
    switch (control?.toLowerCase()) {
      case 'pict':
      case 'object':
        throw new Error('contém imagem ou objeto RTF não suportado na exportação')
      case 'nestcell':
      case 'nestrow':
      case 'clmgf':
      case 'clmrg':
      case 'clvmgf':
      case 'clvmrg':
        throw unsupported()
      case 'trowd':
        if (row) throw unsupported()
        edges = []
        left = 0
        return token
      case 'trleft':
        left = Number(argument)
        return token
      case 'cellx':
        edges.push(Number(argument))
        return token
      case 'intbl':
        if (row || argument === '0') return token
        row = { start: count, cells: [], end: -1, edges: [0, ...edges.map(edge => edge - left)] }
        return token + marker()
      case 'cell':
        if (!row) throw unsupported()
        row.cells.push(count)
        return marker()
      case 'row': {
        if (!row) throw unsupported()
        const positions = row.edges
        if (!row.cells.length || row.cells.length !== positions.length - 1
          || positions.some((edge, i) => i > 0 && !(edge > positions[i - 1]))) throw unsupported()
        row.end = count
        rows.push(row)
        row = undefined
        return marker()
      }
      default:
        return token
    }
  })
  if (row) throw unsupported()
  return { source, rows, prefix, count }
}

export function restorePhraseRtfTables(container: HTMLElement, { rows, prefix, count }: ReturnType<typeof preparePhraseRtf>) {
  if (!rows.length) return

  const doc = container.ownerDocument
  const markers: { node: Text; start: number; end: number }[] = []
  const walker = doc.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  const pattern = new RegExp(prefix + '(\\d+)Z', 'g')
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    for (const match of node.data.matchAll(pattern)) {
      const start = match.index!
      markers[Number(match[1])] = { node, start, end: start + match[0].length }
    }
  }
  if (Array.from({ length: count }, (_, i) => markers[i]).some(mark => !mark)) {
    throw new Error('não foi possível localizar todas as células da tabela RTF')
  }

  function between(from?: number, to?: number) {
    const range = doc.createRange()
    range.selectNodeContents(container)
    if (from !== undefined) range.setStart(markers[from].node, markers[from].end)
    if (to !== undefined) range.setEnd(markers[to].node, markers[to].start)
    const fragment = range.cloneContents()
    const ancestor = range.commonAncestorContainer
    let element = ancestor instanceof Element ? ancestor : ancestor.parentElement
    while (element && element !== container) {
      const wrapper = element.cloneNode(false)
      wrapper.appendChild(fragment)
      fragment.append(wrapper)
      element = element.parentElement
    }
    return fragment
  }

  const result = doc.createDocumentFragment()
  let previousEnd: number | undefined
  let tableRows: RtfRow[] = []

  function appendTable() {
    if (!tableRows.length) return
    const grid = [...new Set(tableRows.flatMap(row => row.edges))].sort((a, b) => a - b)
    const scale = Math.min(1, 9500 / grid[grid.length - 1])
    const table = doc.createElement('table')
    table.style.width = (grid[grid.length - 1] * scale / 20) + 'pt'
    const columns = table.appendChild(doc.createElement('colgroup'))
    for (let i = 1; i < grid.length; i++) {
      columns.appendChild(doc.createElement('col')).style.width = ((grid[i] - grid[i - 1]) * scale / 15) + 'px'
    }
    const body = table.createTBody()
    for (const row of tableRows) {
      const tr = body.insertRow()
      for (const [index, end] of row.cells.entries()) {
        const cell = tr.insertCell()
        cell.colSpan = grid.indexOf(row.edges[index + 1]) - grid.indexOf(row.edges[index])
        cell.style.border = '0.75pt solid #000'
        cell.append(between(index === 0 ? row.start : row.cells[index - 1], end))
      }
    }
    result.append(table)
    tableRows = []
  }

  for (const row of rows) {
    const gap = between(previousEnd, row.start)
    if (previousEnd === undefined || gap.textContent?.trim()) {
      appendTable()
      result.append(gap)
    }
    tableRows.push(row)
    previousEnd = row.end
  }
  appendTable()
  result.append(between(previousEnd))
  container.replaceChildren(result)
}
