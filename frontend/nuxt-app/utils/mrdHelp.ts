import { proposePrint, suggestMeasures } from './mrdActions.ts'
import { namedMeasureEdit, relativeMeasure } from './mrdRelative.ts'
import type { Selection } from './mrdProposal.ts'
import type { MrdDocument, MrdSource } from './mrdTypes.ts'

export interface PrintExample {
  category: string
  title: string
  prompt: string
  mode: 'Local' | 'IA' | 'IA com alternativa local'
  relevant?: boolean
  spoken?: string
}

export function printExamples(doc:MrdDocument, source:MrdSource, selection:Selection):PrintExample[] {
  const page=doc.pages.find(page=>page.number===selection.page)
  const element=page?.elements[selection.index]
  const table=element?.kind==='table'
  const editableTable=table && (source.target==='ux' || !element.raw)
  const text=element?.kind==='text'
  const examples:PrintExample[]=[
    {category:'Vínculos',title:'Revisar vínculos',prompt:'Revise os vínculos do impresso.',mode:'IA com alternativa local'},
    {category:'Textos e seções',title:'Criar título de seção',prompt:'Insira um título de texto chamado Observações na página atual.',mode:'IA'},
  ]
  const measures=suggestMeasures(doc,source)
  const field=source.fields.find(field=>field.measure) ?? source.fields.find(field=>/^VR_\w+$/i.test(field.name))
  if(field && table && selection.row>=0 && selection.col>=0) examples.push({
    category:'Medidas e variáveis',title:'Vincular '+field.label,relevant:true,mode:'IA',
    prompt:'Use '+field.name+' na célula selecionada.',
  })

  if(page) {
    const simpleField=source.fields.find(field=>/^VR_\w+$/i.test(field.name) &&
      proposePrint('Insira '+field.name+' no cabeçalho',doc,source,page).action==='insert')
    if(simpleField) examples.push({category:'Cabeçalho e rodapé',title:'Inserir '+simpleField.label,
      prompt:'Insira '+simpleField.name+' no cabeçalho.',mode:'IA com alternativa local'})
  }
  if(measures.length) examples.push({category:'Medidas e variáveis',title:'Montar tabela de medidas',
    prompt:'Crie uma tabela de medidas.',mode:'IA com alternativa local'})

  const anchor=element?.cells?.[selection.row]?.[0]?.trim()
  if(editableTable && anchor && anchor.length<=100 && !/[<>\r\n]/.test(anchor)) {
    for(const direction of ['acima','abaixo']) {
      for(const measure of measures) {
        const prompt='Adicione '+measure.name+' '+direction+' de '+anchor
        try {
          if(!relativeMeasure(prompt,doc,source,selection)?.proposal) continue
          const spoken='Adicione '+measure.label+' '+direction+' de '+anchor
          examples.push({category:'Medidas e variáveis',title:measure.label+' '+direction+' da linha',
            prompt,spoken,mode:'Local',relevant:true})
          break
        } catch {
          // Ignore unsuitable references and retain the generic table examples.
          break
        }
      }
    }
  }
  if(editableTable && anchor && !/[<>\r\n]/.test(anchor)) {
    const sameTable=element.cells?.filter((row,index)=>index!==selection.row && row[0])
    const otherRows=doc.pages.flatMap(page=>page.elements).filter(candidate=>
      candidate!==element && candidate.kind==='table' && (!candidate.raw || source.target==='ux') &&
      candidate.cells?.[0]?.length===element.cells?.[selection.row]?.length).flatMap(table=>table.cells ?? [])
    examples.push({category:'Medidas e variáveis',title:'Excluir medida pelo nome',
      prompt:'Exclua “'+anchor+'”.',mode:'Local',relevant:true})
    for(const [title,rows] of [['Mover medida na tabela',sameTable],['Mover medida entre tabelas',otherRows]] as const) {
      for(const row of rows ?? []) {
        if(!row[0] || row[0]===anchor) continue
        const prompt='Mova “'+anchor+'” abaixo de “'+row[0]+'”.'
        try {
          const operation=namedMeasureEdit(prompt,doc,source,selection)?.operations[0]
          if(!operation?.destination) continue
          if(title==='Mover medida na tabela' && operation.destination.row===selection.row-1) continue
          examples.push({category:'Medidas e variáveis',title,prompt,mode:'Local',relevant:true})
          break
        } catch {
          // A repeated destination needs a distinct reference.
        }
      }
    }
  }
  if(text) examples.push(
    {category:'Textos e seções',title:'Substituir texto',prompt:'Altere o texto selecionado para Ecocardiograma Transtorácico.',mode:'IA',relevant:true},
    {category:'Formatação',title:'Formatar título',prompt:'Centralize o texto selecionado e use negrito e tamanho 14.',mode:'IA',relevant:true})
  if(text || table) examples.push(
    {category:'Posição e dimensões',title:'Mover elemento',prompt:'Mova o elemento selecionado 10 pixels para baixo.',mode:'IA',relevant:true},
    {category:'Posição e dimensões',title:'Redimensionar',prompt:'Aumente a largura do elemento selecionado em 10 pixels.',mode:'IA',relevant:true})
  if(editableTable) examples.push(
    {category:'Tabelas',title:'Inserir linha',prompt:'Insira uma linha abaixo da linha selecionada.',mode:'IA',relevant:true},
    {category:'Tabelas',title:'Duplicar coluna',prompt:'Duplique a coluna selecionada.',mode:'IA',relevant:true},
    {category:'Tabelas',title:'Mover linha',prompt:'Mova a linha selecionada uma posição acima.',mode:'IA',relevant:true},
    {category:'Tabelas',title:'Remover linha',prompt:'Remova a linha selecionada.',mode:'IA',relevant:true})
  return examples
}
