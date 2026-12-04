using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MdwConteudos.Api.Infrastructure;
using MdwConteudos.Api.Modules.Auditoria;
using MdwConteudos.Api.Modules.Permissions;
using MdwConteudos.Exportacao;

namespace MdwConteudos.Api.Modules.ExportarBanco;

[ApiController]
[Authorize]
[RequirePermission(PermissionDomains.Configuracoes, PermissionActions.ExportarBanco)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/web/exportar-banco/conector")]
public sealed class ExportacaoWebController(ExportacaoStore store, ExportacaoArquivos arquivos, AuditWriter audit) : ControllerBase
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private int Usuario => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    [HttpGet("fontes")]
    public async Task<IActionResult> Fontes(CancellationToken ct)
        => Ok(ApiResponse.Ok(new { habilitado = arquivos.Habilitado,
            fontes = arquivos.Habilitado ? await store.FontesAsync(Usuario, false, ct) : [] }));

    [HttpPost("fontes/{fonte:long}/pedidos")]
    public async Task<IActionResult> Criar(long fonte, PedidoExportacao pedido, CancellationToken ct)
    {
        if (!arquivos.Habilitado) return NotFound();
        if (pedido.Tipo == "catalogo")
            pedido = new PedidoExportacao("catalogo");
        else if (pedido.Tipo != "exportacao" || pedido.Tabelas is not { Length: > 0 and <= ProtocoloExportacao.LimiteTabelas } tabelas ||
            tabelas.Any(t => !ExportarBancoService.NomeTabelaValido(t)) || tabelas.ToHashSet().Count != tabelas.Length ||
            pedido.Formato is not ("csv" or "json") || pedido.Escopo is not ("geral" or "medico") ||
            (pedido.Escopo == "medico" && (pedido.CodMedico is not > 0 || tabelas.Any(t => !ExportarBancoService.PermiteEscopoMedico(t)))))
            return BadRequest(ApiResponse.Fail("Tabelas, formato ou escopo inválidos."));
        try
        {
            var id = await store.CriarPedidoAsync(fonte, Usuario, pedido, ct);
            if (id is null) return NotFound();
            await audit.TryRecordAsync("configuracoes", "exportar_banco", "iniciado", pedido.Tipo, Usuario, ct);
            return Accepted(ApiResponse.Ok(new { id }));
        }
        catch (ExportarBancoValidationException ex) { return Conflict(ApiResponse.Fail(ex.Message)); }
    }

    [HttpGet("pedidos/{id:long}")]
    public async Task<IActionResult> Estado(long id, CancellationToken ct)
    {
        if (!arquivos.Habilitado) return NotFound();
        var pedido = await store.ConsultarAsync(id, Usuario, ct);
        if (pedido is null) return NotFound();
        var catalogo = pedido.Estado == "concluido" && pedido.CatalogoJson is not null
            ? JsonSerializer.Deserialize<ExportarBancoCatalogoResult>(pedido.CatalogoJson, Json) : null;
        return Ok(ApiResponse.Ok(new { pedido.Id, pedido.Estado, pedido.TabelasConcluidas, pedido.Erro, catalogo,
            expira = DateTime.SpecifyKind(pedido.Expira, DateTimeKind.Utc) }));
    }

    [HttpDelete("pedidos/{id:long}")]
    public async Task<IActionResult> Cancelar(long id, CancellationToken ct)
        => arquivos.Habilitado && await store.CancelarAsync(id, Usuario, ct)
            ? NoContent() : NotFound();

    [HttpGet("pedidos/{id:long}/arquivo")]
    public async Task<IActionResult> Download(long id, CancellationToken ct)
    {
        if (!arquivos.Habilitado) return NotFound();
        var pedido = await store.ConsultarAsync(id, Usuario, ct);
        if (pedido is not { Estado: "concluido", Arquivo: { } arquivo }) return NotFound();
        var stream = arquivos.Abrir(arquivo);
        if (stream is null) return NotFound();
        await audit.TryRecordAsync("configuracoes", "download_exportacao", "iniciado", actorId: Usuario, ct: ct);
        return File(stream, "application/zip", $"exportacao-{id}.zip");
    }
}

[ApiController]
[Authorize(Roles = "admin")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/web/exportar-banco/conector/admin")]
public sealed class ExportacaoAdminController(ExportacaoStore store, ExportacaoArquivos arquivos) : ControllerBase
{
    public sealed record NovaFonte(int Cliente, string Nome);

    [HttpGet("fontes")]
    public async Task<IActionResult> Fontes(CancellationToken ct)
        => arquivos.Habilitado ? Ok(ApiResponse.Ok(await store.FontesAsync(0, true, ct))) : NotFound();

    [HttpGet("acessos")]
    public async Task<IActionResult> Acessos([FromQuery] int cliente, CancellationToken ct)
        => arquivos.Habilitado ? Ok(ApiResponse.Ok(await store.AcessosAsync(cliente, ct))) : NotFound();

    [HttpPost("fontes")]
    public async Task<IActionResult> Criar(NovaFonte request, CancellationToken ct)
    {
        if (!arquivos.Habilitado) return NotFound();
        if (request.Nome.Trim().Length is < 1 or > 100) return BadRequest(ApiResponse.Fail("Informe um nome de até 100 caracteres."));
        var fonte = await store.CriarFonteAsync(request.Cliente, request.Nome.Trim(), ct);
        return fonte is { } resultado ? Ok(ApiResponse.Ok(new { resultado.Id, resultado.Codigo })) : NotFound();
    }

    [HttpPost("fontes/{id:long}/ativacao")]
    public async Task<IActionResult> Ativacao(long id, CancellationToken ct)
    {
        if (!arquivos.Habilitado) return NotFound();
        var codigo = await store.RenovarAtivacaoAsync(id, ct);
        return codigo is null ? Conflict(ApiResponse.Fail("Somente conectores ainda sem ativação permitem gerar outro código."))
            : Ok(ApiResponse.Ok(new { id, codigo }));
    }

    [HttpDelete("fontes/{id:long}")]
    public async Task<IActionResult> Revogar(long id, CancellationToken ct)
    {
        if (!arquivos.Habilitado) return NotFound();
        await store.RevogarAsync(id, ct);
        return NoContent();
    }

    [HttpPut("clientes/{cliente:int}/usuarios/{usuario:int}")]
    [HttpDelete("clientes/{cliente:int}/usuarios/{usuario:int}")]
    public async Task<IActionResult> Vinculo(int cliente, int usuario, CancellationToken ct)
        => arquivos.Habilitado && await store.VinculoAsync(cliente, usuario, HttpMethods.IsPut(Request.Method), ct)
            ? NoContent() : NotFound();
}
