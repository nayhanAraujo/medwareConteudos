using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http.Timeouts;
using Microsoft.AspNetCore.Mvc;
using MdwConteudos.Api.Infrastructure;
using MdwConteudos.Api.Modules.Permissions;

namespace MdwConteudos.Api.Modules.ExportarBanco;

[ApiController]
[Route("api/web/exportar-banco")]
[Authorize]
public sealed class ExportarBancoController(
    IExportarBancoService service,
    ILogger<ExportarBancoController> logger) : ControllerBase
{
    [HttpPost("catalogo")]
    [RequirePermission(PermissionDomains.Configuracoes, PermissionActions.ExportarBanco)]
    public Task<IActionResult> Catalogo(ExportarBancoConnectionRequest request, CancellationToken ct)
        => Execute(() => service.ListarCatalogoAsync(request, ct), "listar o catálogo do banco");

    [HttpPost("tabela")]
    [RequirePermission(PermissionDomains.Configuracoes, PermissionActions.ExportarBanco)]
    [RequestTimeout(600000)]
    public async Task ExportarTabela(ExportarBancoTabelaRequest request, CancellationToken ct)
    {
        try
        {
            await service.ExportarTabelaAsync(
                request,
                Response.Body,
                (fileName, contentType) =>
                {
                    Response.StatusCode = StatusCodes.Status200OK;
                    Response.ContentType = contentType;
                    Response.Headers.ContentDisposition = $"attachment; filename=\"{fileName}\"";
                },
                ct);
            await Response.Body.FlushAsync(ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Cliente cancelou o download.
        }
        catch (ExportarBancoValidationException ex)
        {
            if (!Response.HasStarted)
            {
                Response.StatusCode = StatusCodes.Status400BadRequest;
                Response.ContentType = "application/json";
                await Response.WriteAsJsonAsync(ApiResponse.Fail("Requisição inválida.", ex.Message), ct);
            }
            else
            {
                logger.LogWarning(ex, "Validação após início do stream de exportação");
            }
        }
        catch (ExportarBancoConnectionException ex)
        {
            logger.LogWarning(ex, "Falha ao exportar tabela");
            if (!Response.HasStarted)
            {
                Response.StatusCode = StatusCodes.Status400BadRequest;
                Response.ContentType = "application/json";
                await Response.WriteAsJsonAsync(ApiResponse.Fail("Falha de conexão.", ex.Message), ct);
            }
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Erro ao exportar tabela");
            if (!Response.HasStarted)
            {
                Response.StatusCode = StatusCodes.Status500InternalServerError;
                Response.ContentType = "application/json";
                var detail = string.IsNullOrWhiteSpace(ex.Message)
                    ? "A exportação não pôde ser concluída."
                    : ex.Message;
                await Response.WriteAsJsonAsync(
                    ApiResponse.Fail("Erro interno do servidor.", detail, 500), ct);
            }
        }
    }

    private async Task<IActionResult> Execute<T>(Func<Task<T>> action, string operation)
    {
        try
        {
            return Ok(ApiResponse.Ok(await action()));
        }
        catch (ExportarBancoValidationException ex)
        {
            return BadRequest(ApiResponse.Fail("Requisição inválida.", ex.Message));
        }
        catch (ExportarBancoConnectionException ex)
        {
            logger.LogWarning(ex, "Falha ao {Operation}", operation);
            return BadRequest(ApiResponse.Fail("Falha de conexão.", ex.Message));
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Erro ao {Operation}", operation);
            var detail = string.IsNullOrWhiteSpace(ex.Message)
                ? "A consulta ao banco não pôde ser concluída."
                : ex.Message;
            return StatusCode(StatusCodes.Status500InternalServerError,
                ApiResponse.Fail("Erro interno do servidor.", detail, 500));
        }
    }
}
