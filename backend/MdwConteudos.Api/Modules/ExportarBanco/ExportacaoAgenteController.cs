using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MdwConteudos.Exportacao;

namespace MdwConteudos.Api.Modules.ExportarBanco;

[ApiController]
[AllowAnonymous]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/conector-exportacao/v1")]
public sealed class ExportacaoAgenteController(ExportacaoStore store, ExportacaoArquivos arquivos) : ControllerBase
{
    private static readonly HashSet<string> Erros = ["conexao", "validacao", "limite", "exportacao", "upload"];

    private bool Disponivel => arquivos.Habilitado && Request.IsHttps;

    private async Task<long?> AutorizarAsync(CancellationToken ct)
    {
        const string scheme = "Conector ";
        var header = Request.Headers.Authorization.ToString();
        return header.StartsWith(scheme, StringComparison.OrdinalIgnoreCase)
            ? await store.AutorizarConectorAsync(header[scheme.Length..], ct) : null;
    }

    [HttpPost("ativar")]
    [RequestSizeLimit(4096)]
    public async Task<IActionResult> Ativar(AtivacaoConector request, CancellationToken ct)
    {
        if (!Disponivel) return NotFound();
        var credencial = await store.AtivarAsync(request.Codigo, ct);
        return credencial is null ? Unauthorized() : Ok(credencial);
    }

    [HttpPost("reservar")]
    public async Task<IActionResult> Reservar(CancellationToken ct)
    {
        if (!Disponivel) return NotFound();
        if (await AutorizarAsync(ct) is not long fonte) return Unauthorized();
        var trabalho = await store.ReservarAsync(fonte, ct);
        return trabalho is null ? NoContent() : Ok(trabalho);
    }

    [HttpPut("pedidos/{id:long}/progresso")]
    [RequestSizeLimit(4096)]
    public async Task<IActionResult> Progresso(long id, ProgressoExportacao progresso, CancellationToken ct)
    {
        if (!Disponivel) return NotFound();
        if (await AutorizarAsync(ct) is not long fonte) return Unauthorized();
        if (!ExportacaoStore.IsHex(progresso.Reserva, 32) || progresso.TabelasConcluidas is < 0 or > ProtocoloExportacao.LimiteTabelas)
            return BadRequest();
        return await store.ProgressoAsync(id, fonte, progresso, ct) ? NoContent() : Conflict();
    }

    [HttpPut("pedidos/{id:long}/catalogo")]
    [RequestSizeLimit(2 * 1024 * 1024)]
    public async Task<IActionResult> Catalogo(long id, CatalogoConector request, CancellationToken ct)
    {
        if (!Disponivel) return NotFound();
        if (await AutorizarAsync(ct) is not long fonte) return Unauthorized();
        if (!ExportacaoStore.IsHex(request.Reserva, 32) ||
            request.Catalogo.Tabelas.Any(t => !ExportarBancoService.NomeTabelaValido(t.Nome))) return BadRequest();
        return await store.FinalizarAsync(id, fonte, request.Reserva, null, request.Catalogo with { Summary = "" }, null, ct)
            ? NoContent() : Conflict();
    }

    [HttpPut("pedidos/{id:long}/falha")]
    [RequestSizeLimit(4096)]
    public async Task<IActionResult> Falha(long id, FalhaExportacao request, CancellationToken ct)
    {
        if (!Disponivel) return NotFound();
        if (await AutorizarAsync(ct) is not long fonte) return Unauthorized();
        if (!ExportacaoStore.IsHex(request.Reserva, 32) || !Erros.Contains(request.Codigo)) return BadRequest();
        return await store.FinalizarAsync(id, fonte, request.Reserva, null, null, request.Codigo, ct) ? NoContent() : Conflict();
    }

    [HttpPut("pedidos/{id:long}/arquivo")]
    [RequestSizeLimit(ProtocoloExportacao.LimiteArquivo)]
    public async Task<IActionResult> Arquivo(long id, CancellationToken ct)
    {
        if (!Disponivel) return NotFound();
        if (await AutorizarAsync(ct) is not long fonte) return Unauthorized();
        var reserva = Request.Headers["X-Exportacao-Reserva"].ToString();
        var hash = Request.Headers["X-Exportacao-Sha256"].ToString();
        if (!ExportacaoStore.IsHex(reserva, 32) || Request.ContentLength is not long length) return BadRequest();
        var pedido = await store.PedidoReservadoAsync(id, fonte, reserva, ct);
        if (pedido is null) return Conflict();
        string arquivo;
        try { arquivo = await arquivos.ReceberAsync(Request.Body, length, hash, pedido, ct); }
        catch (InvalidDataException) { return BadRequest(); }

        // After a successful upload, do not tie database publication to the connector socket.
        // An uncertain commit leaves the file for the expiration worker.
        using var commitTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        if (await store.FinalizarAsync(id, fonte, reserva, arquivo, null, null, commitTimeout.Token)) return NoContent();
        arquivos.Excluir(arquivo);
        return Conflict();
    }
}
