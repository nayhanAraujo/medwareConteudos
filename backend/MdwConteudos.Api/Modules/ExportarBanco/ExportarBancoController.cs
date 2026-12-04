using System.Net;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http.Timeouts;
using Microsoft.AspNetCore.Mvc;
using MdwConteudos.Api.Infrastructure;
using MdwConteudos.Api.Modules.Permissions;
using MdwConteudos.Exportacao;

namespace MdwConteudos.Api.Modules.ExportarBanco;

[ApiController]
[Route("api/web/exportar-banco")]
[Authorize]
[RequirePermission(PermissionDomains.Configuracoes, PermissionActions.ExportarBanco)]
public sealed class ExportarBancoController(IExportarBancoService service, IConfiguration configuration,
    ILogger<ExportarBancoController> logger) : ControllerBase
{
    private sealed record FonteDireta(string Nome, ExportarBancoConnectionRequest Conexao);

    private IEnumerable<FonteDireta> FontesDiretas()
    {
        if (!configuration.GetValue<bool>("Exportacao:Direto:Habilitado")) yield break;
        foreach (var fonte in configuration.GetSection("Exportacao:Direto:Fontes").GetChildren())
        {
            var host = fonte["Host"]?.Trim();
            if (string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase)) host = "127.0.0.1";
            if (host is null || !IPAddress.TryParse(host, out var address) || !IPAddress.IsLoopback(address)) continue;
            var porta = fonte.GetValue<int?>("Porta") ?? 3050;
            var banco = fonte["Banco"]?.Trim();
            if (porta is < 1 or > 65535 || string.IsNullOrWhiteSpace(banco) ||
                string.IsNullOrWhiteSpace(fonte["Usuario"]) || string.IsNullOrEmpty(fonte["Senha"])) continue;
            yield return new FonteDireta(fonte["Nome"] ?? fonte.Key,
                new(address.ToString(), porta, banco, fonte["Usuario"], fonte["Senha"], fonte["Charset"]));
        }
    }

    private ExportarBancoConnectionRequest? Resolver(string host, int porta, string banco)
    {
        if (string.Equals(host?.Trim(), "localhost", StringComparison.OrdinalIgnoreCase)) host = "127.0.0.1";
        if (!IPAddress.TryParse(host, out var address) || !IPAddress.IsLoopback(address)) return null;
        return FontesDiretas().Select(f => f.Conexao).FirstOrDefault(f =>
            f.Host == address.ToString() && f.Port == porta && f.Database.Equals(banco, StringComparison.OrdinalIgnoreCase));
    }

    [HttpGet("direto/fontes")]
    public IActionResult Fontes() => Ok(ApiResponse.Ok(FontesDiretas().Select(f =>
        new { f.Nome, f.Conexao.Host, f.Conexao.Port, f.Conexao.Database }).ToArray()));

    [HttpPost("catalogo")]
    public async Task<IActionResult> Catalogo(ExportarBancoConnectionRequest request, CancellationToken ct)
    {
        var origem = Resolver(request.Host, request.Port, request.Database);
        if (origem is null) return BadRequest(ApiResponse.Fail("Selecione uma fonte localhost cadastrada."));
        try
        {
            var catalogo = await service.ListarCatalogoAsync(origem, ct);
            return Ok(ApiResponse.Ok(catalogo with { Summary = "Conexão direta com o Firebird local da API." }));
        }
        catch (ExportarBancoValidationException ex) { return BadRequest(ApiResponse.Fail(ex.Message)); }
        catch (ExportarBancoConnectionException) { return BadRequest(ApiResponse.Fail("Falha ao conectar ao Firebird local da API.")); }
    }

    [HttpPost("tabela")]
    [RequestTimeout(600000)]
    public async Task<IActionResult> ExportarTabela(ExportarBancoTabelaRequest request, CancellationToken ct)
    {
        var origem = Resolver(request.Host, request.Port, request.Database);
        if (origem is null) return BadRequest(ApiResponse.Fail("Selecione uma fonte localhost cadastrada."));
        try
        {
            await service.ExportarTabelaAsync(request with { Host = origem.Host, Port = origem.Port, Database = origem.Database,
                User = origem.User, Password = origem.Password, Charset = origem.Charset }, Response.Body,
                (fileName, contentType) =>
                {
                    Response.ContentType = contentType;
                    Response.Headers.CacheControl = "no-store";
                    Response.Headers.ContentDisposition = $"attachment; filename=\"{fileName}\"";
                }, ct);
            await Response.Body.FlushAsync(ct);
            return new EmptyResult();
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            HttpContext.Abort();
            return new EmptyResult();
        }
        catch (Exception ex)
        {
            logger.LogWarning("Exportação direta falhou ({Tipo}).", ex.GetType().Name);
            if (Response.HasStarted)
            {
                HttpContext.Abort();
                return new EmptyResult();
            }
            Response.Headers.Remove("Content-Disposition");
            return ex switch
            {
                ExportarBancoValidationException => BadRequest(ApiResponse.Fail(ex.Message)),
                ExportarBancoConnectionException => BadRequest(ApiResponse.Fail("Falha ao conectar ao Firebird local da API.")),
                _ => StatusCode(500, ApiResponse.Fail("A tabela não pôde ser exportada."))
            };
        }
    }
}
