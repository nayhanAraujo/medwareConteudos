# IA e Consumo

## Acesso e escopo

Disponível na Biblioteca, aba Configurações, cartão **IA e Consumo**, em `/biblioteca/configuracoes/ia`. Somente administradores. O frontend oculta o cartão e protege a rota; a API exige autenticação e consulta `USUARIO` em cada requisição para confirmar perfil `admin` e `STATUS=-1`. Um token antigo de administrador não contorna a desativação ou mudança de perfil no banco.

O painel consulta dois históricos independentes e permite testar manualmente as credenciais configuradas no servidor. Não permite editar chaves. A coleta central exige a migração explícita de `IACONSUMO`, descrita abaixo; a listagem antiga de análises de Orçamentos continua compatível.

## Leitura do painel

**Consumo** abre com os últimos 30 dias em Brasília. Escolha 7, 30 ou 90 dias ou ajuste as datas, o módulo e o provedor. Em **Mais filtros**, selecione o modelo, a operação e a inclusão dos testes de conexão. Use **Aplicar** para atualizar a consulta ou **Limpar** para voltar ao padrão. Trocar de aba preserva os resultados e filtros da página.

A taxa de falhas divide as falhas por todas as tentativas registradas, incluindo cancelamentos no denominador. Sem tentativas, a taxa fica sem dados. O gráfico e a tabela diária mostram os dias com registros. Compare por módulo, provedor, operação ou par de modelos solicitado e retornado. O detalhamento de tokens mostra a cobertura de cada categoria. Custos informados permanecem separados por moeda.

### Consumo de voz do Studio

Em **Mais filtros**, escolha **Conversação contínua** ou **Responder por voz** e clique em **Aplicar**. A seção **Voz do Studio** mostra uso registrado, custo estimado em USD e custo informado pelo provedor em colunas próprias.

- **Conversação contínua** registra uma sessão em `realtime-sessao`, da abertura até o encerramento do WebSocket, inclusive nas sessões sem respostas. Pausas com a conexão ainda aberta entram no tempo. A estimativa usa US$ 0,08 por minuto observado. Os eventos `realtime-resposta` continuam representando respostas individuais com seus tokens e, quando disponível, seu custo informado. Sessões não aumentam a contagem de tentativas e não duplicam tokens. [Tarifa Speech to Speech](https://docs.grok.com/developers/models/speech-to-speech)
- **Responder por voz** registra chamadas `realtime-tts` e a quantidade de caracteres enviados. A estimativa usa US$ 15 por milhão de caracteres nas chamadas que geraram áudio com sucesso. Confirmações reaproveitadas do cache não geram chamada nem custo estimado. [Tarifa Text to Speech](https://docs.grok.com/developers/models/text-to-speech)
- Períodos são atribuídos pela data de início em Brasília. A estimativa cobre apenas as medições disponíveis, sem reconstruir duração ou caracteres anteriores à coleta. O registro da sessão é finalizado no encerramento. Se a API for interrompida abruptamente, uma sessão em andamento pode ficar sem registro.
- Os valores estimados não compõem a coluna de custo informado pelo provedor. Para conferir a cobrança efetiva, use o [Usage Explorer da xAI](https://docs.grok.com/console/usage).

**Integrações e testes** reúne o inventário e a verificação manual. **Análises de Orçamentos** mantém filtros e contagens próprios. Uma análise pode envolver mais de uma tentativa.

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

Esse histórico antigo não contém tokens ou custos. Esses valores não são reconstruídos e não devem ser inferidos pela duração. As novas chamadas ficam no histórico central, separado das análises.

## Estados e atualização

| Estado da fonte | Comportamento |
| --- | --- |
| `disponivel` | Histórico consultado; zero é um resultado válido para um período/filtro sem registros |
| `indisponivel` | Módulo/provedor sem histórico coberto; resumo `null`, sem representar indisponibilidade como zero |
| `ausente` | Tabela histórica não instalada; resumo `null`, nenhuma criação automática |
| `erro` | Falha de conexão ou esquema incompatível; mensagem sanitizada e resumo `null` |

Na consulta antiga de análises, somente Orçamentos tem cobertura. A coleta central abaixo cobre as integrações instrumentadas, a partir da ativação. Pesquisas permanece sem coleta: o frontend abre um serviço Flask fora desta workspace, e `/api/web/agente/status` apenas informa configuração, sem executar ou receber respostas de IA. Mock, navegador e conversor Azure ainda não implementado não geram consumo de provedor neste servidor.

Falhas no inventário, nas chamadas e nas análises são independentes. A tela carrega ao entrar e permite atualização manual; não faz polling nem testes automáticos de chaves. Os filtros precisam ser aplicados; a descrição dos resultados identifica o último filtro aplicado. Respostas antigas são ignoradas após uma nova consulta ou saída da página. Erros não deixam totais anteriores aparentarem pertencer ao novo filtro.

Os endpoints enviam `Cache-Control: no-store`. Filtros inválidos retornam HTTP 400; autenticação ausente retorna 401; usuário sem perfil administrador ativo retorna 403, inclusive nos testes de credenciais.

## Registro central de chamadas

`GET /api/web/ia/chamadas` aceita `from`, `to`, `module`, `provider`, `model`, `operation` e `tests=exclude|include|only`. O padrão exclui testes de conexão; essa classificação não representa o ambiente de implantação. Os limites de período e o fuso são os mesmos da consulta antiga; aqui o recorte é por `DTHRINICIO`, não pela criação de uma análise comercial. A operação `realtime-sessao` inclui também `realtime-resposta` e `realtime-conexao` para consultar o fluxo completo de conversação contínua. O objeto `voice` devolve medições agregadas e estimativas separadas de `summary.costs`.

Cada tentativa instrumentada produz um evento final com identificador próprio, módulo, operação, provedor, modelo solicitado, modelo retornado quando disponível, horários UTC, resultado, identificador opaco do provedor e versão do adaptador. Uma nova tentativa do provedor recebe outro identificador; repetir a persistência do mesmo evento não duplica a chamada. Conflitos são rejeitados e sinalizados.

São instrumentados os bridges Cursor de conversão, edição/estruturação por voz e propostas MRD, o bridge de classificação/análise de Orçamentos, a transcrição OpenAI e as respostas de voz em tempo real xAI. Eventos de streaming parciais não são somados aos eventos finais. IDs de resposta final impedem gravação duplicada na mesma sessão. Interrupções sem metadados finais não ganham tokens ou custos presumidos.

No Cursor, a unidade é uma execução nova do SDK, que pode envolver várias interações internas. Não interpretar essa contagem como quantidade exata de requisições HTTP ou inferências internas. Quando o SDK oferece `getUsage()`, o bridge consulta o faturamento do agente dedicado com espera limitada; `chargedCents` representa centavos de dólar efetivamente cobrados segundo o contrato do SDK, convertido exatamente para USD. `rawCostCents` e preços de catálogo não são usados. O faturamento pode chegar depois da resposta; ausência ou timeout permanecem sem custo informado, sem preenchimento estimado.

`IACONSUMO` contém somente metadados operacionais. Não contém chave, prompt, instrução, documento, nome de paciente, áudio, transcrição, resultado clínico, resposta bruta ou mensagem bruta de erro. Não existe endpoint para listar execuções individuais nesse painel.

- Tokens de entrada, saída e total são independentes e anuláveis. Cache, raciocínio e áudio são detalhamentos separados: não adicionar esses detalhes novamente ao total.
- Ausência é `null`, exibida como **Não informado pelo provedor**. Zero somente quando explicitamente retornado.
- Cada métrica informa a quantidade de chamadas com amostra, para distinguir uma soma parcial da cobertura integral.
- Não calcular tokens por caracteres, palavras, arquivos, áudio ou duração.
- O custo informado exige valor e moeda retornados pelo provedor. As estimativas de voz usam as tarifas e medições da seção anterior, sem preencher o custo informado.
- Dinheiro usa `DECIMAL(28,12)` no banco e `decimal` no servidor, sem arredondamento silencioso. Custos agregados são separados por moeda e serializados como texto decimal para preservar precisão no navegador.
- A duração mede o intervalo observado pela integração, podendo incluir bridge e rede. Não representa tempo faturado.
- As métricas antigas de `ORCAMENTOANALISE` não são somadas a `IACONSUMO`: uma análise comercial pode envolver múltiplas chamadas.

O inventário usa `usageHistory=chamadas` para indicar instrumentação; isso não comprova que a migração já esteja instalada ou que todos os campos sejam fornecidos pelo provedor. A seção de chamadas mostra separadamente o estado real da fonte e da persistência.

O filtro de modelo aceita o modelo solicitado ou o retornado. Os agrupamentos mantêm ambos separados, sem atribuir um modelo efetivamente executado quando ele não foi informado.

## Testar conexão

`POST /api/web/ia/integracoes/{id}/teste` recebe apenas o identificador fechado da integração. URL, chave e modelo são resolvidos pelo backend, nunca recebidos do navegador. Não aceita destinos arbitrários e o cliente HTTP não segue redirecionamentos.

Os testes atuais consultam metadados, sem geração de conteúdo:

- Cursor: `Cursor.models.list` no SDK instalado, pelo script dedicado `agent-bridge/test-credentials.mjs`; não cria agente nem envia prompt.
- OpenAI: consulta autenticada do modelo configurado em `GET /v1/models/{model}` ([referência](https://developers.openai.com/api/reference/resources/models/methods/retrieve)).
- xAI: consulta autenticada de `GET /v1/models` ([referência oficial](https://api.x.ai/docs/)). Os preços eventualmente presentes no catálogo não são tratados como consumo real.

Uma verificação validada significa credencial aceita e modelo encontrado no catálogo naquele momento. Não comprova geração, transcrição, voz em tempo real ou saldo. Modelo ausente do catálogo é inconclusivo; não comprova que o recurso de áudio ou um alias esteja bloqueado. Chaves restritas podem não ter acesso ao catálogo mesmo funcionando em outro endpoint.

Resultados: validado, credencial rejeitada, recurso negado, limite atingido, indisponível, inconclusivo, não configurado e não suportado. A mensagem é produzida pelo servidor sem corpo bruto do provedor. A tela mostra escopo, horário e duração; bloqueia cliques simultâneos. O backend aplica intervalo de 30 segundos por provedor em cada instância e timeout de 20 segundos. Réplicas independentes têm limitadores próprios.

Tentativas externas de teste recebem `TESTE=1`, sem estimar consumo. Falta de chave, integração não suportada ou bloqueio local por frequência não geram uma chamada fictícia. O resultado da verificação continua disponível mesmo se houver falha de telemetria, acompanhada do estado de registro.

## Persistência e implantação

A chamada concluída é gravada primeiro em uma fila durável privada no servidor. Um worker tenta transferir os eventos ao Firebird com repetição idempotente, sem repetir a chamada paga. O painel distingue banco ausente/erro, eventos pendentes, quarentena e lacunas detectadas. A contagem de perdas não é completa se disco e processo falharem; não tratar a ausência de alerta como prova de cobertura histórica integral. Falha de telemetria não substitui uma resposta útil da IA.

O worker roda na inicialização e a cada 30 segundos, em lotes de até 100 eventos com orçamento de 5 segundos por passagem. Os eventos em fila ainda não entram nos totais do Firebird. A fila admite, por padrão, até 10.000 arquivos pendentes/temporários/em quarentena (`IaConsumption:MaxPendingFiles`), de até 16 KiB por evento. Ao atingir o limite, não sobrescreve eventos antigos: sinaliza indisponibilidade/lacuna. Os marcadores duráveis de lacuna são limitados a 100; a contagem permanece explicitamente parcial. Ajustar a capacidade exige considerar espaço em disco e volume de uso.

Configure `IaConsumption:SpoolDirectory` com caminho absoluto persistente fora de `static`, `wwwroot`, releases temporários e compartilhamentos públicos. No Windows, o padrão é `%ProgramData%\MedwareSGC\ia-consumo`. Antes de ativar, provisione a pasta com ACL restrita à conta do serviço e aos administradores responsáveis, incluindo permissão de escrita. Em Linux, configure um diretório privado persistente com permissões equivalentes. Não publicar nem apagar a fila durante troca de release. Arquivos em quarentena ou marcadores de lacuna exigem investigação operacional.

Ordem de implantação, somente no alvo expressamente autorizado:

1. Conferir banco alvo e Firebird 4/5; fazer backup consistente e preparar recuperação. A versão antiga permanece compatível com a tabela adicional.
2. Preparar pasta privada persistente e permissões da conta da API.
3. No deploy pelo pipeline, `Deploy-IisRelease.ps1` executa `--migrate-database` no novo release, incluindo a etapa `ia-consumo`, antes de trocar os caminhos do IIS. O processo usa `Production` e o `appsettings.Production.local.json` copiado de `SecretsFile`; conferir host, porta e banco desse arquivo antes de aprovar. Como alternativas manuais, aplicar `docs/sql/scripts/2026-12-13-iaconsumo.sql` ou executar a API com `--migrate-ia-consumo`, usando a configuração correta do alvo. Não é necessário executar as alternativas quando o pipeline já aplicou a migração. O migrador é repetível e não roda automaticamente no startup normal.
4. Publicar API, frontend e ambos os bridges com seus helpers `usage.mjs`. O bridge do Studio precisa também de `test-credentials.mjs` e dependências instaladas pelo lockfile.
5. Reiniciar somente os componentes envolvidos, se necessário, e conferir a saúde da fila e a consulta administrativa. Testes reais de chave são manuais; esta validação de desenvolvimento não os executa.

A etapa `ia-consumo` também acrescenta a coluna anulável `CARACTERESENTRADA` para a métrica de síntese. A alteração preserva dados e hashes dos eventos anteriores e deve preceder a publicação da nova API. Em rollback do código, mantenha a coluna e o histórico.

A migração valida a estrutura existente e aborta se encontrar esquema incompatível; não apaga histórico nem corrige uma tabela desconhecida silenciosamente. Antes do commit, usar rollback em caso de erro. Depois do commit, eventual rollback da aplicação deve preservar tabela, dados e fila. Não há backfill de tokens ou custos antigos.

O pacote de produção inclui o SQL e este manual. Sua geração valida a presença dos scripts de telemetria, sem executar a migração.

### Pasta privada no IIS (provisionamento manual)

A tabela é o destino definitivo; a pasta é uma fila durável intermediária. O evento é primeiro gravado no disco e depois transferido ao banco. Após confirmação, o arquivo é removido. Isso permite repetir a gravação após falha temporária do Firebird ou reinício da API, sem repetir a chamada paga ao provedor. A implementação atual exige escrita nessa pasta mesmo quando o banco está disponível. Não é backup do banco, nem garantia de captura se o disco também falhar.

No servidor, conferir primeiro a identidade efetiva do pool. Para `ApplicationPoolIdentity` e pool `MdwConteudoApi`, executar em PowerShell administrativo apenas quando o provisionamento estiver autorizado:

```powershell
$spoolPath = 'C:\MdwConteudo\privado\ia-consumo'
if (Test-Path -LiteralPath $spoolPath) {
    throw 'A pasta já existe: conferir ACLs e conteúdo antes de alterar permissões.'
}
New-Item -ItemType Directory -Path $spoolPath -ErrorAction Stop | Out-Null
& icacls.exe $spoolPath /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' 'IIS AppPool\MdwConteudoApi:(OI)(CI)M'
if ($LASTEXITCODE -ne 0) { throw 'Falha ao restringir a pasta. Não ativar a coleta antes de corrigir as ACLs.' }
& icacls.exe $spoolPath
```

SYSTEM e Administradores recebem controle total; apenas a identidade da API recebe Modificar (inclui remoção dos eventos confirmados). Não conceder escrita a Everyone, IIS_IUSRS ou ao pool público. Conferir que diretórios ancestrais permitam travessia à identidade da API. Se houver concessões explícitas adicionais, revisá-las antes de ativar; o comando acima remove a herança, não concessões explícitas preexistentes. Não usar `/T` em diretórios compartilhados.

Adicionar ao objeto raiz do JSON privado em `C:\MdwConteudo\secrets\appsettings.Production.local.json`, preservando as demais seções e vírgulas:

```json
"IaConsumption": {
  "SpoolDirectory": "C:\\MdwConteudo\\privado\\ia-consumo",
  "MaxPendingFiles": 10000
}
```

Preparar pasta/configuração antes da próxima implantação aprovada; o deploy copia esse JSON para a API. Não alterar o ambiente global, criar diretório virtual no IIS nem reiniciar todos os sites. Após publicar, conferir os logs `[Migration] Iniciando ia-consumo` e `[Migration] Concluída ia-consumo`, a saúde da fila e a consulta administrativa. Preservar a pasta em rollback/limpeza de releases; investigar arquivos `.bad` e `.gap` em vez de apagá-los automaticamente.

## Validação local

- `dotnet test backend/ConversorHtml.Tests --artifacts-path .codex-build/ia-final --filter "FullyQualifiedName~IaConsumoTests|FullyQualifiedName~IaConsumption|FullyQualifiedName~IaCredentialProbeTests|FullyQualifiedName~AiProviderUsageTests|FullyQualifiedName~RealtimeVoiceProtocolTests"`
- Para incluir Firebird embarcado: definir `PUBLICACAO_TEST_FBCLIENT` com o caminho da biblioteca cliente. O teste cria e remove um banco temporário exclusivo; não usa o banco operacional.
- `node --experimental-strip-types --test tests/iaConsumo.test.ts` na pasta do frontend.
- `node --test backend/agent-bridge/test-credentials.test.mjs backend/agent-bridge/usage.test.mjs backend/quote-ai-bridge/usage.test.mjs backend/quote-ai-bridge/policy.test.mjs` na raiz. Testes usam metadados e SDKs fictícios, sem requisições reais.
- `node tests/iaConsumo.browser.mjs` com frontend local em execução. `PLAYWRIGHT_MODULE` aceita a instalação local de Playwright; `IA_TEST_URL` altera a origem de teste. Todas as chamadas de API desse teste de navegador são interceptadas com dados fictícios.
- Build da API e `npm run build` do frontend.

Em 13/12/2026, passaram os builds da API e do frontend, os testes .NET de autenticação HTTP, persistência, migração SQL completa e repetida em Firebird temporário, idempotência, precisão decimal, capacidade da fila, cancelamentos, fases de Orçamentos e protocolo de voz. Passaram também os testes JS de bridges com SDK fictício, os seis testes unitários do frontend e o roteiro de navegador com APIs simuladas, inclusive sobre o build de produção em preview isolado. Conferidos desktop/celular de 320 a 1440 px, temas claro/escuro, contraste dos controles, cobertura parcial, custos por moeda, verificações manuais de catálogo, falhas de registro e acesso exclusivo de administrador. Os ajustes de cor dos controles são locais ao painel e respeitam a camada `base` para superar as classes importantes do Bootstrap sem alterar outras telas. Nenhum teste usou chave real ou banco operacional.

Publicação e verificação no ambiente de destino são etapas posteriores; esta entrega não reinicia os serviços existentes.

Em 14/12/2026, a validação da fila em `IaConsumptionTests` passou nos seis testes, com cinco repetições adicionais do cenário concorrente. Esse cenário sincroniza pela entrada efetiva no store e verifica que um novo evento é persistido na fila enquanto o replay está bloqueado; não depende de completar I/O em dois segundos. O teste libera e aguarda o replay antes de remover seus arquivos temporários. O orçamento de execução do replay em produção permanece inalterado. Não houve acesso a banco operacional ou provedores reais.
