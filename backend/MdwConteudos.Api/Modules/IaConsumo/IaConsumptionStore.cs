using System.Security.Cryptography;
using System.Text.Json;
using System.Globalization;
using ConversorHtml.Application.Interfaces;
using Dapper;
using MdwConteudos.Api.Infrastructure;

namespace MdwConteudos.Api.Modules.IaConsumo;

public interface IIaConsumptionStore
{
    // False means a conflicting event already owns this attempt identifier.
    Task<bool> SaveAsync(AiUsageEvent usage, CancellationToken ct);
}
public sealed class IaConsumptionStore(IFirebirdConnectionFactory db) : IIaConsumptionStore
{
    internal static string Hash(AiUsageEvent e)
    {
        // Decimal scale is representation, not event identity: 0.10 and 0.1 are the same value.
        var normalized = e with { ActualCost = e.ActualCost is null ? null : decimal.Parse(
            e.ActualCost.Value.ToString("G29", CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture) };
        return Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(normalized)));
    }
    public async Task<bool> SaveAsync(AiUsageEvent e, CancellationToken ct)
    {
        if (!IaConsumptionValidation.Valid(e)) return false;
        await using var c = await db.OpenConnectionAsync(ct);
        var key = e.AttemptId.ToString("D"); var hash = Hash(e);
        async Task<string?> Existing() => await c.QuerySingleOrDefaultAsync<string>(new CommandDefinition(
            "SELECT RESUMOEVENTO FROM IACONSUMO WHERE CODTENTATIVA=@key", new { key }, cancellationToken: ct));
        var existing = await Existing(); if (existing is not null) return existing == hash;
        try
        {
            await c.ExecuteAsync(new CommandDefinition("""
                INSERT INTO IACONSUMO(CODTENTATIVA,MODULO,PROVEDOR,MODELO,OPERACAO,TESTE,
                DTHRINICIO,DTHRFIM,RESULTADO,TOKENSENTRADA,TOKENSSAIDA,TOKENSTOTAL,CUSTOREAL,MOEDA,
                MODELOSOLICITADO,CODRESPOSTAPROVEDOR,TOKENSCACHE,TOKENSRACIOCINIO,TOKENSAUDIOENTRADA,
                TOKENSAUDIOSAIDA,VERSAOADAPTADOR,RESUMOEVENTO,DTHRCRIACAO,CARACTERESENTRADA)
                VALUES(@key,@Module,@Provider,@Model,@Operation,@test,@start,@end,@outcome,
                @InputTokens,@OutputTokens,@TotalTokens,@ActualCost,@Currency,@RequestedModel,
                @ProviderResponseId,@CachedInputTokens,@ReasoningTokens,@AudioInputTokens,
                @AudioOutputTokens,@AdapterVersion,@hash,@created,@InputCharacters)
                """, new { key, e.Module, e.Provider, e.Model, e.Operation, test = e.IsTest ? 1 : 0,
                start = e.StartedAtUtc.UtcDateTime, end = e.FinishedAtUtc.UtcDateTime, outcome = (int)e.Outcome,
                e.InputTokens, e.OutputTokens, e.TotalTokens, e.ActualCost, e.Currency, e.RequestedModel,
                e.ProviderResponseId, e.CachedInputTokens, e.ReasoningTokens, e.AudioInputTokens,
                e.AudioOutputTokens, e.AdapterVersion, hash, created = DateTime.UtcNow, e.InputCharacters }, cancellationToken: ct));
            return true;
        }
        catch (FirebirdSql.Data.FirebirdClient.FbException ex) when (ex.SQLSTATE == "23000")
        { return await Existing() == hash; }
    }
}
