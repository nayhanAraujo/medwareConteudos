# Edição por voz guiada e proteção de dependências

A nova apresentação de `/studio/voz` é opcional. Na configuração da API, habilite:

```json
"StudioVoiceUx": {
  "Enabled": true
}
```

O valor padrão é `false`: a tela anterior continua disponível. A consulta autenticada
`GET /api/voice/capabilities` informa a disponibilidade da apresentação, dos rascunhos
persistentes e da conversação contínua, sem retornar credenciais. A configuração
`RealtimeVoice` continua independente. A reformulação do layout usa a consulta
existente e pode ser publicada no frontend com uma API que já a ofereça.

## Roteiro de teste para o usuário

1. Entre no Studio e abra **Voz**. Escolha **Novo modelo**, **Abrir modelo**,
   **Importar arquivo** (JSON) ou **Usar imagem**. Abrir uma cópia não modifica o modelo original.
2. Se existir um trabalho anterior, abra-o em **Continuar de onde parou**. Confira
   o nome e o estado de salvamento. Sem armazenamento persistente, a tela informa
   **Trabalho temporário — baixe o modelo antes de sair**.
3. No modo por etapas, permita o microfone se o navegador pedir. Quando o painel
   aguardar a palavra-chave, diga “Olá, assistente, crie uma seção chamada Dados do paciente”.
   Confira o texto e diga “Aplicar alteração”. Repita para adicionar Altura.
   A etapa **Revisar** deve destacar as mudanças.
4. Em **Opções avançadas**, ative **Conversação contínua** quando disponível e
   peça uma medida que possua nomes semelhantes no catálogo. As sugestões devem
   permanecer no painel. Selecione a medida e a seção e clique em **Incluir medida**.
   Nenhuma candidata deve entrar antes desse clique. Teste também **Cancelar sugestões**.
   No trabalho temporário, confirmar a escolha encerra a conexão de áudio para aplicar
   a ação com segurança; inicie novamente o microfone quando desejar continuar.
5. No editor integrado, selecione uma seção e confira **Seção selecionada**. Use
   **Adicionar medida** para abrir o banco flutuante; teste busca, arraste da janela,
   inclusão por botão e organização sem arrastar.
6. Inclua Superfície Corporal com Peso e Altura. Tente remover Peso e depois Altura.
   A remoção deve ser recusada, com os nomes completos dos cálculos dependentes.
   O aviso permanece até **Entendi** ou **Ver medidas dependentes**; este último
   localiza o item. Quantidade, ordem e revisão do documento devem permanecer iguais.
7. No editor integrado e em `/studio/modelos`, tente esvaziar/excluir a seção de
   Peso enquanto Superfície Corporal estiver em outra seção. Toda a operação deve
   ser recusada. Remover uma medida calculada que ninguém usa deve funcionar.
8. Importe um JSON com funções auxiliares. Uma função preservada que usa a medida
   também deve impedir sua remoção. Seus detalhes são somente leitura; scripts
   importados não são executados na tela. Pendências anteriores sem relação com
   a remoção não devem bloquear a edição.
9. Na conversação contínua, pause e retome o microfone. Interrompa a rede durante
   uma consulta e confirme que o trabalho permanece. Volte à gravação por etapas e
   confirme que é possível editar a frase ou enviar áudio sem aplicá-lo automaticamente.
10. Confira **Salvar modelo** e **Baixar modelo** no cabeçalho integrado. Para JSON
    importado, somente rascunho e download JSON completo ficam disponíveis. Em
    trabalhos temporários, faça o download antes de sair. Cancele o seletor de formato
    e confira que a etapa **Baixar** só é concluída quando o download é iniciado.
11. Teste Tab, Shift+Tab, Enter e Escape; confira foco no aviso e seu retorno ao
    botão original. No celular, teste os botões das colunas e inclusão sem arrastar.
12. Com dois separadores abertos, provoque uma mudança de revisão enquanto as
    sugestões estão visíveis. A escolha antiga deve pedir cancelamento e nova
    solicitação. Uma falha de rede seguida de repetição não deve duplicar a medida.
13. No trabalho temporário, arraste uma medida e solte sobre outra para posicioná-la
    antes dela. Solte na área tracejada da seção para colocá-la no fim, inclusive
    em seções vazias da outra coluna. Repita com um JSON importado e baixe o arquivo
    para conferir nomes, tokens, fórmulas e propriedades preservadas. Use **Desfazer**
    e **Refazer** no trabalho importado para conferir o histórico do movimento.
14. Use **Mover medida**, **Subir**, **Descer** e o seletor de seção com teclado ou
    no celular. Durante gravação, conexão contínua ou confirmação pendente, os
    movimentos ficam indisponíveis. Encerre a conexão ou resolva a operação antes
    de editar. Uma falha de rede deve permitir repetir a mesma operação sem duplicá-la.

O endpoint de edição manual temporária aceita a operação `move`, um item em
`itemIds`, `sectionId` e `beforeItemId` opcional. A ausência do último campo move
para o fim. Os IDs das seções e âncoras podem ser os IDs preservados do arquivo.
O servidor valida propriedade, versão, destino e vínculo da âncora antes de aplicar.
O movimento usa o sincronizador JSON existente e o histórico de importados.
No modelo temporário convencional, o JSON é adaptado para o comando estrutural
durante a operação e continua armazenado na sessão temporária.

## Responder por voz

Na Conversação contínua, marque **Responder por voz** no painel do assistente.
A opção começa desligada ao abrir o painel. No integrado e no temporário,
uma mudança efetiva recebida em DraftUpdated para a fala atual permite tocar
uma confirmação curta da operação. Buscas, sugestões, erros e revisões
repetidas ficam silenciosos. A fala seguinte, a pausa, o encerramento e a
desmarcação interrompem a reprodução e descartam áudio atrasado.

A API sintetiza frases fixas em português brasileiro via xAI TTS com a chave
da voz em tempo real. O servidor reutiliza cada clipe em memória até o
reinício. A operação de consumo é realtime-tts. O áudio livre da sessão
Realtime continua descartado. Se a síntese falhar, confira a confirmação visual.

Para testar, mova uma medida, interrompa a confirmação com outro comando
e faça uma busca ambígua. Confira a ordem na tela, a interrupção do áudio e
o silêncio enquanto a escolha estiver pendente. Repita nos dois modos.

## Piloto de edição com gestos

No ambiente do **frontend Nuxt**, defina `NUXT_PUBLIC_STUDIO_GESTURES=true` e
reinicie o processo. A edição guiada deve estar habilitada na API. O piloto
aparece no desktop nos editores guiados integrado e temporário. A câmera só
é solicitada ao clicar em **Ativar câmera**. Seu vídeo é analisado no navegador
com o modelo MediaPipe Hand Landmarker Float16 v1, servido pelo Studio junto com
o WASM. [Modelo oficial](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Web)

1. Abra `/studio/voz` no Chrome ou Edge em localhost ou HTTPS. Abra um modelo com
   Peso e Altura na mesma seção e uma seção na outra coluna.
2. Pegue Peso e Altura fechando uma pinça sobre cada cartão, uma medida por mão.
   Cruze as mãos, retire uma brevemente e traga-a de volta perto do cartão.
   Solte no espaço livre para organizar ou sobre uma linha de destino para propor a posição.
   A perda de rastreamento congela o cartão. Se a retomada for incerta, abra a mão e faça nova pinça.
3. Proponha as duas medidas na mesma seção, confira a ordem em **Revisar posições**
   em **Ver detalhes** e corrija uma proposta arrastando o cartão novamente ou escolhendo **Desfazer última**.
   Desative e reative a câmera para conferir a organização. Confirme pelo botão **Aplicar posições**
   ou pela instrução de voz “Studio, aplicar posições”. O conjunto é salvo em uma operação.
4. Repita em um trabalho temporário e em um modelo importado. Baixe o JSON
   importado e confira os IDs, tokens, fórmulas e componentes auxiliares.
   Use **Desfazer** nos fluxos com histórico.
5. Troque de aba, saia do editor ou clique em **Desativar câmera** e confira
   que o Studio libera a webcam. Repita bloqueando a permissão. O aviso deve
   aparecer e os controles de mouse e teclado devem continuar disponíveis.

Os testes do gesto podem ser executados em `frontend/nuxt-app` com
`node --test tests/studioGesture.test.mjs tests/studioTemporaryDrag.test.mjs tests/studioTemporaryVoice.test.mjs tests/studioDraft.test.mjs`.

## Contrato de remoção

A regra compartilhada compara a operação completa com o documento que permanecerá.
Consulta dependências atuais do catálogo e funções efetivamente preservadas dos
JSONs importados. Não há exclusão em cascata nem remoção forçada.

As recusas retornam HTTP `409`, `code: "measure_in_use"`, mensagem e `details`
com `removed` e `dependents`. Estes incluem nomes, identificadores, seção, referência
necessária e indicação de dependência indireta. A recusa não grava revisão nem
histórico aplicado. O cliente a apresenta como bloqueio de negócio, sem guardar
o comando para reenvio automático. As rotas convencionais validam antes das escritas
e serializam as alterações por bloqueio transacional do modelo.

A remoção continua manual. Não foi adicionada ferramenta de remoção por voz.

## Validações automatizadas

Na pasta `frontend/nuxt-app`, execute:

```powershell
node --test tests/studioApiErrors.test.mjs tests/studioTemporaryVoice.test.mjs tests/studioDependencies.test.mjs tests/studioDraft.test.mjs tests/studioChoice.test.mjs tests/realtimeVoice.test.mjs tests/studioJsonImport.test.mjs tests/voiceSession.test.mjs tests/realtimePcm.test.mjs
```

Os testes C# `StudioDependencyGuardTests`, `StudioJsonImportTests` e
`StudioTemporaryRemovalTests` e `RealtimeChoiceGateTests` cobrem proteção de dependências, preservação e espera por
escolha. Sua execução depende da compilação manual do projeto de testes.
Microfone real, xAI, permissões de usuários, leitores de tela, conexão IIS e
transações Firebird devem ser conferidos no ambiente de validação. Esta entrega
não executa migrações, commit, push ou deploy.

## Piloto de edição de normalidades

Na configuração da API, acrescente `"NormalitiesEnabled": true` ao bloco existente
`StudioDrafts`. O piloto usa a apresentação guiada de `/studio/voz`. O armazenamento
usa o documento e os ajustes publicados existentes.

1. Com uma medida na tela, clique em **Editar normalidade**. Confira a unidade e a
   referência atual. Escolha uma referência do banco ou personalize as faixas por
   população. Confira **Atual** e **Proposta** antes de aplicar.
2. Na gravação por etapas, digite ou fale “Quero personalizar a normalidade de Peso”.
   Repita na conversação contínua. Se houver medidas semelhantes, escolha pelo nome e seção.
3. Em um JSON importado, substitua uma normalidade, baixe o arquivo e teste **Original
   do arquivo**. Verifique também o desfazer, o cancelamento e uma mudança de revisão
   durante a confirmação.
4. Confira o resultado no formato final. O TXT aceita faixas simples com ambos os
   limites. Para classes, comentários ou limites abertos, o editor avisa quais
   formatos preservam os valores. Na sessão temporária com ajustes, use JSON Studio.

## Gestos com voz e ativação por “Olá, assistente”

No editor integrado ou temporário, ative a câmera e aponte para uma medida ou
para o título de uma seção. Diga ou digite “Mova esta medida para o início da
seção Dados do Paciente”. A seleção é registrada no início da fala na
conversação contínua ou no clique em **Aplicar** na gravação por etapas.
Durante o processamento da voz, a pinça fica suspensa.

O detector do piloto usa Vosk no navegador. As configurações do Nuxt são:

| Variável | Valor |
| --- | --- |
| NUXT_PUBLIC_STUDIO_WAKE_ENABLED | false até a aprovação dos testes reais |
| NUXT_PUBLIC_STUDIO_WAKE_MODEL | URL versionada do arquivo Vosk .tar.gz |

Remova do ambiente do serviço Nuxt as antigas variáveis
NUXT_PUBLIC_STUDIO_WAKE_ACCESS_KEY e NUXT_PUBLIC_STUDIO_WAKE_KEYWORD.
O detector Vosk dispensa credencial. O reconhecimento dos comandos continua
na integração xAI existente.

### Preparação reproduzível do modelo

Execute na raiz do repositório, escolhendo uma pasta de saída vazia:

```powershell
python tools/studio/prepare_vosk_pilot.py --output C:\Temp\studio-vosk-pilot
```

O script verifica o SHA-256 do ZIP oficial e gera o arquivo
vosk-small-pt-0.3-studio-v2.tar.gz e manifest.json com origem, licença e hashes.
O pacote ZIP oficial tem SHA-256
6e1ce909032e1afa7a88e68a3d628ecafff302bdf195befab308826c395e93b7.
O arquivo preparado tem SHA-256
2a24dba5090c63dc323c7b100debee17e1c8d0d04a6c285d0900c433eae8f5b6.

O pacote v2 inclui os diretórios antes dos arquivos no TAR, necessários
para persistência no cache do navegador. Publique a nova URL v2 para
evitar reutilizar o cache de pacotes antigos que falharam nessa etapa.

Sirva o .tar.gz como arquivo estático no mesmo domínio do Studio, em um caminho
versionado, preservado pelo deploy. Use application/gzip no IIS.
Para validar a integração no piloto, preencha a URL e habilite temporariamente
a opção somente no ambiente de teste. O runtime vem da dependência
vosk-browser fixada no projeto. A biblioteca mantém o modelo em armazenamento
local do navegador. Uma atualização do modelo deve usar nova URL.

### Resultado da auditoria inicial

O modelo oficial vosk-model-small-pt-0.3 tem licença Apache-2.0 e cerca de
31 MB compactados. A auditoria pela API nativa confirmou que olá, ola e
assistente existem no vocabulário (IDs 20982, 20981 e 64092).
O detector aceita a expressão completa com ou sem acento e pontuação,
inclusive seguida de uma instrução. A presença no vocabulário permite
iniciar o piloto e ainda exige a avaliação com vozes reais descrita abaixo.
O botão depende da configuração do ambiente e do carregamento do arquivo,
portanto sua presença sozinha não representa aprovação do reconhecimento.

Para repetir a auditoria ou avaliar gravações de teste, instale vosk em
um ambiente Python isolado e execute:

```powershell
python tools/studio/evaluate_vosk_pilot.py --model C:\Temp\modelo-extraido
python tools/studio/evaluate_vosk_pilot.py --model C:\Temp\modelo-extraido --cases C:\Temp\casos.json
```

O JSON de casos contém uma lista de objetos com file, speaker e
expectedActivations. Os arquivos devem ser WAV PCM16 mono de 16 kHz.
O utilitário retorna contagens e instantes de detecção, mantendo o áudio
local. O diagnóstico offline complementa o teste no navegador.

### Critérios de liberação

Use três participantes, cada um com dez ativações isoladas e dez seguidas
de instrução. Exija pelo menos 90% de acerto por participante e resposta
visual em até 1,5 segundo após a palavra em 95% das ativações.
Teste uma hora de fala ambiente e termos semelhantes, com meta de nenhuma
ativação indevida nessa amostra. Repita após ajustes da expressão ou do modelo.
Registre resultados, hardware, versão do modelo e navegador.

No integrado e no temporário com JSON importado, teste com e sem pausa
após “Olá, assistente”, seleção por gestos, troca de revisão, cancelamento,
permissão negada, rede lenta e aba oculta. Confira uma única aplicação
por comando, preservação do começo da instrução e liberação do microfone.
Inspecione o tráfego e confirme que nenhum áudio chega à xAI enquanto o
painel aguarda “Olá, assistente”. O buffer é de um segundo e precisa ser aumentado
de forma limitada se o teste de latência revelar perda do início da frase.

A implementação foi validada com testes simulados de processamento e de
integração. O corpus de vozes reais continua pendente. Mantenha a flag false em produção até concluir essa avaliação.

Fontes do modelo e licença estão em https://alphacephei.com/vosk/models.
A adaptação é descrita em https://alphacephei.com/vosk/adaptation.
A biblioteca Web é https://github.com/ccoreilly/vosk-browser.

### Janela de instrução após a ativação

Depois de “Olá, assistente”, o painel mostra **Pode falar sua alteração**.
A identificação da saudação abre uma janela completa de oito segundos para
começar o comando. Enquanto há fala, essa contagem fica suspensa. O modo
de palavra-chave usa pausa de 1,5 segundo no VAD para concluir a instrução.

O áudio continua sendo encaminhado enquanto a transcrição da saudação é
identificada. Os eventos de fala, transcrição e conclusão carregam o mesmo
turnId para impedir que a resposta da saudação encerre uma instrução posterior.
Se a janela acabar sem comando, o painel explica que nenhuma instrução foi
ouvida e volta a aguardar a expressão, mantendo o detector e o microfone ativos.

Para testar, diga a saudação, aguarde dois a seis segundos e dê uma instrução.
Repita falando saudação e instrução sem pausa, e com a rede mais lenta.
Confira que uma fala atrasada não fecha a escuta da seguinte. Teste também
aguardar mais de oito segundos sem falar e ativar novamente.

### Ditado por etapas com palavra de ativação

Com um trabalho aberto no editor guiado, o modo por etapas tenta iniciar o
reconhecimento de fala do navegador. Se necessário, permita o uso do microfone
e clique em **Ativar microfone**. Aguarde **Aguardando “Olá, assistente”**.
Diga “Olá, assistente, mova Peso para Dados gerais”. Confira a instrução e
diga “Aplicar alteração” separadamente. O comando aciona a mesma ação do
botão. A escuta pausa durante a aplicação e retorna à palavra de ativação.
**Desligar escuta** mantém o microfone desligado enquanto o painel estiver aberto.

### Arraste holográfico nas colunas

Com a câmera ativa, aponte para a linha e feche a pinça. O cartão mantém o ponto
de captura e mostra a unidade da medida. As linhas vizinhas abrem espaço para
o encaixe indicado pelo contorno tracejado. Ao soltar em um destino válido, o
✓ verde indica a posição na prévia. **Aplicar posições** confirma a revisão.
Cada mão pode segurar uma medida. A linha original acompanha a mão, com os
controles secundários ocultos. A vaga usa a posição filtrada, com tolerância
nas bordas. Ao abrir a pinça, a proposta mantém a vaga sinalizada.
Se o rastreamento se perder, abra a mão e feche a pinça sobre a linha parada
para continuar ou pressione Esc para cancelar a captura.

Soltar no espaço livre reúne cartões em **Medidas em organização** dentro
do painel do modelo. A posição na lista continua valendo até um novo encaixe.
Pegue o cartão com qualquer mão ou clique nele para voltar à lista. Pausar
a câmera mantém a organização no trabalho aberto. A revisão mostra apenas
as medidas movidas e permite desfazer a última proposta ou descartar o lote.
Uma mudança de revisão invalida as propostas anteriores.

Para verificar a estabilidade da prévia, mova uma medida entre colunas e
deixe a posição pendente. Desative e reative a câmera, aguarde o encaixe e
role a página. A linha deve permanecer no destino sem oscilar. Repita com
zoom do navegador que produza alturas fracionárias nas linhas.

Em 12/12/2026, no Chrome headless com movimentos simulados, os dois temas
passaram no teste de captura, interrupção, retomada, encaixe em outra seção,
confirmação simulada e retorno da área de apoio. Em 120 intervalos por tema,
a mediana foi 31,2 ms, igual ao controle sem atualizar o gesto. O percentil
95 foi 31,7 ms no claro e 31,6 ms no escuro. Validar novamente com câmera,
microfone e monitor de 60 Hz nos dois fluxos autenticados.

Verificação local em 11/12/2026 com Chrome 158 headless no Windows e adaptadores
Radeon RX550/550 e Microsoft Remote Display Adapter identificados pelo sistema.
Em painel sintético de duas colunas com 18 linhas de alturas diferentes, o
cartão terminou antes da âncora esperada. Nos 120 intervalos entre frames a
mediana foi 31,1 ms e o percentil 95 foi 31,6 ms. O alvo de 16,7 ms continua
pendente de validação na sessão gráfica do usuário com câmera real.
