type CommandRequirement = 'guide' | 'print' | 'model'

export type FlexCommandExample = {
  title: string
  instruction: string
  requirement: CommandRequirement
}

export const flexCommandGuide: { title: string, note?: string, examples: FlexCommandExample[] }[] = [
  {
    title: 'Adicionar campos',
    note: 'Os campos são inseridos na guia aberta. Use uma variável VR_ que ainda não exista no modelo.',
    examples: [
      { title: 'Rótulo', instruction: 'Adicione rótulo Observações com variável VR_ROTULOOBS', requirement: 'guide' },
      { title: 'Texto curto', instruction: 'Adicione texto curto Observações com variável VR_NOTAS', requirement: 'guide' },
      { title: 'Texto longo', instruction: 'Adicione texto longo Conclusão com variável VR_CONCLUSAO', requirement: 'guide' },
      { title: 'Caixa de seleção', instruction: 'Adicione caixa de seleção Revisado com variável VR_REVISADO', requirement: 'guide' },
    ],
  },
  {
    title: 'Organizar o formulário',
    note: 'Posições e dimensões usam twips, a unidade do formulário. Para mover em relação a outro campo, use o título ou a variável desse campo na guia atual.',
    examples: [
      { title: 'Mover por distância', instruction: 'Mova os campos selecionados 150 para a direita', requirement: 'guide' },
      { title: 'Mover em relação a outro campo', instruction: 'Mova este campo para baixo de Data', requirement: 'guide' },
      { title: 'Mover para coordenadas', instruction: 'Mova campo selecionado para X 900 Y 1200', requirement: 'guide' },
      { title: 'Redimensionar um campo', instruction: 'Redimensione campo selecionado para 2700 por 450', requirement: 'guide' },
      { title: 'Duplicar campos sem função própria', instruction: 'Duplique campo selecionado', requirement: 'guide' },
    ],
  },
  {
    title: 'Editar texto e fonte',
    examples: [
      { title: 'Alterar título', instruction: 'Altere o título do campo selecionado para Observações', requirement: 'guide' },
      { title: 'Alterar texto', instruction: 'Altere o texto do campo selecionado para Texto de exemplo', requirement: 'guide' },
      { title: 'Alterar pré-texto', instruction: 'Altere o pré-texto do campo selecionado para Observação:', requirement: 'guide' },
      { title: 'Alterar pós-texto', instruction: 'Altere o pós-texto do campo selecionado para Conferido', requirement: 'guide' },
      { title: 'Alterar fonte', instruction: 'Altere a fonte do campo selecionado para Arial', requirement: 'guide' },
      { title: 'Alterar tamanho da fonte', instruction: 'Altere o tamanho da fonte do campo selecionado para 10', requirement: 'guide' },
      { title: 'Ativar ou desativar negrito', instruction: 'Altere o negrito do campo selecionado para sim', requirement: 'guide' },
      { title: 'Ativar ou desativar itálico', instruction: 'Altere o itálico do campo selecionado para não', requirement: 'guide' },
    ],
  },
  {
    title: 'Formatar medidas',
    note: 'Remove apenas os zeros finais de formatos decimais fixos. Por exemplo, 53,50 passa a aparecer como 53,5.',
    examples: [
      { title: 'Todas as medidas', instruction: 'Remova os zeros à direita das medidas', requirement: 'model' },
      { title: 'Medidas selecionadas', instruction: 'Remova os zeros à direita das medidas selecionadas', requirement: 'guide' },
      { title: 'Uma medida pelo identificador', instruction: 'Remova os zeros à direita de VR_AO', requirement: 'model' },
    ],
  },
  {
    title: 'Texto de impressão',
    note: 'O modelo precisa ter um texto de impressão para receber o bloco de assinatura.',
    examples: [
      { title: 'Adicionar ou completar a assinatura', instruction: 'Adicione a estrutura da assinatura', requirement: 'print' },
    ],
  },
]

export function filterFlexCommandGuide(query: string) {
  const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const words = normalize(query).trim().split(/\s+/).filter(Boolean)
  return flexCommandGuide.map(group => ({
    ...group,
    examples: group.examples.filter(example => {
      const text = normalize([group.title, example.title, example.instruction].join(' '))
      return words.every(word => text.includes(word))
    }),
  })).filter(group => group.examples.length)
}
