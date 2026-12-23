# Regras compartilhadas — CONTEUDOS REFATORACAO C#

## Finalidade e local

Este arquivo é o ponto de entrada compartilhado das decisões e referências deste projeto para as duas contas do Codex e todos os chats que acessam esta mesma pasta.

Caminho canônico: REGRAS_COMPARTILHADAS.md na raiz do projeto.

## Manutenção em cada ajuste

- Leia este arquivo e as instruções aplicáveis antes de trabalhar.
- Ao concluir cada ajuste solicitado, registre aqui a data, o assunto, a decisão duradoura e a referência do arquivo ou manual atualizado. Registre o estado da entrega e as pendências que afetem a continuidade.
- Para uma mudança sem nova regra duradoura, acrescente uma linha breve de continuidade com o resultado e a referência afetada.
- Consolide a regra vigente na seção correspondente. Identifique expressamente a regra substituída quando houver mudança de decisão.
- Mantenha detalhes de domínio nos manuais específicos já existentes e inclua o caminho aqui.
- Registre validações e limitações conforme a evidência disponível. Pedidos, propostas e encaminhamentos aguardam confirmação antes de serem descritos como implementados ou publicados.
- Antes de salvar, releia o arquivo e preserve contribuições feitas por outros chats. Se o arquivo mudou durante o trabalho, reaplique sua atualização sobre a versão mais recente.
- Em tarefas com várias raízes, consulte e atualize o registro de cada projeto efetivamente afetado.
- Registre somente informações necessárias à continuidade. Mantenha senhas, tokens e dados pessoais sensíveis nos locais próprios.

## Referências vigentes

- [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md)
- [docs/PADRAO_BANCO_DADOS.md](docs/PADRAO_BANCO_DADOS.md)
- [docs/STUDIO_RASCUNHOS.md](docs/STUDIO_RASCUNHOS.md)
- [docs/IA_CONSUMO.md](docs/IA_CONSUMO.md)

## Decisões e continuidade

- 13/12/2026 — Validação posterior da integração `ia-consumo`: 4 testes aprovados, zero falhas/ignorados, com Firebird 5 embedded em bancos temporários exclusivos. Cobertos migrador geral repetido, SQL completo via isql, preservação de dados, precisão decimal, idempotência e recusa de esquema incompatível. Compilação isolada em `obj` para não parar a API local; saída externa anterior impediu dois testes de localizar o SQL, resolvido mantendo os artefatos sob a raiz. Nenhum banco operacional ou produção alterado e nenhum commit realizado. Restore sinalizou NU1903 em Microsoft.Bcl.Cryptography 10.0.2, pendente de análise separada.

- 13/12/2026 — `DatabaseMigrations.RunAsync` passou a incluir `ia-consumo` no comando `--migrate-database` usado pelo deploy, sem DDL no startup normal. O teste de integração do migrador verifica a criação e repetição da tabela/índice. Provisionamento manual da fila privada persistente, ACL restrita ao pool da API e configuração em SecretsFile descritos em [IA e Consumo](docs/IA_CONSUMO.md#pasta-privada-no-iis-provisionamento-manual). A fila é intermediária; Firebird é o destino definitivo. Diff conferido; teste de integração/build não executados nesta entrega. Nenhum banco operacional, servidor ou deploy alterado; validação executável e publicação pendentes.

- 13/12/2026 — Ampliado [IA e Consumo](docs/IA_CONSUMO.md): a restrição anterior a métricas de Orçamentos foi substituída por histórico central em `IACONSUMO`, separado de `ORCAMENTOANALISE`. Studio/Cursor, transcrição OpenAI, respostas xAI e Orçamentos registram tentativas com tokens e custos somente quando informados pelo provedor; ausência permanece nula, moedas não se misturam e custos usam decimal exato. Fila durável privada no servidor, limitada e idempotente, com repetição e sinalização de cobertura incompleta. Teste manual de credenciais exclusivo de administrador ativo consulta catálogo autenticado, sem geração, com timeout/limite por provedor e resultado sanitizado; não comprova geração ou áudio. Pesquisas Flask continua sem coleta por depender de código externo. Gerados SQL repetível e comando explícito `--migrate-ia-consumo`; nenhum banco operacional ou chave real foi exercitado. Builds e testes focados passaram com Firebird temporário, respostas simuladas, bridges fictícios e navegador sobre build de produção nos dois temas e no celular. O painel inicial já está em produção conforme informado pelo usuário; esta ampliação, a migração e o provisionamento da pasta privada ainda aguardam implantação autorizada. Não executar DDL automaticamente no startup nem registrar dados clínicos ou credenciais. Pacote de produção inclui helpers, SQL e manual.

- 13/12/2026 — O [editor MRD](docs/STUDIO_MRD.md#compatibilidade-e-assinatura) permite editar cabeçalho, corpo e rodapé na mesma folha e organiza linhas e colunas de tabelas UX preservando a formatação das células. O Chrome comparou 184 células de dois arquivos Eco V2 com o PagFotos.js. A edição das duas regiões e 21 testes focados passaram. Impressão em PDF no destino ainda pendente.

- 10/12/2026 — Criado o ponto de entrada compartilhado e sua referência no AGENTS.md. As regras existentes permanecem nas fontes indicadas. O histórico anterior deve ser conferido nos manuais e nos resumos exportados ao retomar cada assunto.

- 10/12/2026 — Verificados AGENTS.md, RESUMO_CONTEXTO.md e todos os blocos de PROMPTS_RETOMADA.md. As referências resolvem para este mesmo arquivo; orientação de leitura e atualização a cada ajuste conferida. Nenhuma divergência de destino encontrada.

- 11/12/2026 — Adicionada ao AGENTS.md a orientação de sugerir uma única próxima mensagem ao concluir uma tarefa com continuação relevante, baseada nas pendências reais e decisões do usuário, aguardando seu envio antes de iniciar a continuação.

- 11/12/2026 — Configurado no AGENTS.md o esclarecimento automático de funcionalidades novas e mudanças importantes com grilling, entrevista usada por grill-me. Confirmação integrada ao planejamento existente, reaproveitando decisões e autorizações da demanda; ajustes pontuais seguem o fluxo normal.

- 11/12/2026 — Atualizados RESUMO_CONTEXTO.md e todos os blocos de PROMPTS_RETOMADA.md na pasta de exportação deste projeto, incluindo o mesmo fluxo de esclarecimento automático com grilling/grill-me definido no AGENTS.md. Conteúdo anterior e caminhos das regras preservados.

- 11/12/2026 — O editor HTML do Studio exige escolher e confirmar a posição estrutural ao adicionar ou mover visualmente uma medida. Prévia e seletor usam os mesmos destinos reconhecidos. O rascunho HTML é salvo no navegador e a impressão segue as regras do modelo. Fluxo no [manual do Studio](docs/STUDIO_RASCUNHOS.md#posicionar-medidas-no-editor-html). Validados no Chrome a movimentação do Anel aórtico no Geometry Prime e a inclusão de Cintura em HTML válido. A validação da API manteve os mesmos 83 diagnósticos do Geometry Prime e aprovou a inclusão. O importador e o motor de impressão Legacy do Laudos UX foram exercitados com dados fictícios em um navegador isolado. A homologação pela aplicação autenticada com banco de teste permanece pendente.

- 11/12/2026 — A prévia do Geometry Prime implementa os controles de Detalhes e expansão do modelo dentro do Studio. Os ícones de Sobre este laudo são incluídos no frontend. O iframe mantém o isolamento de scripts e chamadas externas. Durante o posicionamento, a prévia mostra temporariamente os destinos das seções recolhidas. Comportamento registrado no [manual do Studio](docs/STUDIO_RASCUNHOS.md#posicionar-medidas-no-editor-html) e verificado no Chrome com o modelo real.

- 11/12/2026 — O modo voz do Studio permite organizar medidas com duas pinças independentes e revisar as posições antes de aplicar o conjunto. A organização visual permanece durante a pausa da câmera no editor aberto. Fluxo e roteiro de homologação no [manual de voz](docs/STUDIO_VOZ_GUIADO.md#piloto-de-edição-com-gestos). Pendente a validação com câmera e microfone reais.

- 11/12/2026 — Laudos Flex ganhou conversão estruturada para JSON Modo Texto com revisão antes do download ou da importação em trabalho temporário. Pendências de equivalência bloqueiam o JSON. Tabelas VN simples com saída em rótulo preservam o máximo exclusivo e a prioridade da primeira faixa. Faixas estendidas, opções especiais e controles fora do subconjunto continuam pendentes. Consulte o [manual do Studio](docs/STUDIO_RASCUNHOS.md#converter-um-modelo-flex-para-modo-texto). Homologação autenticada e validação de impressão real no Laudos UX seguem pendentes.

- 11/12/2026 — O editor guiado por etapas aceita “Olá, assistente” para ditar e “Aplicar alteração” como fala separada para confirmar pelo botão existente. Fluxo e permissão do microfone no [manual de voz](docs/STUDIO_VOZ_GUIADO.md#ditado-por-etapas-com-palavra-de-ativação). Pendente homologação com microfone real.

- 11/12/2026 — A prévia dos gestos projeta as linhas nas colunas e compartilha a ordem com a revisão. O ✓ verde indica encaixe proposto. Aceite com webcam e medição a 60 FPS pendentes. Ver [manual de voz](docs/STUDIO_VOZ_GUIADO.md#arraste-holográfico-nas-colunas).

- 12/12/2026 — No Studio Voz, a linha acompanha a pinça e o encaixe mantém o destino filtrado. A área de apoio substitui os cartões soltos sobre o modelo. O ✓ indica prévia, com desfazer antes da aplicação em lote. Testes focados e simulação no Chrome nos dois temas passaram. Pendentes câmera, microfone e 60 FPS em sessão real. Ver [manual de voz](docs/STUDIO_VOZ_GUIADO.md#arraste-holográfico-nas-colunas).

- 12/12/2026 — Corrigida a oscilação de posições pendentes no Studio Voz. A medição preserva a animação corrente e tolera arredondamento de margens fracionárias. 53 testes passaram e a reativação simulada com rolagem ficou estável no Chrome. Pendente validação com webcam real. [Roteiro de estabilidade](docs/STUDIO_VOZ_GUIADO.md#arraste-holográfico-nas-colunas).

- 13/12/2026 — [Editor de impressão MRD do Studio](docs/STUDIO_MRD.md) integrado ao modo voz, à DLL Flex e à conversão revisada. Baixar JSON MDocumento para UX e Designer 1.0 para Flex. Preservar o vínculo do corpo na continuação e validar o destino antes do download. Build local e 129 testes passaram. Chrome, renderizador isolado PagFotos com Quill e abertura no Designer 2.10 conferidos. Os 168 arquivos 1.0 da amostra voltaram idênticos. Formato 2.0 sem suporte. Pendente impressão de ponta a ponta em homologação. Sem publicação.

- 13/12/2026 — [Studio MRD](docs/STUDIO_MRD.md#compatibilidade-e-assinatura) aceita o fim de arquivo após a geometria completa do último objeto, evita a caixa avulsa de VR_MEDICO quando o nome já vem do corpo e mantém o bloco final de CRM junto ao texto na prévia. Reteste local de 127 MRDs da pasta C# com reexportação idêntica e reabertura após edição. Impressão em PDF nos prontuários ainda pendente.

- 13/12/2026 — Implementado o painel [IA e Consumo](docs/IA_CONSUMO.md), em Biblioteca → Configurações, exclusivo para administradores ativos, com revalidação no banco em cada requisição. Inventário sanitizado dos provedores/modelos e métricas agregadas somente do histórico persistido de Orçamentos; demais módulos sem histórico disponível. Tokens e custos não registrados, sem estimativas ou listagem de execuções. Períodos inclusivos de Brasília, até 366 dias; duração média apenas de concluídas/aplicadas com horários válidos. Nenhuma migração, chamada a provedor ou publicação. Builds da API/frontend e testes focados passaram em Firebird temporário e navegador com API simulada, incluindo bloqueios, filtros, estados vazios/falhas, temas, contraste e mobile; build de produção também conferido no navegador. Publicação conjunta de API/frontend e conferência no destino pendentes.
- 13/12/2026 — [Editor MRD do Studio](docs/STUDIO_MRD.md) reúne cabeçalho, corpo e rodapé na mesma folha, com geometria comparada ao PagFotos/Editar e edição estrutural de tabelas UX. O assistente recebe texto ou ditado revisável e solicita propostas estruturadas em /api/studio/mrd/proposal. Validar antes de aplicar e desfazer em uma operação. Manter scripts e conteúdo clínico fora do contexto automático. Pendências de homologação incluem impressão real, microfone físico e confirmação de VR_MATRICULA e VR_REGISTRO no Eco V2.

- 14/12/2026 — Corrigida a lista permitida de `tools/production/Build-Package.ps1` para incluir explicitamente `docs/sql/scripts/2026-12-13-iaconsumo.sql` e `docs/IA_CONSUMO.md` no staging. `Test-PackageSource.ps1` validou as duas ramificações reais (archive/HEAD e WorkingTree) em repositório temporário, com hashes preservados, caminhos Windows aceitos e arquivos privados/backups bloqueados. Nenhum build completo, banco, deploy ou commit executado nesta correção; publicar a correção e repetir o pipeline permanece pendente.

- 13/12/2026 — A [importação JSON do Studio Voz](docs/STUDIO_IMPORTACAO_JSON.md#preservação-e-edição) usa `linha` dentro de cada coluna nas prévias e no editor, inclusive ao reabrir rascunhos. Usa `ordem` quando falta uma linha válida. Movimentos gravam as linhas das colunas afetadas para manter a posição no Laudos UX. Validados 91 testes .NET com Firebird 5 temporário, 27 testes frontend e build Nuxt. O Ecodopplercardiograma 2023 Funcional Studio passou pelo cenário de reordenação, reversão e reimportação. SHA-256 do original conferido. Pendente homologação visual nas aplicações autenticadas.

- 13/12/2026 — O [Assistente de impressão MRD](docs/STUDIO_MRD.md#assistente-e-regras-de-impressão) fica centralizado acima da folha no modo de edição. A lateral esquerda reúne as ferramentas de inserção.

- 13/12/2026 — O [manual do Studio MRD](docs/STUDIO_MRD.md#compatibilidade-e-assinatura) orienta conferir o JSON de saída do UX e usar nas medidas próprias do modo texto a chave sem `VR_`. Variáveis nativas e vínculo do corpo seguem os contratos do destino. Documentação atualizada, código do exportador preservado.

- 13/12/2026 — O [editor MRD](docs/STUDIO_MRD.md#assistente-e-regras-de-impressão) abre o assistente à direita da folha e compartilha o painel com Propriedades. Seleção simples mantém a aba, duplo clique abre edição. As três ações de composição preenchem a instrução e Analisar modelo revisa vínculos. Validados 23 testes MRD e os fluxos UX e Flex no Chrome com dados sintéticos e ditado simulado. Pendentes microfone físico e impressão real.

- 13/12/2026 — Adicionado Editor MRD no menu e no início do Studio em /studio/mrd, com permissões visualizar e converter. Abertura independente de Designer 1.0 e MDocumento, com catálogo nativo e variáveis encontradas no arquivo. [Manual MRD](docs/STUDIO_MRD.md#abrir-um-impresso-diretamente). Chrome validou abertura, edição, download e reabertura com dados sintéticos em ambos os formatos. Homologação autenticada pendente.

- 14/12/2026 — [Assistente MRD isolado](docs/STUDIO_MRD.md#abrir-um-impresso-diretamente) associa medidas numéricas do modelo correspondente sem executar scripts. Inserções relativas por rótulo são propostas localmente com escolha explícita para vínculos incertos. Preservar a ocultação de textos privados e distinguir falhas do provedor sem expor respostas brutas. Teste opcional do navegador com MRD_V3 apontando para um MDocumento de teste e catálogo sintético.

- 14/12/2026 — Corrigida a sincronização de `IaConsumptionTests.ReplayDoesNotBlockNewEventsAndFailuresLeaveDurableBacklog`: conferir a gravação inicial, aguardar entrada real no store ou término antecipado do replay e exigir nova gravação durável enquanto o replay permanece bloqueado. Liberação e espera do replay em finally antes de remover a fixture. Eliminadas as janelas arbitrárias de dois segundos; limite de cinco segundos da aplicação inalterado. Seis testes da classe e cinco repetições adicionais do cenário passaram, sem falhas/ignorados. O timeout observado no agente não foi reproduzido localmente; a correção elimina a dependência temporal identificada sem atribuir causa externa não comprovada. Sem banco operacional, deploy ou commit; repetir CI após publicação permanece pendente.

- 14/12/2026 — [Catálogo do Editor MRD](docs/STUDIO_MRD.md#abrir-um-impresso-diretamente) separa Todas, Sistema, Modelo e Sem vínculo. A associação local passa a incluir campos imprimíveis não numéricos. Preservar seções por etiquetaPai, precedência das nativas no editor isolado e seleção exclusivamente numérica para ações de medidas. Validação opcional com MRD_V3 e MRD_V3_SCRIPT.

- 14/12/2026 — [Guia de comandos do Assistente de Impressão](docs/STUDIO_MRD.md#consultar-exemplos-de-comandos) filtra exemplos por texto, categoria e modo de execução, usa o catálogo e a seleção e preenche a instrução para revisão. Manter a indicação de execução local, por IA ou com alternativa local alinhada ao fluxo real.

- 14/12/2026 — [Assistente MRD](docs/STUDIO_MRD.md#excluir-e-mover-medidas-pelo-nome) gera uma proposta local para excluir ou mover linhas pelo rótulo ou código, inclusive entre tabelas com o mesmo número de colunas. Mantém revisão e aplicação atômicas e inclui exemplos contextuais. A divisória do painel direito aceita redimensionamento por ponteiro e teclado no layout desktop.

- 14/12/2026 — [IA e Consumo](docs/IA_CONSUMO.md#leitura-do-painel) abre em Consumo e separa Integrações e testes de Análises de Orçamentos. Comparações agregadas no frontend mantêm moedas, cobertura e modelos solicitados e retornados distintos. Sem alterações de API, autorização ou banco. Build, sete testes unitários e navegador com API simulada passaram em ambos os temas de 320 a 1440 px. Publicação e validação no destino pendentes.

- 14/12/2026 — Automações fica acessível por **Biblioteca → Configurações → Automações**, com cartão exclusivo de administradores e destino `/automacoes`. Sem entrada própria na sidebar; rotas, permissões e integração ChatFast preservadas. Referência: [manual ChatFast](docs/AUTOMACOES_CHATFAST.md#entrega-e-limites-operacionais). Oito testes focados e build Nuxt aprovados; conferência visual autenticada e publicação pendentes. Nenhum banco, envio ou rotina alterado.

- 14/12/2026 — [Assistente conversacional](docs/STUDIO_RASCUNHOS.md#assistente-conversacional) compartilha chat entre rascunhos, voz por etapas, Flex e MRD. Aplicar o migrador de rascunhos para STUDIOCONVERSA. Histórico por proprietário com versão independente. Validar operações do chat na revisão atual, preservar referências clínicas e restringir troca de tokens de fórmula a formulas/editar. O [MRD vinculado](docs/STUDIO_MRD.md#chat-e-trabalho-associado) coordena movimentação com o modelo. Pendências de homologação incluem Cursor real, microfone físico e implantação autenticada. Foram usados bancos temporários isolados.

- 14/12/2026 — [Chat do MRD](docs/STUDIO_MRD.md#chat-e-trabalho-associado) mantém a conversa aberta ao receber mensagens. Normalidades usam a seleção do impresso, com proposta de coluna em tabelas editáveis e distinção entre valor impresso e regra do modelo de laudo.

- 14/12/2026 — [Assistente MRD](docs/STUDIO_MRD.md#chat-e-trabalho-associado) insere variáveis nativas por nome ou código acima ou abaixo de uma referência, preservando o par de colunas em tabelas de cadastro. Validado no Ecocardiograma V3 com Solicitante e Matric.

- 14/12/2026 — [Chat do MRD](docs/STUDIO_MRD.md#chat-e-trabalho-associado) identifica a origem de cada resposta. A API informa o modelo configurado e o editor distingue regras locais, alternativa local e falha sem alternativa.

- 22/12/2026 — [Responder por voz](docs/STUDIO_VOZ_GUIADO.md#responder-por-voz) começa desligado nos dois modos. A confirmação usa frases fixas do Grok TTS vinculadas à alteração efetiva e à fala atual. Testes simulados aprovados. Pendente validação com microfone e xAI reais.

- 23/12/2026 — [Consumo de voz do Studio](docs/IA_CONSUMO.md#consumo-de-voz-do-studio) separa Conversação contínua de Responder por voz. Registra a duração uma vez por WebSocket aberto, fora da contagem de respostas, e os caracteres das chamadas de síntese. As estimativas em USD usam as tarifas públicas da xAI e ficam separadas dos custos informados. A etapa repetível `ia-consumo` acrescenta `CARACTERESENTRADA` sem reconstruir dados antigos. Validados 56 testes .NET com Firebird temporário, sete testes frontend e navegador com APIs simuladas. Aplicação no servidor, build completo do Nuxt e conciliação com a xAI pendentes.
