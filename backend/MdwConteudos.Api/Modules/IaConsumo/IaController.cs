using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MdwConteudos.Api.Modules.Auditoria;

namespace MdwConteudos.Api.Modules.IaConsumo;

[ApiController, Authorize, Route("api/web/ia"), ServiceFilter(typeof(ActiveAuditAdminFilter))]
public sealed class IaController(IaInventory inventory, IaUsageReader usage, TimeProvider clock) : ControllerBase
{
    [HttpGet("integracoes")]
    public IActionResult Integrations()
    {
        Response.Headers.CacheControl = "no-store";
        return Ok(new { success = true, data = inventory.Read(), queriedAtUtc = clock.GetUtcNow() });
    }
    [HttpGet("consumo")]
    public async Task<IActionResult> Usage([FromQuery] IaUsageQuery query, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        try { return Ok(new { success = true, data = await usage.Read(query, ct) }); }
        catch (ArgumentException ex) { return BadRequest(new { success = false, message = ex.Message }); }
    }

    [HttpGet("chamadas")]
    public async Task<IActionResult> Calls([FromServices] IaConsumptionReader reader, [FromQuery] IaConsumptionQuery query, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        try { return Ok(new { success = true, data = await reader.ReadAsync(query, ct) }); }
        catch (ArgumentException ex) { return BadRequest(new { success = false, message = ex.Message }); }
    }

    [HttpPost("integracoes/{id}/teste")]
    public async Task<IActionResult> Test([FromServices] IaCredentialTests tests, string id, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        var result = await tests.Run(id, ct);
        return result is null ? NotFound(new { success = false, message = "Integração não encontrada." }) : Ok(new { success = true, data = result });
    }
}
