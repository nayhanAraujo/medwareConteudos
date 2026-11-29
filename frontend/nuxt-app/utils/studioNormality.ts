import type {StudioItem, StudioVariable} from '~/types/studioDraft'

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
    return [normalityOrigin(item,variable),...(rows??[]).map(r=>[r.sexo,r.classe,(r.min??'…')+' a '+(r.max??'…')].filter(Boolean).join(' ')),choice.comentario].filter(Boolean).join(' · ')
  }
  if(item.imported){
    const field=item.imported.properties
    const ranges=[field.referenciaNormalidade,field.normalidades].flatMap(v=>Array.isArray(v)?v:[])
    return [...ranges.map(r=>[r.sexo,r.descricao,(r.valorMin??'…')+' a '+(r.valorMax??'…')].filter(Boolean).join(' ')),field.comentario,field.normalidade].filter(Boolean).join(' · ') || 'Sem normalidade no arquivo'
  }
  return item.normalidadeOverride || variable?.normalidade || 'Sem normalidade'
}

export const isNormalityInstruction=(text:string)=>/\b(normalidades?|refer[eê]ncias?|faixas? de normalidade)\b/i.test(text)
export function dictatedRange(text:string){
  const result=text.match(/\b(?:de|entre)\s+(-?\d+(?:[,.]\d+)?)\s+(?:a|até|e)\s+(-?\d+(?:[,.]\d+)?)(?![\d,.])/i)
  return result ? {min:result[1]!,max:result[2]!} : null
}
