# Banco de Frases para integracoes

As rotas consultam somente o banco Referencias configurado na API, usando
GRUPOFRASE e FRASE, inclusive o conteudo previamente importado do CLINICAS.
Nao consultam o banco Assistente nem fazem importacao ou gravacao. Nao ha
migracao de esquema nesta entrega.

## Autenticacao e rotas

Obtenha o JWT em `POST /apiconteudos/v1/token` com a senha de parceiro e envie
`Authorization: Bearer <token>` em todas as consultas. O token segue a regra
existente de dia atual UTC e tolerancia configurada. Nao envie segredos na URL.

| Metodo | Rota | Retorno |
| --- | --- | --- |
| GET | /apiconteudos/v1/grupos-frases | Grupos paginados |
| GET | /apiconteudos/v1/grupos-frases/{codgrupo} | Grupo por codigo |
| GET | /apiconteudos/v1/frases | Frases paginadas com conteudo completo |
| GET | /apiconteudos/v1/frases/{codfrase} | Frase por codigo com conteudo completo |

Todas possuem aliases `/api/v1`. Nestes aliases, o JWT de parceiro tambem e
aceito; uma sessao Web exige a permissao `conteudos.visualizar`, seguindo o
mecanismo existente. As rotas internas `/api/web` continuam independentes.
Os contratos e exemplos sao apresentados no Swagger e `/apiconteudos/docs`.

## Filtros e paginacao

Em ambas as listas: `page` (padrao 1, minimo 1), `pageSize` (padrao 30,
entre 1 e 200), `status` (0 inativo, 1 ativo; omitido inclui todos) e `search`
(trecho literal, sem diferenca de caixa, ate 200 caracteres apos trim).
`search` busca no nome do grupo ou no titulo/codigo da frase. Nao busca no
corpo da frase. `%`, `_` e aspas sao literais, nao curingas de busca.

Grupos aceitam `codgrupopai`: omitido retorna todos; 0 retorna raizes com pai
NULL ou 0; positivo retorna apenas filhos diretos. Frases aceitam `codgrupo`
positivo, filtrando apenas esse grupo, sem descendentes. Os filtros sao
combinados por AND. Filtro de grupo inexistente produz lista vazia.

A resposta contem `success`, `data`, `total`, `page`, `pageSize`, `totalPages`
e `timestamp`. `total` conta todos os resultados filtrados. Pagina alem do fim
retorna `data: []` e conserva `total`; sem resultados `totalPages` e 0.
Grupos ordenam por nome/codigo, frases por titulo/codigo, com desempate por
chave para permitir percorrer as paginas. Mudancas simultaneas no cadastro
podem alterar as paginas entre requisicoes; nao e um snapshot de sincronizacao.

```http
GET /apiconteudos/v1/grupos-frases?codgrupopai=0&status=1&page=1&pageSize=30
GET /apiconteudos/v1/frases?codgrupo=10&search=normal&status=1&page=1&pageSize=30
```

## Conteudo e hierarquia

Cada grupo retorna `codgrupo`, `codgrupopai`, `nome` e `status`. O codigo do pai
e preservado, mesmo se o pai nao estiver na pagina ou no filtro solicitado.
Para reconstruir a arvore, percorra as paginas dos grupos sem filtro de pai.

Cada frase retorna `codfrase`, `codgrupo`, `codigo`, `titulo`, `status`,
`conteudo` e `formato`. O conteudo vem do BLOB inteiro, decodificado pelo codec
existente (texto do driver, ou UTF-8/Windows-1252/Latin1 para bytes legados).
Nao ha truncamento, trim, sanitizacao ou conversao HTML/RTF. Espacos,
quebras de linha, tabelas HTML e comandos RTF permanecem no campo `conteudo`.
O JSON escapa aspas e barras conforme necessario; use um parser JSON para
recuperar o texto. `formato` identifica HTML, RTF ou TEXTO sem alterar o corpo.
Quando o BLOB e NULL, `conteudo` e `formato` sao null. Texto vazio permanece
vazio e seu formato e TEXTO. RTF nao e convertido para HTML nesta API.
O consumidor deve definir sua politica de exibicao de HTML armazenado.

Detalhes retornam `success`, `data` e `timestamp`, inclusive para inativos.
Codigos positivos inexistentes retornam 404. Codigos invalidos, filtros
invalidos e paginacao fora dos limites retornam 400; sem JWT valido, 401.

O portal documental possui limite de tamanho de resposta; para paginas com
conteudos grandes, reduza pageSize ou use o detalhe pela API diretamente.
