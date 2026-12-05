# Descontinuação da exportação Firebird no portal

A exportação passa para o aplicativo Windows MDW Conteúdos - Exportador Firebird. A solução do aplicativo, o ZIP portátil, o MSI e o código-fonte são distribuídos fora do pacote do portal.

Antes de publicar a versão do portal, confirme a instalação do desktop nas estações que ainda usam a exportação web e aguarde a conclusão dos trabalhos em andamento. Os endereços da API usados pela página e pelo conector deixam de estar disponíveis com a publicação. O endereço anterior da página exibe um aviso sobre a mudança.

Depois do corte, retire de operação o serviço **MDW Conteúdos - Conector de Exportação** nas máquinas identificadas no inventário da equipe. Preserve os arquivos exportados e os registros necessários para auditoria ou reversão. O novo deploy dispensa a migração do conector. As tabelas e permissões históricas já existentes ficam no banco central até uma decisão explícita sobre retenção.

Para voltar ao fluxo web, publique a versão anterior do portal e da API e reative os conectores correspondentes. O esquema legado continua disponível nos ambientes em que já foi aplicado.
