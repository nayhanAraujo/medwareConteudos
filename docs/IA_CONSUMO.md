# IA e Consumo

## Acesso e escopo

Disponível na Biblioteca, aba Configurações, cartão **IA e Consumo**, em `/biblioteca/configuracoes/ia`. Somente administradores. O frontend oculta o cartão e protege a rota; a API exige autenticação e consulta `USUARIO` em cada requisição para confirmar perfil `admin` e `STATUS=-1`. Um token antigo de administrador não contorna a desativação ou mudança de perfil no banco.

O painel é de consulta. Não altera configurações, não testa credenciais e não chama provedores. Não cria tabelas, índices ou migrações. Nenhum script de banco é necessário para esta entrega.

## Inventário

`GET /api/web/ia/integracoes` retorna somente módulo, finalidade, provedor, modelo/deployment configurado, estado da configuração e cobertura do histórico. A seleção segue a resolução atual de provedores da aplicação:

| Integração | Provedor / modelo |
| --- | --- |
| Studio: conversão de imagens | Cursor, Azure OpenAI ou simulado, conforme `Conversion:Provider` |
| Studio: edição por voz e estruturação | Cursor ou simulado, conforme `Voice:Provider` |
| Studio: voz em tempo real | xAI, conforme `RealtimeVoice` |
| Studio: transcrição | OpenAI/Whisper quando selecionado no servidor; nos demais casos, sem transcrição de áudio pelo servidor |
| Orçamentos: classificação e análise | Cursor; modelo próprio de `OrcamentoAi` |
| Azure OpenAI | Conversor ainda não implementado; deployment não comprova o modelo subjacente |
| Pesquisas da Biblioteca | Integração com Flask legado; modelo não informado pela API .NET |

Sem configuração explícita, o registro de serviços escolhe Cursor para conversão/voz e Whisper para transcrição. Esses valores podem diferir dos defaults das classes de opções. O inventário acompanha o registro efetivo. A API não retorna chaves, URLs privadas, caminhos de bridges ou valores integrais da configuração.

“Configurado” significa apenas que os campos locais necessários estão presentes. Não comprova autenticação, saldo, conectividade ou disponibilidade. Estados: configurado, configuração incompleta, desabilitado, não implementado e legado. O inventário atual e os modelos históricos são fontes diferentes: alterar a configuração não reescreve o histórico.

## Histórico agregado

`GET /api/web/ia/consumo?from=2026-12-01&to=2026-12-13&module=orcamentos&provider=cursor&model=...`

- `from` e `to`: datas inclusivas em Brasília (`America/Sao_Paulo`), entre 1 e 366 dias. Sem datas, últimos 30 dias do calendário de Brasília, incluindo hoje. Atalhos de 7, 30 e 90 dias no frontend.
- `module`, `provider` e `model`: opcionais. O seletor de modelo usa os valores persistidos no período, antes do filtro de modelo.
- A consulta converte os limites para UTC e seleciona por `DTHRCRIACAO >= início` e `< início do dia seguinte ao fim`. Respeita também as transições históricas de horário de verão.
- Fonte única: metadados já existentes de `ORCAMENTOANALISE`. A integração que origina esses registros é Cursor; a tabela não contém uma coluna histórica de provedor. Não há atribuição a outros provedores nem combinação com logs de outros módulos.
- Total: número de registros de análise. Classificação e análise são contadas separadamente quando gravadas como registros distintos. Não equivale a quantidade de orçamentos, chamadas externas, tentativas ou requisições faturadas.
- Status: situação atual dos registros no momento da consulta (`pendente`, `executando`, `concluida`, `erro`, `cancelada`, `aplicada`). Não reconstrói transições nem contabiliza mudanças pela data em que ocorreram.
- Agrupamentos: modelo persistido e etapa (`classificacao` / `analise`), com contagens por status.
- Evolução diária: quantidade criada em cada dia de Brasília, incluindo dias sem registros dentro do período.
- Tempo médio de processamento: média de `DTHRFIM - DTHRINICIO`, somente em registros concluídos ou aplicados com ambos os horários e duração não negativa. A resposta inclui a quantidade da amostra. Sem amostra, o valor é `null`. Não inclui espera em fila nem é medida de faturamento.
- Última criação: maior `DTHRCRIACAO` dentre os registros filtrados, em UTC no contrato e Brasília na tela.

Os modelos e totais são consultados na mesma transação snapshot. A leitura transmite apenas metadados para o agregador da API, mantendo a memória proporcional aos grupos e dias. Nenhum identificador de execução, orçamento, usuário, prompt, anexo, entrada, resultado ou mensagem de erro de análise é selecionado ou devolvido.

Tokens e custos não são registrados nas integrações atuais. São apresentados como **Não registrados**, sem estimativas. O tempo médio também não permite inferir esses valores.

## Estados e atualização

| Estado da fonte | Comportamento |
| --- | --- |
| `disponivel` | Histórico consultado; zero é um resultado válido para um período/filtro sem registros |
| `indisponivel` | Módulo/provedor sem histórico coberto; resumo `null`, sem representar indisponibilidade como zero |
| `ausente` | Tabela histórica não instalada; resumo `null`, nenhuma criação automática |
| `erro` | Falha de conexão ou esquema incompatível; mensagem sanitizada e resumo `null` |

Studio, Pesquisas e provedores sem fonte persistida mostram **Histórico não disponível**. Falha no inventário e falha no histórico são independentes. A tela carrega ao entrar e permite atualização manual; não faz polling nem chamadas automáticas aos provedores. Os filtros precisam ser aplicados; a descrição dos resultados identifica o último filtro aplicado. Respostas antigas são ignoradas após uma nova consulta ou saída da página. Erros não deixam totais anteriores aparentarem pertencer ao novo filtro.

Os dois endpoints enviam `Cache-Control: no-store`. Filtros inválidos retornam HTTP 400; autenticação ausente retorna 401; usuário sem perfil administrador ativo retorna 403.

## Validação local

- `dotnet test backend/ConversorHtml.Tests --artifacts-path .codex-build/ia-consumo --filter FullyQualifiedName~IaConsumoTests`
- Para incluir Firebird embarcado: definir `PUBLICACAO_TEST_FBCLIENT` com o caminho da biblioteca cliente. O teste cria e remove um banco temporário exclusivo; não usa o banco operacional.
- `node --experimental-strip-types --test tests/iaConsumo.test.ts` na pasta do frontend.
- `node tests/iaConsumo.browser.mjs` com frontend local em execução. `PLAYWRIGHT_MODULE` aceita a instalação local de Playwright; `IA_TEST_URL` altera a origem de teste. Todas as chamadas de API desse teste de navegador são interceptadas com dados fictícios.
- Build da API e `npm run build` do frontend.

Em 13/12/2026, passaram os builds da API e do frontend, os três testes focados da API (incluindo o teste HTTP/Firebird temporário), os dois testes de datas/filtros do frontend e o roteiro de navegador com API simulada, inclusive sobre o build de produção em preview isolado. Conferidos desktop/celular de 320 a 1440 px, temas claro/escuro, contraste dos controles, navegação por teclado, erros e acesso exclusivo de administrador. Os ajustes de cor dos controles são locais ao painel e respeitam a camada `base` para superar as classes importantes do Bootstrap sem alterar outras telas.

Publicação e verificação no ambiente de destino são etapas posteriores; esta entrega não reinicia os serviços existentes.
