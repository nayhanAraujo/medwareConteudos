# Assistente — frases e exportação

Em `/assistente/frases`, escolha um grupo e abra uma frase para editar.
O editor visual oferece negrito, itálico, sublinhado, alinhamento, fonte,
cor e desfazer/refazer. O texto formatado é salvo em RTF; não é necessário
escrever os comandos RTF manualmente. Confira a formatação no editor e salve.

## Importar de outro banco

Cadastre as origens em `ImportacaoBancoFrases:Origens` na configuração da API.
Cada origem usa um identificador sem espaços, um nome para exibição, o tipo
`Clinicas` ou `Referencias` e a chave de uma string em `ConnectionStrings`.

```json
{
  "ImportacaoBancoFrases": {
    "Origens": {
      "clinicas-servidor": { "Nome": "Laudos UX", "Tipo": "Clinicas", "Conexao": "BancoFrasesClinicas" },
      "referencias-servidor": { "Nome": "Referências legado", "Tipo": "Referencias", "Conexao": "BancoFrasesReferencias" }
    }
  }
}
```

Configure `ConnectionStrings__BancoFrasesClinicas` e
`ConnectionStrings__BancoFrasesReferencias` no ambiente da API ou via
secret local. Use o servidor, a porta e o alias ou caminho reconhecido
pelo Firebird de origem. A conta precisa de leitura em `FRASE` e em
`GRUPO` (CLINICAS) ou `GRUPOFRASE` (REFERENCIAS). A conexão antiga
`ConnectionStrings:ClinicasFrases` aparece como `CLINICAS.FDB` quando
nenhuma entrada com o identificador `clinicas` estiver configurada.

Em `/conteudos/banco-de-frases`, clique em **Importar de outro banco**,
escolha a origem e clique em **Conferir prévia**. A prévia mostra os
grupos e os códigos e títulos das frases a incluir no banco de Referências
do ambiente atual. Se a origem ou o plano de gravação mudar, gere outra
prévia antes de confirmar. A importação preserva o conteúdo, a hierarquia
dos grupos e o status dos novos registros de uma origem REFERENCIAS.
Frases idênticas são reaproveitadas e códigos conflitantes bloqueiam a carga.

## Copiar frases para o Assistente

Em `/assistente/frases`, selecione o grupo de destino e use **Importar de
Referências** para copiar as frases do grupo escolhido. O Assistente usa o
prefixo do grupo de destino e incrementa o maior sufixo numérico dessa
sequência. Por exemplo, no grupo 7, depois de `7.9` e `7.10` vem `7.11`.
Um grupo sem códigos no seu prefixo começa em `.1`. O título (sem distinção
de maiúsculas e minúsculas) e o conteúdo original identificam as frases já
cadastradas no mesmo grupo, mesmo quando o código é diferente. Frases HTML
abrem com uma prévia e um campo para editar o HTML original.

## Carga de Referências em produção

O arquivo [20261201-importar-frases-clinicas-referencias.sql](sql/scripts/20261201-importar-frases-clinicas-referencias.sql)
contém os 8 grupos e as 121 frases do CLINICAS. A carga usa as tabelas
`GRUPOFRASE` e `FRASE` do REFERENCIAS.FDB e pode ser repetida. Ela
mantém os códigos do CLINICAS, resolve os IDs no destino, preserva o HTML
e interrompe a transação se encontrar um grupo ambíguo ou uma frase
com o mesmo código no grupo e conteúdo divergente.

1. Confirme o alias ou o caminho do REFERENCIAS.FDB de produção, confira o
   esquema com o operador do banco e faça um backup restaurável.
2. Pause as gravações do módulo Banco de Frases durante a carga. Use o
   `isql` com `-bail -ch UTF8 -i <arquivo.sql>` e a conexão explícita ao
   banco alvo. Confira `BANCOALVO` e os totais de novos e reaproveitados.
   O `ROLLBACK` final desfaz a simulação.
3. Com o alvo e o resumo conferidos, copie o arquivo e troque apenas o
   `ROLLBACK` da última linha por `COMMIT`. Execute a cópia no mesmo alvo.
   Em caso de erro, o `isql -bail` encerra a sessão e desfaz a transação.
4. Confira os grupos e as frases em `/conteudos/banco-de-frases` e retome
   as gravações do módulo.

## Exportar um grupo

1. Selecione o grupo de frases.
2. Clique em **Exportar DOCX em ZIP**.
3. Abra o ZIP: há um documento por frase, com nome no formato
   `<id> - <título>.docx`. O identificador e o título ficam no nome do arquivo;
   o corpo contém apenas o texto da frase e sua formatação suportada, sem
   cabeçalho de identificação inserido pela aplicação.

A exportação usa todas as frases do grupo, não só a página visível. O ZIP é
montado no navegador e não cria arquivos no servidor. A conversão aceita
tabelas HTML. Imagens e tabelas ou objetos incorporados em RTF não são
suportados. Se uma frase não puder ser convertida, a tela informa o erro em
vez de entregar um ZIP parcial.

Roteiro de verificação: edite uma frase de teste com acentos, quebras de linha
e formatação, salve e reabra. Exporte um grupo com mais de uma frase e confira
os nomes e o conteúdo dos documentos. As verificações de navegador ficam em
`frontend/nuxt-app/tests/phraseRtf.browser.mjs` e `phraseDocx.browser.mjs`.
