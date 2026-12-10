# Design System do Medware SGC

Este guia vale para novas páginas e alterações de interface, incluindo manutenção de componentes existentes. Use o Dashboard Principal como referência para tema e navegação e Visualizar Conteúdos como referência para a organização de módulos. Aplique o padrão ao fluxo em desenvolvimento e preserve a compatibilidade com os demais fluxos.

## Fundação visual

O frontend está em [frontend/nuxt-app](../frontend/nuxt-app), com Nuxt 4, Vue 3 e utilitários Tailwind. O [CSS principal](../frontend/nuxt-app/assets/css/tailwind.css) define os tokens semânticos `--color-ds-*`, as famílias tipográficas, raios e sombras. Use esses tokens e as classes correspondentes, como `bg-ds-page`, `bg-ds-surface-elevated`, `text-ds-text` e `border-ds-border`. Se faltar um papel semântico reutilizável, acrescente-o à fonte compartilhada e verifique o contraste nos temas aplicáveis. Cores que representam dados em gráficos podem ter uma paleta própria com legenda e contraste adequado.

- **Superfícies.** Use um fundo suave, superfícies elevadas para cartões e diálogos, bordas discretas e sombras sutis. Reutilize o raio e o espaçamento do componente compartilhado. Use azul para ações primárias e foco. Reserve verde, âmbar e vermelho para estados com texto ou ícone que também comunique o significado.
- **Acentos de módulo.** Use os acentos existentes do [catálogo de conteúdos](../frontend/nuxt-app/utils/contentNavigation.ts). Azul identifica, por exemplo, modelos de laudo e fórmulas. Verde identifica referências e avaliações. Laranja aparece em conteúdos como Banco de frases, e roxo identifica variáveis. Use-os em ícones e pequenos destaques. Dê prioridade à semântica da ação ou do estado.
- **Tipografia.** Use Inter via `font-sans` na interface e Manrope via `font-manrope` nos títulos dos componentes que já adotam essa convenção. Como referência para novas composições, use 22–26 px para títulos de página, 16–18 px para seções, 14–16 px para cartões, 13–14 px para texto e 12–13 px para informações secundárias. Use peso 400 para texto, 500 para navegação, 600 para títulos de seção e cartão e 600–700 para títulos principais e indicadores. Permita que títulos e rótulos quebrem em linhas.
- **Ícones.** Use Bootstrap Icons. Adote 16 px para ações comuns e 20–24 px quando o ícone identifica uma seção ou módulo. Ícones decorativos ficam ocultos de tecnologias assistivas. Botões com apenas um ícone precisam de nome acessível.

## Componentes compartilhados

Comece pela [biblioteca de componentes Ds](../frontend/nuxt-app/components/ds). Confira as propriedades, eventos e slots no componente antes de usar ou estender sua interface.

| Necessidade | Componente e convenção |
| --- | --- |
| Estrutura da página | `DsPageHeader`, `DsPageShell` e `DsSectionTitle`. Use um título principal, subtítulo quando acrescentar contexto e ações no slot do cabeçalho quando houver espaço. |
| Cartões | `DsHubCard` para entrada de módulos, `DsModuleCard` para agrupar conteúdo e ações e `DsFeatureCard` para destaques. Preserve a semântica de link para destinos e de botão para ações. |
| Ações | `DsButton` com `primary`, `secondary`, `ghost`, `success` ou `danger`. Use estado de carregamento e desabilitação conforme a operação. Para botão icônico, forneça um nome acessível. |
| Formulários | `DsInput`, `DsSelect`, `DsTextarea`, `DsSearchInput` e `DsFileInput`. Use rótulos visíveis e associe instruções e erros ao campo. Para datas, use o campo nativo quando atender ao fluxo. Para checkbox, radio e switch, reutilize um controle disponível no fluxo ou componha a partir da semântica nativa. |
| Tabelas | `DsTable` quando seu contrato atende ao fluxo. Use cabeçalhos semânticos, separadores discretos, ações acessíveis e paginação compatível com a consulta. Se precisar de rolagem horizontal, dê um nome acessível à região e permita foco por teclado. |
| Menus e diálogos | `DsDropdown`, `DsDropdownItem`, `DsDropdownDivider` e `DsModal`. Em diálogos e painéis sobrepostos, verifique título acessível, foco inicial, retorno de foco e rolagem interna. Use o padrão de diálogo do fluxo ao compor um painel lateral. |
| Estados e feedback | `DsBadge` para status com rótulo, `DsAlert` para mensagens contextuais, `DsEmptyState` para ausência de dados e [`useSwal`](../frontend/nuxt-app/composables/useSwal.ts) para toasts e confirmações no layout padrão. Diferencie carregamento, vazio e falha. |

Quando uma necessidade aparecer em vários fluxos, estenda o componente compartilhado preservando suas propriedades, eventos, slots e comportamento dos consumidores existentes.

## Títulos e cabeçalhos de página

- Use `DsPageHeader` como primeiro bloco da área principal, com um único `h1` por página. Posicione-o antes de abas, filtros, cartões e `DsPageShell`. Centralize o título e o subtítulo em relação à área principal.
- No layout padrão, use o mesmo recuo para o cabeçalho em todas as rotas. Adote **20 px (1,25 rem)** acima e nas laterais da área principal, medidos a partir da sidebar no desktop e abaixo da barra **Menu** no celular. Se um módulo precisar de outra margem na grade ou no formulário, aplique-a ao corpo da página. Centralize a regra de recuo no layout compartilhado ao migrar as telas.
- Use **Manrope 600**, **20 px** no celular e **24 px** a partir de **768 px**, com entrelinha de **1,4** e cor `text-ds-text`. O ícone opcional usa Bootstrap Icons e o tom primário do tema. Mantenha **8 px** entre ícone e título e preserve o alinhamento do ícone com a primeira linha quando o título quebrar.
- Coloque o subtítulo opcional logo abaixo, em **Inter 14 px** com a cor semântica de texto secundário. Posicione ações no slot `actions`, à direita a partir de 1280 px e em uma linha centralizada abaixo do título em telas menores.
- Mantenha **24 px** entre o cabeçalho e o próximo bloco no desktop e **12 px** em telas estreitas. Use um divisor discreto nos dois temas e concentre as regras tipográficas em `DsPageHeader` ao migrar os módulos.

## Temas claro e escuro

O [layout padrão](../frontend/nuxt-app/layouts/default.vue) lê a preferência de tema pelo cookie `mdw_dashboard_theme` e compartilha o estado com a sidebar e o Dashboard via [`useDashboardTheme`](../frontend/nuxt-app/composables/useDashboardTheme.ts). A alternância fica na sidebar, e a preferência é aplicada na renderização inicial. Mantenha a leitura compatível com SSR e hidratação.

- No claro, use fundo azul suave, superfícies claras, texto escuro e bordas discretas. No escuro, use fundo azul-marinho ou grafite, superfícies distintas do fundo e texto claro. Ajuste o contraste dos acentos em cada paleta.
- O Dashboard e a sidebar respondem hoje à preferência. As demais superfícies do layout padrão ainda têm cobertura parcial e podem usar estilos locais. Os tokens `ds` atuais incluem valores claros fixos. Ao adaptar uma interface ao tema, verifique onde os tokens são resolvidos, inclusive em modais renderizados fora do conteúdo via Teleport.
- Para nova interface no layout padrão, valide também campos, tabelas, menus, alertas e gráficos nos dois modos. Gráficos em canvas precisam atualizar cores, eixos e rótulos quando o tema muda.
- O Studio usa [`useStudioTheme`](../frontend/nuxt-app/composables/useStudioTheme.ts) e [CSS próprio](../frontend/nuxt-app/assets/css/studio.css). Preserve sua integração durante ajustes locais. Curadoria e documentação usam layouts próprios.

## Mobile-first e navegação

- Comece em **320 px**. Empilhe conteúdo, permita que filtros e ações quebrem em linhas e acrescente colunas com breakpoints `min-width` quando houver espaço. Preserve a composição de desktop nas refatorações responsivas. Use uma largura máxima quando favorecer leitura e legibilidade.
- Reutilize [`LayoutAppSidebar`](../frontend/nuxt-app/components/layout/AppSidebar.vue) por meio do layout padrão. A partir de **851 px**, a sidebar é persistente com **16 rem** de largura. Abaixo disso, use o botão **Menu** e ocupe a largura disponível quando aberto. Preserve links por permissão, indicação da rota atual e seletor de tema acima de **Sair**.
- Use Inter, 14 px e peso médio nos rótulos da sidebar e Inter no botão **Menu**. Preserve `aria-expanded` e `aria-controls`, feche o menu ao navegar ou pressionar Escape e devolva o foco ao botão ao dispensar pelo teclado.
- Garanta alvos de toque de pelo menos **44 × 44 px** nos controles principais em telas estreitas, foco visível e navegação por teclado. Restrinja a rolagem horizontal à tabela ou ao gráfico que a exige.

## Evolução e validação

Aplique o padrão de forma incremental. Mantenha permissões, destinos, regras de negócio, endpoints e contratos existentes. A cobertura parcial do modo escuro e os estilos locais que divergem dos tokens compartilhados são pontos para migração conforme os módulos forem trabalhados.

- [ ] Conferir a interface em 320 ou 390 px, tablet e desktop representativo. Verificar títulos longos, menus e ausência de rolagem horizontal na página.
- [ ] Comparar o cabeçalho com outra rota do layout padrão na mesma largura. Conferir recuos, família, peso, tamanho, alinhamento, quebra de linha e posição das ações.
- [ ] Percorrer o fluxo pelo teclado. Conferir foco, nomes acessíveis, áreas de toque e fechamento por Escape onde aplicável.
- [ ] Verificar carregamento, vazio, erro, sucesso e desabilitação quando existirem no fluxo.
- [ ] Conferir os dois temas no escopo alterado, persistência após recarregar e contraste em texto, ações, estados e gráficos.
- [ ] Validar os fluxos e perfis afetados. Executar o build do Nuxt para mudanças de frontend e os testes pertinentes.
