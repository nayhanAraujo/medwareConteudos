# Exportação Firebird com o conector Windows

O **Conector Windows** consulta o Firebird dentro da rede do cliente e envia um ZIP para download temporário no portal. O serviço precisa alcançar o Firebird na rede local e acessar a origem HTTPS do portal por TCP 443. A conexão com o portal parte do cliente. A porta do Firebird continua restrita à rede clínica.

## Publicação do portal

1. Confira o banco **central** de destino, faça backup consistente e aplique, com autorização explícita para esse alvo, a migração aditiva `docs/sql/scripts/add-exportacao-conector.sql` pelo comando de migração existente `dotnet MdwConteudos.Api.dll --migrate-database`. O deploy desabilitado não depende de executar a migração automaticamente. O arquivo SQL também pode ser aplicado pelo `isql` em uma conexão administrativa com parada no primeiro erro, em coordenação com a migração do release.
2. Publique API e Nuxt da mesma versão. Reserve um diretório absoluto em volume criptografado e fora dos diretórios públicos e das rotinas de backup. Restrinja leitura e gravação à identidade da API e aos administradores do servidor. Em instalações IIS, mantenha o limite de requisição de 110 MiB nos dois sites e o HTTPS encaminhado pelo proxy confiável. O armazenamento de artefatos deste release pressupõe uma instância da API.
3. Habilite `Exportacao:Conector:Habilitado` e configure `Exportacao:Conector:Diretorio` no ambiente da API. A API valida o esquema e o caminho ao inicializar com o conector habilitado. Reinicie somente o componente da API para carregar a configuração.
4. No portal, dê ao operador a permissão **Configurações → Exportar banco de dados**. Em **Administrar conectores e acessos**, selecione o cliente, autorize os usuários e cadastre uma fonte. O código de ativação é válido por 15 minutos e deve ser entregue à TI do cliente por um canal privado.
5. Para voltar à versão anterior, desabilite a função do conector e reverta API e Nuxt juntos. A migração aditiva pode permanecer. No caso de falha de execução do SQL, preserve o banco alvo e confira a transação e o backup antes de iniciar outro deploy.

## Instalação no cliente

1. A TI baixa o MSI assinado e verifica a assinatura e o SHA-256 da entrega. Instale uma vez como administrador no servidor Firebird ou em outra máquina Windows x64 que consiga alcançar o banco. O serviço inicia automaticamente usando a conta **LocalService**.
2. Em **PowerShell como administrador**, execute:

   ```powershell
   & "$env:ProgramFiles\MDW Conteúdos Conector Exportação\MdwConteudos.ConectorExportacao.exe" configurar
   ```

3. Informe a origem HTTPS do portal, o código de ativação, o host e a porta do Firebird, o alias ou caminho, as credenciais de uma conta de leitura e a lista de tabelas autorizadas. Se o serviço e o Firebird estiverem na mesma máquina, use `localhost`. A configuração testa a conexão e verifica as tabelas antes de consumir o código. Os segredos ficam protegidos pelo Windows em `%ProgramData%\MdwConteudosConectorExportacao`.
4. Aguarde o primeiro contato em **Administrar conectores e acessos**, selecione a fonte na página e teste **Conectar e listar tabelas**. Escolha as tabelas, o escopo e o formato. O ZIP fica disponível por até uma hora e tem limite de 100 MiB por pedido. O pedido pode ser cancelado enquanto estiver na fila ou em execução.
5. Para atualização, use um MSI assinado de versão superior. Para desativação definitiva, revogue a fonte no portal antes de desinstalar pelo Windows. Preserve a configuração protegida durante atualizações. Depois de uma desinstalação definitiva, remova o arquivo de configuração protegido conforme o procedimento de TI. Se um código vencer, gere outro para a fonte ainda sem ativação. Se a credencial já foi emitida e a gravação local falhar, revogue essa fonte e cadastre outra.

O portal informa o último contato e o estado dos pedidos. Para investigar uma falha do serviço, consulte **Visualizador de Eventos → Aplicativo** e os logs da API pelo horário da operação. Pedidos podem ser reservados novamente uma vez após perda da conexão. O progresso, os arquivos temporários e o catálogo expiram automaticamente.

## Modo direto com localhost

Configure a API com `Exportacao:Direto:Habilitado=true` e preencha `Exportacao:Direto:Fontes` com uma ou mais fontes. Cada fonte possui `Nome`, `Host` (por exemplo `localhost`), `Porta`, `Banco`, `Usuario`, `Senha` e `Charset`. Forneça a senha por configuração privada. Na página escolha **Conexão direta (localhost da API)**. O Firebird precisa estar na mesma máquina da API. Na produção central, mantenha esse modo desabilitado salvo quando existir uma fonte local aprovada.

## Build do instalador

Em uma máquina Windows de build com .NET SDK 10 e PowerShell 7, execute:

```powershell
pwsh -File tools/production/conector-exportacao/Build-Conector.ps1 -OutputDirectory C:\Pacotes\Conector-1.0.0 -Versao 1.0.0 -CertificadoThumbprint THUMBPRINT
```

A assinatura usa o SignTool do Windows SDK e um certificado de assinatura de código no ambiente de build. Para teste interno sem certificado, substitua o parâmetro do certificado por `-PilotoSemAssinatura`. Valide instalação, atualização e remoção em Windows Server 2022/2025 ou Windows 11 x64 antes de distribuir.
