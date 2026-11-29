import type {StudioItem, StudioVariable} from '~/types/studioDraft'

export function formatNormalityLimit(value: unknown): string {
  if (value == null) return ''
  const text = String(value).trim()
  if (!/^[+-]?\d+(?:[.,]\d+)?$/.test(text)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return text
    return value.toLocaleString('pt-BR', { useGrouping: false, maximumSignificantDigits: 21 })
  }
  return text.replace('.', ',').replace(/(,\d*?)0+$/, '$1').replace(/,$/, '')
}

export function formatNormalitySummary(text: string) {
  return text.replace(/([+-]?\d+(?:[.,]\d+)?)\s+a\s+([+-]?\d+(?:[.,]\d+)?)/g,
    (_, min, max) => formatNormalityLimit(min) + ' a ' + formatNormalityLimit(max))
}

export function normalitySeed(item: StudioItem, variable?: StudioVariable) {
  const current = item.normality
  if (current?.origem === 'personalizada') {
    return { rows: current.faixas ?? [], comment: current.comentario ?? '', blocked: '' }
  }
  if (current?.origem === 'referencia' || (!item.imported && !item.normalidadeOverride)) {
    const rows = (variable?.referencias ?? []).filter(row => !current ||
      (row.referencia === current.referencia && (current.formato === 'comentario'
        ? !!row.nota : !row.nota && (current.formato === 'classes') === !!row.classe)))
    const blocked = rows.some(row => (row.idadeMin ?? 0) > 0 || (row.idadeMax ?? 0) > 0)
      ? 'Estas faixas possuem critérios de idade. Escolha uma referência compatível para editar.' : ''
    const comment = rows.filter(row => row.nota).map(row => [row.sexo, row.nota].filter(Boolean).join(': ')).join('\n')
    return { rows: rows.filter(row => !row.nota), comment, blocked }
  }
  const field = item.imported?.properties
  const sourceRows = [field?.referenciaNormalidade, field?.normalidades].flatMap(value => Array.isArray(value) ? value : [])
  const rows = sourceRows.filter(row => row && typeof row === 'object').map(row => ({
    sexo: row.sexo, min: row.valorMin, max: row.valorMax, classe: row.descricao
  }))
  const comment = typeof field?.comentario === 'string' ? field.comentario : ''
  const blocked = sourceRows.some(row => !row || typeof row !== 'object' || Object.keys(row).some(key => /idade/i.test(key) && Number(row[key]) !== 0))
    ? 'As faixas do arquivo contêm critérios que este editor não representa.' : ''
  return { rows, comment, blocked: blocked || (!rows.length && (item.normalidadeOverride || field?.normalidade)
    ? 'Esta normalidade está disponível apenas como texto. Escolha uma referência do banco para editar.' : '') }
}

export function normalityOrigin(item: StudioItem, variable?:StudioVariable) {
  if(item.normality?.origem==='referencia') return 'Referência do banco'
  if(item.normality || item.normalidadeOverride) return 'Personalizada'
  if(item.imported) return 'Original do arquivo'
  return variable?.normalidade ? 'Padrão da medida' : 'Definir normalidade'
}

export function normalitySummary(item: StudioItem, variable?:StudioVariable) {
  const choice=item.normality
  if(choice){
    const references=variable?.referencias?.filter(r=>r.referencia===choice.referencia) ?? []
    if (choice.origem==='referencia' && choice.formato==='comentario') {
      return [normalityOrigin(item,variable), ...references.filter(r=>r.nota).map(r=>[r.sexo,r.nota].filter(Boolean).join(' '))].join(' · ')
    }
    const rows=choice.origem==='referencia'
      ? references.filter(r=>!r.nota && (choice.formato==='classes')===!!r.classe)
      : choice.faixas
    return [normalityOrigin(item,variable),...(rows??[]).map(r=>[r.sexo,r.classe,(formatNormalityLimit(r.min)||'…')+' a '+(formatNormalityLimit(r.max)||'…')].filter(Boolean).join(' ')),choice.comentario].filter(Boolean).join(' · ')
  }
  if(item.imported){
    const field=item.imported.properties
    const ranges=[field.referenciaNormalidade,field.normalidades].flatMap(v=>Array.isArray(v)?v:[])
    return [...ranges.filter(r=>r && typeof r==='object').map(r=>[r.sexo,r.descricao,(formatNormalityLimit(r.valorMin)||'…')+' a '+(formatNormalityLimit(r.valorMax)||'…')].filter(Boolean).join(' ')),field.comentario,typeof field.normalidade==='string' ? formatNormalitySummary(field.normalidade) : null].filter(Boolean).join(' · ') || 'Sem normalidade no arquivo'
  }
  return formatNormalitySummary(item.normalidadeOverride || variable?.normalidade || 'Sem normalidade')
}

export const isNormalityInstruction=(text:string)=>/\b(normalidades?|refer[eê]ncias?|faixas? de normalidade)\b/i.test(text)
export function dictatedRange(text:string){
  const result=text.match(/\b(?:de|entre)\s+(-?\d+(?:[,.]\d+)?)\s+(?:a|até|e)\s+(-?\d+(?:[,.]\d+)?)(?![\d,.])/i)
  return result ? {min:result[1]!,max:result[2]!} : null
}
