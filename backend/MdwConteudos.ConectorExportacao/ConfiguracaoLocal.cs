using System.Net.Http.Json;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text.Json;
using MdwConteudos.Exportacao;

namespace MdwConteudos.ConectorExportacao;

internal sealed record ConfiguracaoLocal(Uri Portal, string Token, ExportarBancoConnectionRequest Conexao, string[] Tabelas)
{
    private static readonly string Pasta = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
        "MdwConteudosConectorExportacao");
    private static readonly string Arquivo = Path.Combine(Pasta, "configuracao.dat");

    public static HttpClient Http(Uri portal) => new(new HttpClientHandler { AllowAutoRedirect = false })
    {
        BaseAddress = new Uri(portal, "/api/conector-exportacao/v1/"),
        Timeout = TimeSpan.FromMinutes(5)
    };

    public static DateTime UltimaAlteracao => File.GetLastWriteTimeUtc(Arquivo);

    public static ConfiguracaoLocal? Ler()
    {
        if (!File.Exists(Arquivo)) return null;
        var dados = ProtectedData.Unprotect(File.ReadAllBytes(Arquivo), null, DataProtectionScope.LocalMachine);
        try { return JsonSerializer.Deserialize<ConfiguracaoLocal>(dados); }
        finally { CryptographicOperations.ZeroMemory(dados); }
    }

    public static async Task ConfigurarAsync()
    {
        using var identity = WindowsIdentity.GetCurrent();
        if (!new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator))
            throw new InvalidOperationException("Abra o PowerShell como administrador para configurar o conector.");

        var portalText = Perguntar("URL HTTPS do portal");
        if (!Uri.TryCreate(portalText, UriKind.Absolute, out var portal) || portal.Scheme != Uri.UriSchemeHttps ||
            portal.AbsolutePath != "/" || portal.UserInfo.Length != 0 || portal.Query.Length != 0 || portal.Fragment.Length != 0)
            throw new ArgumentException("Informe a origem HTTPS do portal, sem caminho, usuário ou senha.");
        var codigo = Segredo("Código de ativação");
        var host = Perguntar("Host Firebird", "localhost");
        if (!int.TryParse(Perguntar("Porta Firebird", "3050"), out var porta) || porta is < 1 or > 65535)
            throw new ArgumentException("Porta Firebird inválida.");
        var banco = Perguntar("Alias ou caminho do banco");
        var usuario = Perguntar("Usuário Firebird de leitura");
        var senha = Segredo("Senha Firebird");
        var charset = Perguntar("Charset Firebird", "ISO8859_1");
        var tabelas = Perguntar("Tabelas autorizadas (separadas por vírgula)")
            .Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .Select(t => t.ToUpperInvariant()).Distinct(StringComparer.Ordinal).ToArray();
        if (tabelas.Length == 0 || tabelas.Any(t => !ExportarBancoService.NomeTabelaValido(t)))
            throw new ArgumentException("Informe pelo menos uma tabela autorizada e use os nomes físicos do banco.");

        var conexao = new ExportarBancoConnectionRequest(host, porta, banco, usuario, senha, charset);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        try
        {
            var catalogo = await new ExportarBancoService().ListarCatalogoAsync(conexao, timeout.Token);
            if (tabelas.Except(catalogo.Tabelas.Select(t => t.Nome), StringComparer.Ordinal).Any())
                throw new InvalidOperationException("Uma ou mais tabelas autorizadas não estão no catálogo do banco.");
        }
        catch (Exception ex) when (ex is ExportarBancoValidationException or ExportarBancoConnectionException
            or FirebirdSql.Data.FirebirdClient.FbException or OperationCanceledException)
        {
            throw new InvalidOperationException("Falha no teste local com o Firebird. Confira a instância e a conta de leitura.");
        }
        PrepararPasta();

        using var http = Http(portal);
        using var resposta = await http.PostAsJsonAsync("ativar", new AtivacaoConector(codigo));
        if (!resposta.IsSuccessStatusCode) throw new InvalidOperationException("Ativação rejeitada. Confira o portal e a validade do código.");
        var credencial = await resposta.Content.ReadFromJsonAsync<CredencialConector>()
            ?? throw new InvalidOperationException("O portal não devolveu a credencial do conector.");

        var dados = JsonSerializer.SerializeToUtf8Bytes(new ConfiguracaoLocal(portal, credencial.Token, conexao, tabelas));
        var temporario = Path.Combine(Pasta, Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            File.WriteAllBytes(temporario, ProtectedData.Protect(dados, null, DataProtectionScope.LocalMachine));
            File.Move(temporario, Arquivo, overwrite: true);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(dados);
            File.Delete(temporario);
        }
        Console.WriteLine("Conector vinculado. O serviço Windows carregará a configuração automaticamente.");
    }

    private static void PrepararPasta()
    {
        var info = new DirectoryInfo(Pasta);
        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        foreach (var (sid, rights) in new[]
        {
            (WellKnownSidType.BuiltinAdministratorsSid, FileSystemRights.FullControl),
            (WellKnownSidType.LocalSystemSid, FileSystemRights.FullControl),
            (WellKnownSidType.LocalServiceSid, FileSystemRights.ReadAndExecute)
        })
        {
            security.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid, null), rights,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
        }
        if (!info.Exists) info.Create(security);
        if (info.Attributes.HasFlag(FileAttributes.ReparsePoint))
            throw new InvalidOperationException("O diretório de configuração deve ser um diretório físico.");
        info.SetAccessControl(security);
    }

    private static string Perguntar(string rotulo, string? padrao = null)
    {
        Console.Write(padrao is null ? $"{rotulo}: " : $"{rotulo} [{padrao}]: ");
        var valor = Console.ReadLine()?.Trim();
        return string.IsNullOrEmpty(valor) ? padrao ?? throw new ArgumentException($"{rotulo} é obrigatório.") : valor;
    }

    private static string Segredo(string rotulo)
    {
        Console.Write($"{rotulo}: ");
        if (Console.IsInputRedirected) throw new InvalidOperationException("Use um console interativo para informar segredos.");
        var valor = new System.Text.StringBuilder();
        while (true)
        {
            var tecla = Console.ReadKey(intercept: true);
            if (tecla.Key == ConsoleKey.Enter) break;
            if (tecla.Key == ConsoleKey.Backspace && valor.Length > 0) valor.Length--;
            else if (!char.IsControl(tecla.KeyChar)) valor.Append(tecla.KeyChar);
        }
        Console.WriteLine();
        return valor.Length > 0 ? valor.ToString() : throw new ArgumentException($"{rotulo} é obrigatório.");
    }
}
