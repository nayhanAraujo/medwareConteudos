using System.Data;
using System.Data.Common;
using System.Data.Odbc;
using System.Globalization;
using System.Numerics;
using System.Security.Cryptography;
using System.Text.Json;
using Dapper;
using FirebirdSql.Data.FirebirdClient;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MdwConteudos.Api.Infrastructure;
using MdwConteudos.Api.Modules.ConteudosImpressos;
using MdwConteudos.Api.Modules.Permissions;

namespace MdwConteudos.Api.Modules.Web;

public sealed class ImportacaoBancoFrases(
    IConfiguration configuration,
    IFirebirdConnectionFactory referencias,
    IAssistantFirebirdConnectionFactory assistente)
{
    public sealed record Grupo(int Id, int? Pai, string Nome, int Status);
    public sealed record Frase(int Grupo, string Codigo, string Titulo, string? Conteudo, int Status);
    public sealed record Resultado(int Grupos, int Frases, int Html, int Tabelas, int GruposNovos, int FrasesNovas);
    public sealed record OrigemDisponivel(string Id, string Nome, string Tipo);
    public sealed record FrasePrevia(string Codigo, string Titulo);
    public sealed record GrupoPrevia(int Id, string Nome, bool Novo, int Frases, IReadOnlyList<FrasePrevia> Novas);
    public sealed record Previa(Resultado Resumo, IReadOnlyList<GrupoPrevia> Grupos, int Rtf, string Identificador);

    private sealed record OrigemConfigurada(OrigemDisponivel Dados, string Conexao, string? ClientLibrary = null, string? DriverOdbc = null);
    private const string Clinicas = "Clinicas";
    private const string Referencias = "Referencias";
    private const string OrigemClinicasLegada = "clinicas";

    private const string LerFrases = "SELECT CODGRUPO AS Grupo, CODIGO AS Codigo, TITULO AS Titulo, FRASE AS Conteudo";

    public IReadOnlyList<OrigemDisponivel> ListarOrigens() =>
        OrigensConfiguradas().Select(o => o.Dados).OrderBy(o => o.Nome, StringComparer.CurrentCultureIgnoreCase).ToArray();

    public async Task<Resultado> ClinicasAsync(bool gravar, CancellationToken ct) =>
        (await ProcessarAsync(OrigemClinicasLegada, gravar, null, ct)).Resumo;

    public Task<Previa> AvaliarOrigemAsync(string origem, CancellationToken ct) => ProcessarAsync(origem, false, null, ct);

    public async Task<Resultado> ImportarOrigemAsync(string origem, string? identificador, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(identificador))
            throw new ConteudosImpressosException("Gere a prévia da origem antes de importar.");
        return (await ProcessarAsync(origem, true, identificador, ct)).Resumo;
    }

    private IEnumerable<OrigemConfigurada> OrigensConfiguradas()
    {
        var temClinicas = false;
        foreach (var item in configuration.GetSection("ImportacaoBancoFrases:Origens").GetChildren())
        {
            var tipo = item["Tipo"]?.Trim();
            if (string.Equals(tipo, Clinicas, StringComparison.OrdinalIgnoreCase)) tipo = Clinicas;
            if (string.Equals(tipo, Referencias, StringComparison.OrdinalIgnoreCase)) tipo = Referencias;
            if (tipo is not (Clinicas or Referencias)) continue;

            var chave = item["Conexao"]?.Trim();
            var conexao = string.IsNullOrEmpty(chave) ? null : configuration.GetConnectionString(chave);
            if (string.IsNullOrWhiteSpace(conexao)) continue;

            temClinicas |= string.Equals(item.Key, OrigemClinicasLegada, StringComparison.OrdinalIgnoreCase);
            var nome = item["Nome"]?.Trim();
            yield return new(new(item.Key, string.IsNullOrEmpty(nome) ? item.Key : nome, tipo), conexao,
                item["ClientLibrary"]?.Trim(), item["DriverOdbc"]?.Trim());
        }

        var legada = configuration.GetConnectionString("ClinicasFrases");
        if (!temClinicas && !string.IsNullOrWhiteSpace(legada))
            yield return new(new(OrigemClinicasLegada, "CLINICAS.FDB", Clinicas), legada);
    }

    private static DbConnection CriarConexaoOrigem(OrigemConfigurada fonte)
    {
        var options = new FbConnectionStringBuilder(fonte.Conexao) { Charset = "UTF8" };
        if (string.IsNullOrWhiteSpace(fonte.ClientLibrary))
            return new FbConnection(options.ToString());

        if (!Path.IsPathFullyQualified(fonte.ClientLibrary) || !File.Exists(fonte.ClientLibrary))
            throw new ConteudosImpressosException("Configure o caminho absoluto de uma biblioteca cliente Firebird acessível pela API.", 503);
        if (string.IsNullOrWhiteSpace(options.DataSource) || string.IsNullOrWhiteSpace(options.Database) || options.Port is < 1 or > 65535)
            throw new ConteudosImpressosException("A origem nativa precisa de servidor, porta TCP e banco configurados.", 503);
        if (string.IsNullOrWhiteSpace(options.UserID) || string.IsNullOrEmpty(options.Password))
            throw new ConteudosImpressosException("Configure o usuário e a senha da origem nativa Firebird.", 503);

        var host = options.DataSource;
        if (host.Contains(':') && !host.StartsWith('[')) host = $"[{host}]";
        var odbc = new OdbcConnectionStringBuilder
        {
            Driver = string.IsNullOrWhiteSpace(fonte.DriverOdbc) ? "Firebird/InterBase(r) driver" : fonte.DriverOdbc,
            ["DBNAME"] = $"inet://{host}:{options.Port}/{options.Database}",
            ["CLIENT"] = fonte.ClientLibrary,
            ["UID"] = options.UserID,
            ["PWD"] = options.Password,
            ["ROLE"] = options.Role,
            ["CHARSET"] = options.Charset,
            ["DIALECT"] = options.Dialect,
            ["READONLY"] = "Y"
        };
        return new OdbcConnection(odbc.ConnectionString);
    }

    private async Task<Previa> ProcessarAsync(string origemId, bool gravar, string? previaEsperada, CancellationToken ct)
    {
        var fonte = OrigensConfiguradas().SingleOrDefault(o => string.Equals(o.Dados.Id, origemId, StringComparison.OrdinalIgnoreCase))
            ?? throw new ConteudosImpressosException("A origem selecionada não está configurada na API.", 404);
        await using var origem = CriarConexaoOrigem(fonte);
        await origem.OpenAsync(ct);
        await using var leitura = origem is FbConnection firebird
            ? await firebird.BeginTransactionAsync(
                new FbTransactionOptions { TransactionBehavior = FbTransactionBehavior.Read | FbTransactionBehavior.Concurrency | FbTransactionBehavior.Wait }, ct)
            : await origem.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
        var esquemaClinicas = fonte.Dados.Tipo == Clinicas;
        var grupos = (await origem.QueryAsync<Grupo>(new CommandDefinition(
            esquemaClinicas
                ? "SELECT CODGRUPO AS Id, PAI AS Pai, GRUPO AS Nome, CAST(1 AS INTEGER) AS Status FROM GRUPO ORDER BY CODGRUPO"
                : "SELECT CODGRUPO AS Id, CODGRUPOPAI AS Pai, GRUPO AS Nome, CAST(STATUS AS INTEGER) AS Status FROM GRUPOFRASE ORDER BY CODGRUPO",
            transaction: leitura, cancellationToken: ct))).AsList();
        var frases = (await origem.QueryAsync<Frase>(new CommandDefinition(
            LerFrases + (esquemaClinicas ? ", CAST(1 AS INTEGER)" : ", CAST(STATUS AS INTEGER)") + " AS Status FROM FRASE ORDER BY CODFRASE",
            transaction: leitura, cancellationToken: ct))).AsList();
        await leitura.CommitAsync(ct);

        await using var destino = await referencias.OpenConnectionAsync(ct);
        await using var tx = await destino.BeginTransactionAsync(gravar
            ? new FbTransactionOptions
            {
                TransactionBehavior = FbTransactionBehavior.Consistency | FbTransactionBehavior.Write | FbTransactionBehavior.Wait,
                WaitTimeout = TimeSpan.FromSeconds(10),
                LockTables = new Dictionary<string, FbTransactionBehavior>
                {
                    ["GRUPOFRASE"] = FbTransactionBehavior.Protected | FbTransactionBehavior.LockWrite,
                    ["FRASE"] = FbTransactionBehavior.Protected | FbTransactionBehavior.LockWrite
                }
            }
            : new FbTransactionOptions { TransactionBehavior = FbTransactionBehavior.Read | FbTransactionBehavior.Concurrency | FbTransactionBehavior.Wait }, ct);
        var gruposDestino = (await destino.QueryAsync<Grupo>(new CommandDefinition(
            "SELECT CODGRUPO AS Id, CODGRUPOPAI AS Pai, GRUPO AS Nome, CAST(STATUS AS INTEGER) AS Status FROM GRUPOFRASE ORDER BY CODGRUPO",
            transaction: tx, cancellationToken: ct))).AsList();

        var mapa = new Dictionary<int, int>();
        var caminhos = new Dictionary<int, string>();
        var destinosMapeados = new HashSet<int>();
        var novos = new List<Grupo>();
        var filhos = grupos.ToLookup(g => g.Pai);
        var fila = new Queue<Grupo>(filhos[null]);
        var proximoId = gruposDestino.Select(g => g.Id).DefaultIfEmpty(0).Max();
        while (fila.TryDequeue(out var grupo))
        {
            int? pai = grupo.Pai is int idPai ? mapa[idPai] : null;
            caminhos.Add(grupo.Id, grupo.Pai is int grupoPai ? $"{caminhos[grupoPai]} / {grupo.Nome}" : grupo.Nome);
            var existentes = gruposDestino.Where(g => g.Pai == pai && MesmoCodigo(g.Nome, grupo.Nome)).ToArray();
            if (existentes.Length > 1)
                throw new ConteudosImpressosException($"Há mais de um grupo de destino com o nome \"{grupo.Nome}\" sob o mesmo grupo pai.", 409);
            var equivalente = existentes.SingleOrDefault();
            if (equivalente is null)
            {
                equivalente = grupo with { Id = checked(++proximoId), Pai = pai };
                gruposDestino.Add(equivalente);
                novos.Add(equivalente);
            }
            if (!destinosMapeados.Add(equivalente.Id))
                throw new ConteudosImpressosException($"A origem contém mais de um grupo com o caminho \"{caminhos[grupo.Id]}\".", 409);
            mapa.Add(grupo.Id, equivalente.Id);
            foreach (var filho in filhos[grupo.Id]) fila.Enqueue(filho);
        }

        if (mapa.Count != grupos.Count || frases.Any(f => !mapa.ContainsKey(f.Grupo)))
            throw new ConteudosImpressosException("A origem contém vínculos de grupo inválidos.", 409);

        var candidatas = frases.Select(f => f with { Grupo = mapa[f.Grupo] }).ToArray();
        var pendentes = await SelecionarNovasAsync(destino, tx, candidatas, ct);
        var totais = frases.ToLookup(f => f.Grupo);
        var inclusoes = pendentes.ToLookup(f => f.Grupo);
        var novosIds = novos.Select(g => g.Id).ToHashSet();
        var detalhes = grupos.Select(g => new GrupoPrevia(g.Id, caminhos[g.Id], novosIds.Contains(mapa[g.Id]),
            totais[g.Id].Count(), inclusoes[mapa[g.Id]].Select(f => new FrasePrevia(f.Codigo, f.Titulo)).ToArray())).ToArray();
        var bancoAlvo = await destino.ExecuteScalarAsync<string>(new CommandDefinition(
            "SELECT RDB$GET_CONTEXT('SYSTEM', 'DB_NAME') FROM RDB$DATABASE", transaction: tx, cancellationToken: ct));
        var conexaoAlvo = new FbConnectionStringBuilder(destino.ConnectionString);
        using var hash = SHA256.Create();
        using var assinatura = new CryptoStream(Stream.Null, hash, CryptoStreamMode.Write);
        JsonSerializer.Serialize(assinatura, new
        {
            fonte.Dados, Alvo = new { conexaoAlvo.DataSource, conexaoAlvo.Port, bancoAlvo },
            grupos, frases, mapa, novos, inclusoes = pendentes.Select(f => new { f.Grupo, f.Codigo })
        });
        assinatura.FlushFinalBlock();
        var identificador = Convert.ToHexString(hash.Hash!);
        if (previaEsperada is not null && identificador != previaEsperada)
            throw new ConteudosImpressosException("Os dados da origem ou do destino mudaram. Gere uma nova prévia antes de importar.", 409);

        if (gravar)
        {
            foreach (var grupo in novos)
                await destino.ExecuteAsync(new CommandDefinition(
                    "INSERT INTO GRUPOFRASE (CODGRUPO, CODGRUPOPAI, GRUPO, STATUS) VALUES (@Id, @Pai, @Nome, @Status)",
                    grupo, tx, cancellationToken: ct));
            await GravarFrasesAsync(destino, tx, pendentes, gerarId: false, ct);
            await tx.CommitAsync(ct);
        }

        return new(Resumir(frases, grupos.Count, novos.Count, pendentes.Count), detalhes,
            frases.Count(f => ConteudoTextCodec.IsRtf(f.Conteudo)), identificador);
    }

    public async Task<Resultado> AssistenteAsync(int grupoReferencia, int grupoAssistente, CancellationToken ct)
    {
        await using var origem = await referencias.OpenConnectionAsync(ct);
        var frases = (await origem.QueryAsync<Frase>(new CommandDefinition(
            LerFrases + ", STATUS AS Status FROM FRASE WHERE CODGRUPO = @Grupo ORDER BY CODFRASE",
            new { Grupo = grupoReferencia }, cancellationToken: ct))).AsList();
        if (frases.Count == 0)
            throw new ConteudosImpressosException("O grupo de referência não possui frases.", 404);

        await using var destino = await assistente.OpenConnectionAsync(ct);
        await using var tx = await destino.BeginTransactionAsync(new FbTransactionOptions
        {
            TransactionBehavior = FbTransactionBehavior.Consistency | FbTransactionBehavior.Write | FbTransactionBehavior.Wait,
            WaitTimeout = TimeSpan.FromSeconds(10),
            LockTables = new Dictionary<string, FbTransactionBehavior>
            {
                ["FRASE"] = FbTransactionBehavior.Protected | FbTransactionBehavior.LockWrite
            }
        }, ct);
        var grupo = await destino.ExecuteScalarAsync<int?>(new CommandDefinition(
            "SELECT CODGRUPO FROM GRUPO WHERE CODGRUPO = @Grupo", new { Grupo = grupoAssistente }, tx, cancellationToken: ct));
        if (grupo is null)
            throw new ConteudosImpressosException("Grupo do Assistente não encontrado.", 404);

        var existentes = await destino.QueryAsync<Frase>(new CommandDefinition(
            LerFrases + ", STATUS AS Status FROM FRASE WHERE CODGRUPO = @Grupo",
            new { Grupo = grupoAssistente }, tx, cancellationToken: ct));
        var pendentes = NumerarFrasesDoAssistente(grupoAssistente, frases, existentes);
        await GravarFrasesAsync(destino, tx, pendentes, gerarId: true, ct);
        await tx.CommitAsync(ct);
        return Resumir(frases, 1, 0, pendentes.Count);
    }

    private static List<Frase> NumerarFrasesDoAssistente(int grupo, IEnumerable<Frase> origem, IEnumerable<Frase> existentes)
    {
        var prefixo = grupo.ToString(CultureInfo.InvariantCulture) + ".";
        var ultimo = BigInteger.Zero;
        var conteudosPorTitulo = new Dictionary<string, HashSet<string?>>(StringComparer.OrdinalIgnoreCase);
        foreach (var frase in existentes)
        {
            ConteudosDoTitulo(frase.Titulo).Add(frase.Conteudo);
            var codigo = frase.Codigo.Trim();
            if (codigo.StartsWith(prefixo, StringComparison.Ordinal)
                && BigInteger.TryParse(codigo.AsSpan(prefixo.Length), NumberStyles.None, CultureInfo.InvariantCulture, out var numero))
                ultimo = BigInteger.Max(ultimo, numero);
        }

        var novas = new List<Frase>();
        foreach (var frase in origem)
        {
            if (string.IsNullOrWhiteSpace(frase.Titulo))
                throw new ConteudosImpressosException("A origem contém uma frase sem título.", 409);
            if (!ConteudosDoTitulo(frase.Titulo).Add(frase.Conteudo)) continue;

            ultimo++;
            var codigo = prefixo + ultimo.ToString(CultureInfo.InvariantCulture);
            if (codigo.Length > 32)
                throw new ConteudosImpressosException("A sequência do grupo excede o limite de 32 caracteres do código da frase.", 409);
            novas.Add(frase with { Grupo = grupo, Codigo = codigo, Status = frase.Status == 0 ? 0 : -1 });
        }
        return novas;

        HashSet<string?> ConteudosDoTitulo(string titulo)
        {
            var chave = titulo.Trim();
            if (!conteudosPorTitulo.TryGetValue(chave, out var conteudos))
            {
                conteudos = new HashSet<string?>(StringComparer.Ordinal);
                conteudosPorTitulo.Add(chave, conteudos);
            }
            return conteudos;
        }
    }

    private static async Task<List<Frase>> SelecionarNovasAsync(FbConnection destino, IDbTransaction tx, Frase[] candidatas, CancellationToken ct)
    {
        var pendentes = new List<Frase>();
        foreach (var grupo in candidatas.GroupBy(f => f.Grupo))
        {
            var existentes = (await destino.QueryAsync<Frase>(new CommandDefinition(
                LerFrases + ", STATUS AS Status FROM FRASE WHERE CODGRUPO = @Grupo",
                new { Grupo = grupo.Key }, tx, cancellationToken: ct))).AsList();
            foreach (var frase in grupo)
            {
                if (string.IsNullOrWhiteSpace(frase.Codigo) || string.IsNullOrWhiteSpace(frase.Titulo))
                    throw new ConteudosImpressosException("A origem contém frases sem código ou título.", 409);
                var correspondencias = existentes.Where(f => MesmoCodigo(f.Codigo, frase.Codigo)).ToArray();
                if (correspondencias.Length == 0)
                {
                    pendentes.Add(frase);
                    existentes.Add(frase);
                }
                else if (correspondencias.Length > 1 || correspondencias[0].Titulo != frase.Titulo || correspondencias[0].Conteudo != frase.Conteudo)
                    throw new ConteudosImpressosException($"O código \"{frase.Codigo}\" já existe no grupo de destino com dados diferentes ou em duplicidade.", 409);
            }
        }
        return pendentes;
    }

    private static async Task GravarFrasesAsync(FbConnection destino, IDbTransaction tx, List<Frase> frases, bool gerarId, CancellationToken ct)
    {
        if (frases.Count == 0) return;
        var id = gerarId ? 0 : await destino.ExecuteScalarAsync<int>(new CommandDefinition(
            "SELECT COALESCE(MAX(CODFRASE), 0) FROM FRASE", transaction: tx, cancellationToken: ct));
        foreach (var frase in frases)
        {
            var args = new { Id = gerarId ? (int?)null : checked(++id), frase.Grupo, frase.Codigo, frase.Titulo, Conteudo = new FirebirdTextBlob(frase.Conteudo), frase.Status };
            var codigo = await destino.ExecuteScalarAsync<int>(new CommandDefinition(
                "INSERT INTO FRASE (CODFRASE, CODGRUPO, CODIGO, TITULO, FRASE, STATUS) VALUES (@Id, @Grupo, @Codigo, @Titulo, @Conteudo, @Status) RETURNING CODFRASE",
                args, tx, cancellationToken: ct));
            var gravada = await destino.QuerySingleAsync<Frase>(new CommandDefinition(
                LerFrases + ", STATUS AS Status FROM FRASE WHERE CODFRASE = @Id", new { Id = codigo }, tx, cancellationToken: ct));
            if (gravada != frase)
                throw new ConteudosImpressosException($"O conteúdo gravado diverge da origem na frase \"{frase.Codigo}\". A importação foi cancelada.", 409);
        }
    }

    private static bool MesmoCodigo(string a, string b) => string.Equals(a.Trim(), b.Trim(), StringComparison.OrdinalIgnoreCase);

    private static Resultado Resumir(List<Frase> frases, int grupos, int gruposNovos, int frasesNovas) =>
        new(grupos, frases.Count, frases.Count(f => ConteudoTextCodec.IsHtml(f.Conteudo)),
            frases.Count(f => f.Conteudo?.Contains("<table", StringComparison.OrdinalIgnoreCase) == true),
            gruposNovos, frasesNovas);
}

[ApiController]
[Authorize]
public sealed class ImportacaoBancoFrasesController(ImportacaoBancoFrases importacao, ILogger<ImportacaoBancoFrasesController> logger) : ControllerBase
{
    public sealed record ImportarGrupoRequest(int GrupoReferencia, int GrupoAssistente);
    public sealed record ImportarOrigemRequest(string? Identificador);

    [HttpGet("api/web/conteudos/frases/importacao/origens")]
    [RequirePermission(PermissionDomains.Conteudos, PermissionActions.Importar)]
    public IActionResult ListarOrigens() => Ok(ApiResponse.Ok(importacao.ListarOrigens()));

    [HttpGet("api/web/conteudos/frases/importacao/origens/{origem}/previa")]
    [RequirePermission(PermissionDomains.Conteudos, PermissionActions.Importar)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public Task<IActionResult> AvaliarOrigem(string origem, CancellationToken ct) =>
        Executar(() => importacao.AvaliarOrigemAsync(origem, ct));

    [HttpPost("api/web/conteudos/frases/importacao/origens/{origem}")]
    [RequirePermission(PermissionDomains.Conteudos, PermissionActions.Importar)]
    public Task<IActionResult> ImportarOrigem(string origem, ImportarOrigemRequest request, CancellationToken ct) =>
        Executar(() => importacao.ImportarOrigemAsync(origem, request.Identificador, ct));

    [HttpGet("api/web/conteudos/frases/importacao-clinicas")]
    [RequirePermission(PermissionDomains.Conteudos, PermissionActions.Importar)]
    public Task<IActionResult> Avaliar(CancellationToken ct) => Executar(() => importacao.ClinicasAsync(false, ct));

    [HttpPost("api/web/conteudos/frases/importacao-clinicas")]
    [RequirePermission(PermissionDomains.Conteudos, PermissionActions.Importar)]
    public Task<IActionResult> ImportarClinicas(CancellationToken ct) => Executar(() => importacao.ClinicasAsync(true, ct));

    [HttpPost("api/web/assistente/frases/importacao-referencias")]
    [RequirePermission(PermissionDomains.Assistente, PermissionActions.Importar)]
    [RequirePermission(PermissionDomains.Conteudos, PermissionActions.Visualizar)]
    public Task<IActionResult> ImportarReferencias(ImportarGrupoRequest request, CancellationToken ct) =>
        Executar(() => importacao.AssistenteAsync(request.GrupoReferencia, request.GrupoAssistente, ct));

    private async Task<IActionResult> Executar<T>(Func<Task<T>> acao)
    {
        try { return Ok(ApiResponse.Ok(await acao())); }
        catch (ConteudosImpressosException ex)
        {
            return StatusCode(ex.StatusCode, ApiResponse.Fail("Importação de frases", ex.Message));
        }
        catch (OdbcException ex) when (ex.Errors.Cast<OdbcError>().Any(e => e.SQLState is "IM002" or "IM003" or "IM014"))
        {
            logger.LogWarning(ex, "O driver ODBC da origem Firebird não está disponível.");
            return StatusCode(503, ApiResponse.Fail("Importação de frases", "O driver Firebird ODBC configurado não pôde ser carregado no host da API. Confira o nome registrado e a arquitetura."));
        }
        catch (DbException ex) when (ex is FbException or OdbcException)
        {
            logger.LogWarning(ex, "Falha na importação do banco de frases.");
            return UnprocessableEntity(ApiResponse.Fail("Importação de frases", "O Firebird não concluiu a operação. Confira a conexão, a compatibilidade dos dados e tente novamente."));
        }
        catch (ArgumentException ex)
        {
            logger.LogWarning(ex, "Configuração inválida da conexão de importação do banco de frases.");
            return UnprocessableEntity(ApiResponse.Fail("Importação de frases", "Confira a configuração da conexão na API."));
        }
    }
}
