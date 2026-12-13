# Regras do projeto para o Codex

## Design System

Antes de criar ou alterar qualquer interface nesta workspace, leia e aplique o [Design System do Medware SGC](docs/DESIGN_SYSTEM.md). O guia é a referência para componentes, temas, sidebar, acessibilidade e mobile-first.

As mesmas regras estão espelhadas em `.cursor/rules/` (`design-system.mdc`, `studio.mdc`, `alertas-swal.mdc`) para orientar agentes do Cursor. O Studio (`/studio`) usa layout/tema próprios; ver `studio.mdc` e a seção correspondente em `docs/DESIGN_SYSTEM.md`.

## Implantação cliente/servidor

- A aplicação (API/Nuxt) roda no **servidor**; o navegador e, quando aplicável, o Firebird clínico ficam na **máquina do usuário**.
- Fluxos que gravam ou exportam arquivos devem funcionar acessando o sistema pelo endereço de rede do servidor (não exigir `localhost` na máquina do usuário).
- Preferir gravação direta em pasta local via File System Access quando o navegador oferecer contexto seguro (HTTPS). Em HTTP na LAN, usar download automático no computador do usuário (pasta de Downloads / destino do navegador), sem bloquear a operação.
- Conexão ao Firebird do cliente continua sendo feita pelo host/IP detectado na máquina de quem usa o sistema.

## Banco de dados Firebird

Antes de criar ou alterar tabelas, colunas, índices ou constraints, leia integralmente `docs/PADRAO_BANCO_DADOS.md`. Aplique as regras ao DDL, SQL da aplicação, migradores, testes e documentação da mesma entrega.

- Identificadores físicos em português, maiúsculos, sem acentos e sem aspas delimitadoras.
- Entidades e satélites: nomes compostos sem `_`, como `SCRIPTLAUDO`, `ORCAMENTOREVISAO` e `CLIENTECOMERCIAL`.
- `_` em nomes de tabelas somente para relações N:N, como `ORCAMENTO_USUARIO`. Não tratar uma tabela de histórico ou anexo como relação N:N apenas por possuir FK.
- Chaves identificadoras usam `COD` + entidade, nunca `ID` genérico ou `<ENTIDADE>_ID`. A FK mantém o nome e o tipo da chave referenciada. PK composta é permitida quando representa a identidade natural da relação/item.
- Colunas novas usam nomes compostos sem `_`, em português: `VERSAO`, `VALORFINAL`, `NOMEAUTOR`. Data/hora de criação: `DTHRCRIACAO`; última modificação: `DTHRULTMODIFICACAO`. Não renomear contratos JSON por consequência do nome físico: usar aliases/DTOs.
- Nomear constraints explicitamente: `PK_<TABELA>`, `FK_<TABELA>_<COLUNA>`, `UNQ_<TABELA>_<COLUNA>`. Usar abreviações documentadas quando necessário; não deixar nomes automáticos `INTEG_*`. Índices: `IX_<TABELA>_<COLUNAS>`; checks: `CK_<TABELA>_<REGRA>`.
- Para SQL compartilhado entre Firebird 4 e 5, manter identificadores até 31 caracteres como convenção conservadora do projeto, com nomes únicos e abreviações consistentes.
- Não usar ponto flutuante para dinheiro. Declarar precisão/escala, nulabilidade, tamanhos, charset e regras de integridade conscientemente. Manter o padrão de flags de cada domínio existente.
- Não alterar tabelas legadas fora do escopo nem presumir que exemplos antigos inconsistentes revogam estas regras. Em dúvida, verificar o DDL/documentação e explicitar a decisão antes de migrar.

## Migrações e segurança operacional

- Gerar scripts versionados em `docs/sql/scripts` ou no local já estabelecido para o módulo e integrar ao migrador quando aplicável.
- Firebird não possui `RENAME TABLE`. Planejar recriação, dependências, preservação de dados, identities, índices e constraints; nunca simular renomeação com um comando inexistente.
- Uma recriação baseada em tabela vazia deve conferir essa condição no próprio script e abortar antes de qualquer remoção se houver dados. Distinguir registros comerciais de seeds iniciais e preservar estes últimos.
- Não executar migração, exclusão ou recriação em banco local operacional, homologação ou produção sem autorização explícita para executar naquele alvo. Autorização para gerar um script não autoriza executá-lo.
- Orientar backup, parada apenas dos componentes envolvidos, conferência do banco alvo, transação/rollback e compatibilidade entre API e esquema. Não desligar serviços globais do servidor.
- Testar em banco temporário isolado: instalação limpa, repetição do migrador, correção do esquema anterior, proteção contra dados existentes e integridade das PKs/FKs. Não usar o banco do usuário como fixture.

## Regras compartilhadas entre contas e chats

Antes de qualquer ajuste neste projeto, leia [REGRAS_COMPARTILHADAS.md](REGRAS_COMPARTILHADAS.md) e as referências aplicáveis ao assunto.

Ao concluir cada ajuste solicitado, atualize esse arquivo com as decisões duradouras, as referências afetadas e as pendências relevantes. Atualize também o manual específico quando a regra detalhada residir nele e mantenha o vínculo neste arquivo. Use o mesmo caminho nas duas contas e em todos os chats que trabalham nesta raiz.

## Sugestão de próxima mensagem

Ao concluir uma tarefa, quando houver uma continuação relevante, sugira uma única próxima mensagem pronta para copiar e enviar. Baseie a sugestão nas pendências reais do trabalho e nas decisões do usuário. Aguarde o usuário enviá-la antes de iniciar essa continuação.

## Esclarecimento automático com grill-me

Quando o usuário solicitar uma funcionalidade nova ou uma mudança importante, aplique automaticamente a entrevista do grill-me antes de implementar. Considere importantes mudanças de regras de negócio, arquitetura, banco de dados, integrações, contratos compartilhados ou fluxos com impacto em vários componentes.

O grill-me é um atalho marcado para invocação explícita. Para este fluxo automático, carregue a skill grilling, que contém a entrevista usada pelo grill-me, no diretório skills do CODEX_HOME ativo. Quando o usuário invocar grill-me explicitamente, siga o atalho e sua dependência.

Antes das perguntas, leia o contexto, as regras e os arquivos relevantes e investigue os fatos que puder verificar. Organize as decisões em rodadas de perguntas numeradas, com recomendação para cada pergunta. Pergunte somente decisões relevantes ainda abertas e aguarde as respostas antes de avançar para decisões dependentes.

Consolide o escopo, as regras, os impactos e os critérios de aceite. Confirme o entendimento com o usuário antes de implementar. Reaproveite decisões e autorizações já dadas para a mesma demanda. Integre essa confirmação à aprovação do plano quando o projeto já exigir uma, evitando etapas duplicadas.

Ajustes pontuais já direcionados e continuações dentro do escopo aprovado seguem o fluxo normal. Se o pedido já contiver todas as decisões necessárias e autorização de implementação, use esse entendimento para prosseguir. Respeite instruções explícitas do usuário para adaptar ou dispensar a entrevista.

Se a skill estiver indisponível, informe essa limitação e aplique o procedimento de esclarecimento descrito nesta seção.
