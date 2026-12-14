# Impressos de modo texto no Studio

## Abrir um impresso diretamente

No Studio, escolha **Editor MRD** (`/studio/mrd`) e **Abrir MRD ou JSON**.
O acesso usa as permissões de visualização e conversão do Studio. Escolha um
arquivo Designer Report 1.0 (.mrd) ou MDocumento do LaudosUX (.json) de até
20 MB. O editor usa as variáveis nativas e os vínculos encontrados no arquivo.
Confira os vínculos próprios no modelo de origem. Na aba **Assistente de IA**, use **Associar modelo Modo Texto** para ler o
JSON com camposScript ou **Associar modelo Flex** para ler a DLL correspondente.
A associação é opcional, local e vale para o impresso aberto. O catálogo aceita números, textos, datas, listas, caixas de seleção, opções
e rótulos de saída. Campos calculados usam a variável do campo, sem executar
funções. O corpo descritivo tem vínculo próprio. Botões, títulos de seção e
campos JSON com impressão desativada ficam fora da lista. Em caso de colisão
na associação, prevalece a variável do sistema.

As abas **Todas**, **Sistema**, **Modelo** e **Sem vínculo** mostram totais
por origem. A busca filtra a aba ativa por nome, descrição, unidade ou seção,
sem alterar os totais. **Modelo** agrupa os campos por etiquetaPai na ordem
das etiquetas do JSON. Campos sem etiqueta aparecem em **Sem seção**.
**Sem vínculo** acompanha as referências usadas no impresso sem correspondência
no catálogo atual. Confira essa aba ao trocar de modelo. A ação **Medidas**
e a inserção relativa por voz continuam restritas aos campos numéricos.

Por exemplo, digite **Adicione o Volume do AE abaixo do Atrio esquerdo**.
O navegador procura o rótulo na primeira coluna, aceita acima ou abaixo e usa
a segunda coluna para o vínculo e a terceira para a unidade, quando indicada.
Se houver mais de uma linha com o mesmo nome, selecione a de referência.
Se faltar uma correspondência única no catálogo, escolha a variável ou associe
um modelo e gere novamente. Confira nome, variável e unidade antes de aplicar.
A linha herda a formatação, sem copiar limites. Tabelas Flex importadas
com estrutura protegida continuam bloqueadas para inserção de linhas.

Use **Baixar impresso** para obter o arquivo editado no formato original.
**Abrir MRD** também permite trocar de formato no editor independente.

## Como usar

1. Em **Modo voz**, confirme a revisão do modelo e clique em **Gerar impressão (MRD)**. O destino é o LaudosUX. No editor Flex, use a ação da barra do modelo para a DLL original ou a ação da conversão revisada para modo texto.
2. Comece pela matriz A4 ou use **Abrir MRD** com um arquivo do mesmo destino. O Flex aceita o formato textual Medware Designer Report 1.0 com CRLF. O UX aceita o JSON MDocumento de impressão, distinto do JSON de campos do modelo.
3. Cabeçalho, corpo e rodapé são editáveis na mesma folha. Clique no objeto para selecionar sua região. Escolha a página padrão pelo seletor para editar a continuação. A moldura indica a área de impressão. Em modelos com destinos identificados em VBScript, selecione o nome do impresso e confira se ele corresponde à guia. A escolha define o nome do download. Não altera eventos nem cadastra um vínculo no prontuário.
4. Selecione **Texto** ou **Tabela**. Use duplo clique para editar. Na tabela, selecione uma célula antes de trocar seu conteúdo. A pesquisa insere uma variável por elemento ou célula e substitui o conteúdo selecionado. Para título e valor, use duas caixas.
5. **Medidas** propõe campos numéricos ainda ausentes dos marcadores identificados. Revise as opções e aplique. A seleção inicia vazia quando houver mais de 25 candidatas. A tabela precisa caber na região atual. O corpo descritivo cede espaço à tabela na página inicial e continua pela página padrão.
6. **Prévia** mostra dados fictícios. O texto de exemplo é temporário. Confirme o layout e escolha **Baixar impresso**. O navegador baixa um arquivo independente. Guarde uma cópia antes de fechar.

Use Ctrl+C e Ctrl+V para copiar e colar textos e tabelas, Ctrl+Z e Ctrl+Y para desfazer e refazer. Em entradas de texto valem os atalhos do navegador.

## Assistente e regras de impressão

O painel à direita abre na aba **Assistente de IA**. Selecione um elemento na folha para contextualizar o pedido. **Inserir variável**, **Ajustar texto** e **Gerar seção** preenchem uma instrução editável. Complete o trecho entre colchetes. **Analisar modelo** inicia a revisão de vínculos. Use **Propriedades** para editar o elemento diretamente. Alternar entre as abas preserva a instrução e a proposta válida.

Em telas com menos de 1200 px, use **Inserir** ou **Assistente e propriedades** para abrir o painel desejado e Esc para recolhê-lo. O zoom **Página inteira** ajusta a folha à área disponível. As setas inferiores percorrem as páginas do impresso ou as folhas simuladas na prévia.

Digite ou clique no microfone, fale e pare o ditado. Revise a transcrição em português antes de escolher **Gerar proposta**. O navegador precisa oferecer reconhecimento de fala e acesso ao microfone. O botão **Revisar vínculos** solicita uma análise das variáveis do documento.

Para os demais pedidos, o Studio envia a instrução e a estrutura do impresso à rota `POST /api/studio/mrd/proposal`. A API usa o provedor Cursor do Modo Voz. Textos fixos fora do catálogo são ocultados, exceto unidades reconhecidas e palavras já fornecidas na instrução e o contexto omite o corpo do laudo e o arquivo bruto. A proposta exibe as operações antes da confirmação. Se houver alternativas, escolha uma e gere a proposta novamente. **Aplicar alteração** registra o conjunto em um único passo de desfazer. Editar o documento ou mudar a seleção invalida propostas pendentes. Se o serviço estiver indisponível, comandos simples de inserção, conferência e seleção de medidas podem ser atendidos localmente.

O LaudosUX resolve título, subtítulo e paginação durante a impressão. Os vínculos de agendamento incluem a data do exame, o número da execução, a data de nascimento, o sexo, a idade, o convênio e o solicitante. No Eco V2, confira a origem de VR_MATRICULA e VR_REGISTRO antes de substituir essas variáveis.


As operações compartilhadas estão em `utils/mrdActions.ts`. A integração usa `mrdSources.ts` para criar um catálogo por revisão e `mrdCodec.ts` para ler, validar e gravar. O corpo do Laudo 1 é dinâmico. O memo da primeira folha e o da continuação compartilham o vínculo. O conteúdo do TMODELO permanece na DLL. O texto descritivo do modo texto é resolvido no destino. Dados fictícios da prévia não entram no arquivo.

## Compatibilidade e assinatura

- No JSON de impressão do **LaudosUX**, o campo `variavel` das células de medidas próprias do modelo em modo texto usa o nome sem `VR_`, como `AO_SEIOS`, `AE` ou `MVE_INDEX`. Confira o JSON baixado. Se a versão do Studio exportar essas medidas com prefixo, ajuste apenas os respectivos vínculos `variavel` e confira os valores no PDF do UX. Preserve as variáveis nativas e o vínculo `VR_TEXTOLAUDO`. Para o Flex, mantenha as chaves efetivamente fornecidas pelo script.

- Cabeçalho, corpo e rodapé aparecem na mesma folha. Clique no elemento para editar sua região. Para inserir um elemento novo, escolha a região no seletor **Página** antes de inserir.
- Nas tabelas UX, os menus **Editar linha** e **Editar coluna** permitem inserir, duplicar, mover e remover. O conteúdo e a formatação acompanham cada célula. A estrutura de tabelas Flex importadas continua protegida.

- O leitor aceita matrizes Designer 1.0 que terminam após o último objeto completo da última página de impressão, sem a barra de fechamento. Uma página intermediária sem fechamento continua gerando erro.
- Quando o corpo do modelo já contém `<<VR_MEDICO>>`, abrir um impresso com uma caixa de texto avulsa para esse nome na primeira folha remove a repetição no rascunho. **Desfazer** restaura a caixa. A tabela de identificação do executante e os campos do solicitante são preservados. Baixe a cópia corrigida para usar no sistema.
- Na prévia, um bloco final com nome e CRM permanece com as duas últimas linhas descritivas quando há espaço na continuação. A regra inclui o traço da assinatura. A paginação final do RTF depende do motor de impressão de cada sistema.

## Limites da primeira versão

- O Studio não executa VBScript, SQL ou fórmulas. Dependências calculadas em tempo de execução exigem conferência do técnico. O reconhecimento de medidas no texto usa marcadores explícitos.
- A prévia estima a paginação em até 50 folhas. Não reproduz integralmente RTF, imagens e formas. Objetos especiais são preservados e sinalizados no editor.
- As tabelas Flex importadas permitem editar conteúdo e dimensões. Para alterar a quantidade de linhas e colunas no Flex, crie outra tabela. O formato Designer 2.0 está fora da primeira versão. O limite de arquivo é 20 MB.
- O Studio mantém a edição na sessão do modal. Não publica, não grava na DLL e não altera o cadastro dos impressos.

## Verificação local

Em `frontend/nuxt-app`, execute `node --experimental-strip-types --test tests/mrdActions.test.ts tests/mrdCodec.test.ts tests/mrdSources.test.mjs` e `npm run build`. O teste `node --experimental-strip-types tests/mrdEditor.browser.mjs` usa Chrome e Playwright. Para uma instalação externa, indique o módulo em `PLAYWRIGHT_MODULE`. Com `MRD_ECO_DIR` apontando para os JSONs do Eco V2, o teste verifica as cinco tabelas, o cabeçalho e o rodapé. Com `PAGFOTOS_ROOT` apontando para ClinicasWebMVC, o teste também carrega as rotinas reais de criação de página e o Quill em ambiente isolado.

Para homologar, vincule cópias dos impressos aos modelos de teste nos dois sistemas. Use cadastro fictício, confira variáveis do paciente e do médico, acentos, unidades e medidas. Imprima um texto curto e um texto que ultrapasse a primeira folha. Confira continuidade, cabeçalho e rodapé, ausência de duplicação e destino por guia. Verifique os resultados em PDF antes de liberar o uso.

### Consultar exemplos de comandos

Abra **O que posso fazer?** junto ao título do assistente. Busque por comando,
categoria, variável ou modo de execução. Selecione um texto ou uma célula
para ver exemplos de edição daquele elemento. Quando a tabela e o catálogo
permitem a inserção relativa, o guia usa a medida disponível e o rótulo da
linha selecionada. Os exemplos de ditado acompanham a seleção.

Clique num exemplo para preencher a instrução editável. Use **Gerar proposta**
e confira o resultado antes de aplicar. **Local** indica execução no navegador.
**IA com alternativa local** indica uma tentativa de IA seguida de recurso local
em caso de falha. **IA** indica necessidade do serviço de propostas.

### Excluir e mover medidas pelo nome

Use **Exclua Átrio Esquerdo** para remover a linha do impresso. Use **Mova
Átrio Esquerdo abaixo de Volume diastólico final do VE** para reposicionar
a linha em relação a outra, inclusive em outra tabela. **Acima**, **antes**
e **depois** também indicam a posição. O nome corresponde ao rótulo na
primeira coluna ou ao código de variável presente na linha. Para rótulos
repetidos, selecione a linha correspondente ou informe o código.

Os comandos são locais e geram uma proposta única. A transferência mantém
todas as células e adota a formatação da linha de referência no destino.
As tabelas precisam ter o mesmo número de colunas. A última linha de uma
tabela e a estrutura protegida de tabelas Flex importadas ficam preservadas.
Em telas com os painéis lado a lado, arraste a divisória do Assistente ou
use as setas com a divisória em foco para ajustar a largura.

### Chat e trabalho associado

O botão **Assistente Studio** apresenta as propostas e permite aprovar ou
cancelar pelo chat. Para sincronizar uma movimentação, abra o MRD pelo
rascunho salvo e solicite “Mova Átrio Esquerdo abaixo de Raiz Aórtica no
modelo e na impressão”. A referência precisa identificar uma linha e uma
medida em cada ambiente. Confira as duas operações. O editor valida o
impresso, exige a revisão esperada do trabalho e atualiza a folha após
a confirmação do servidor. Desfazer e refazer pela impressão também conferem
a revisão do modelo. O arquivo editado continua local e exige download.
Uma interrupção entre o salvamento do modelo e a atualização local exige
revisar o histórico do rascunho e o arquivo. Reabra pela revisão atual
antes de iniciar outra movimentação vinculada.

No chat do MRD, **Enviar mensagem** mantém a conversa aberta. Confirme ou
cancele a proposta no próprio chat. A instrução do painel tradicional
continua disponível para edição independente.

O MRD controla os dados exibidos na impressão. Solicitações de normalidade
consideram a tabela selecionada e distinguem valores já exibidos de uma
coluna ausente. Para incluir uma coluna em uma tabela editável, selecione-a
e diga “Adicionar coluna de normalidade”. A proposta insere o rótulo e
deixa os limites para preenchimento. Para editar regras clínicas, use
o modelo de laudo associado.

Para inserir uma variável do sistema pela conversa, use o nome ou o
código VR_ e indique uma linha de referência. Por exemplo, “Adicionar
mãe do paciente abaixo do solicitante”. Em tabelas de dados do paciente
com vários pares de rótulo e valor, a proposta mantém o mesmo par de
colunas da referência. Confira a proposta antes de aplicar.

Cada resposta do chat MRD indica sua origem. **Regras locais** identifica
o processamento no editor. **Composer 2.5** ou o nome do modelo configurado
identifica a proposta devolvida pela API. **Alternativa local após falha da IA**
indica que o editor conseguiu usar uma regra de reserva.
