# Studio — editor integrado e rascunhos

Nas telas `/studio/modelos` e `/studio/voz`, a opção **Usar editor integrado
com rascunhos e versões** aparece quando o armazenamento persistente está
disponível. Use o editor para trabalhar em uma composição antes de exportar
ou confirmar uma publicação. Rascunho, revisão e modelo publicado são estados
distintos: editar ou pré-visualizar não publica.

## Habilitação

Configure `"StudioDrafts": { "Enabled": true }` no JSON privado da API.
O padrão é desabilitado. Com a opção habilitada, o migrador oficial
`--migrate-database` prepara o esquema dos rascunhos antes de iniciar a nova
release. O SQL de referência fica em
[`docs/sql/scripts/add-studio-rascunhos.sql`](sql/scripts/add-studio-rascunhos.sql).
Use apenas um banco autorizado e o fluxo de [deploy IIS](PRODUCAO_IIS.md);
não aplique DDL em um banco operacional como teste.

`GET /api/voice/rascunhos/status` informa a disponibilidade real. Em
`/studio/voz`, `GET /api/voice/capabilities` também informa se voz guiada,
persistência e conversação contínua estão disponíveis. São recursos
independentes: habilitar rascunhos não habilita automaticamente a xAI.

## Fluxo e diagnóstico

- Rascunhos e histórico são vinculados ao usuário autenticado. O editor
  consulta o catálogo, aplica comandos ao rascunho e consulta revisões.
- Valide antes de exportar ou publicar. A API separa a preparação da publicação
  (`POST /api/voice/rascunhos/{id}/publicacoes`) da confirmação
  (`POST /api/voice/rascunhos/{id}/publicacoes/confirmar`).
- Se a opção não aparecer, confira o flag, a migração do banco alvo e a resposta
  de disponibilidade. Não confunda uma sessão de voz em memória com um
  rascunho persistente: sessões em memória expiram e são perdidas no reinício.
- Para entrada de arquivos, consulte [importação JSON](STUDIO_IMPORTACAO_JSON.md).
  Para interação por microfone, veja [voz guiada](STUDIO_VOZ_GUIADO.md) e
  [voz em tempo real](STUDIO_VOZ_TEMPO_REAL.md).

## Posicionar medidas no editor HTML

1. Em `/studio/editor`, abra o HTML e use **Edição visual**. Selecione uma
   medida e clique em **Mover campo**, ou escolha uma medida do catálogo e
   clique em **Adicionar medida**.
2. Escolha a posição na prévia por clique ou toque. O seletor **Posição no
   laudo** oferece os mesmos destinos por teclado. As posições seguem a
   estrutura da seção, incluindo início, fim e seções vazias.
3. Confira a medida, a seção e a posição e clique em **Aplicar**. **Cancelar**
   ou **Esc** descarta a escolha. Depois de aplicar, **Desfazer** restaura
   a revisão anterior. O rascunho HTML aplicado reabre no mesmo navegador e
   conta.

O editor move a linha inteira e preserva as regras de impressão do modelo.
Para edição visual, a linha precisa conter um único campo com identificador
único e a seção precisa ter limites reconhecidos. Estruturas incompatíveis
podem ser revistas pela aba **Código**.

Na prévia do Geometry Prime, **Detalhes**, os controles de expansão por
seção e **Expandir/Recolher todos** funcionam dentro do Studio. Os ícones de
**Sobre este laudo** são carregados com o editor. Ao posicionar uma medida,
as seções compatíveis ficam visíveis temporariamente para mostrar todos os
destinos. Essas interações afetam apenas a prévia. O Studio mantém os
scripts importados desativados na prévia.

O download normal exige uma revisão válida. Para modelos legados, **Baixar
cópia** continua disponível quando o editor reproduz a revisão a partir do
original com comandos de movimentação e a validação confirma que a revisão
conserva os diagnósticos preexistentes ou os reduz.

## Converter um modelo Flex para Modo Texto

Em **Laudos Flex**, abra o modelo e aplique as edições que devem entrar na
conversão. Use **Converter para Modo Texto** para revisar o inventário do
arquivo aberto. A API gera diretamente `camposScript`. A revisão mostra
registro, nome de origem, nome de destino, efeito e trecho quando disponível.
Ajuste nomes ou vínculos e clique em **Revalidar**. A retirada de elementos é
limitada aos rótulos anônimos sem código ou vínculo.

A conversão aceita campos numéricos com formato decimal fixo, texto curto e
listas simples comprovadas. Adapta atribuições puras a `VALOR` com aritmética
e variáveis estáticas e botões que exibem somente uma mensagem literal.
O texto de impressão vira parágrafos em `LAUDODESCRITIVO` com marcadores de
variáveis disponíveis. A revisão indica a perda de formatação RTF.

Para uma tabela `VN` simples com entrada numérica de até duas casas
decimais e saída em um rótulo vinculado pelo `VAR`, o conversor gera a
classificação no próprio rótulo. Ela usa a primeira faixa correspondente,
inclui o mínimo, exclui o máximo e mantém o último texto quando a entrada fica
vazia ou fora das faixas. A revisão registra o `VAR` de saída, o `OBJORI`,
o `OBJDES` e os limites e textos em ordem de origem.

Referências ambíguas, funções com efeitos no desktop, imagens ou integrações
ativas na impressão, controles ou opções sem equivalência e tabelas com
efeitos estendidos de normalidade mantêm o JSON indisponível. Os marcadores
nativos `VR_NOMEPACIENTE`, `VR_NUMEROEXAME` e
`VR_DESCRICAOPROCEDIMENTO` podem ser preservados na impressão.

Use **Baixar JSON** ou **Abrir como novo trabalho** após a revisão. O segundo
caminho abre a confirmação de importação JSON do Studio e cria um trabalho
temporário de voz. Revise as associações de catálogo nesse diálogo. A conversão
não publica um modelo e mantém o arquivo Flex de origem.
