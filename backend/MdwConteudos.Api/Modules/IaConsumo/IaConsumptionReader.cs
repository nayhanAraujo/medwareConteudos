using System.Data;
using Dapper;
using MdwConteudos.Api.Infrastructure;

namespace MdwConteudos.Api.Modules.IaConsumo;

public sealed class IaConsumptionReader(IFirebirdConnectionFactory db, IaConsumptionRecorder recorder, TimeProvider clock)
{
    public async Task<IaConsumptionReport> ReadAsync(IaConsumptionQuery query, CancellationToken ct = default)
    {
        var now = clock.GetUtcNow();
        var period = IaDates.Resolve(new() { From = query.From, To = query.To }, now);
        if (query.Tests is not ("exclude" or "include" or "only")
            || !IaConsumptionValidation.Code(query.Module, 40, true)
            || !IaConsumptionValidation.Code(query.Provider, 40, true)
            || !IaConsumptionValidation.Code(query.Model, 120, true)
            || !IaConsumptionValidation.Code(query.Operation, 60, true))
            throw new ArgumentException("Filtros de consumo inválidos.");
        IaConsumptionReport View(string status, string? message, IaConsumptionTotals? totals, IaConsumptionGroup[] groups) =>
            new(status, message, period, "America/Sao_Paulo", query.Tests, totals, groups, recorder.Health(), now);
        try
        {
            await using var c = await db.OpenConnectionAsync(ct);
            if (await c.ExecuteScalarAsync<int>(new CommandDefinition("SELECT COUNT(*) FROM RDB$RELATIONS WHERE RDB$RELATION_NAME='IACONSUMO'", cancellationToken: ct)) == 0)
                return View("ausente", "Histórico central de chamadas não instalado.", null, []);
            await using var tx = await c.BeginTransactionAsync(IsolationLevel.Snapshot, ct);
            await using var cmd = c.CreateCommand(); cmd.Transaction = (FirebirdSql.Data.FirebirdClient.FbTransaction)tx;
            cmd.CommandText = """
                SELECT MODULO,PROVEDOR,MODELO,OPERACAO,TESTE,DTHRINICIO,DTHRFIM,RESULTADO,
                TOKENSENTRADA,TOKENSSAIDA,TOKENSTOTAL,TOKENSCACHE,TOKENSRACIOCINIO,
                TOKENSAUDIOENTRADA,TOKENSAUDIOSAIDA,CUSTOREAL,MOEDA,MODELOSOLICITADO FROM IACONSUMO
                WHERE DTHRINICIO>=@start AND DTHRINICIO<@end
                """;
            cmd.Parameters.AddWithValue("start", period.StartUtc); cmd.Parameters.AddWithValue("end", period.EndUtc);
            foreach (var (column, value) in new[] { ("MODULO", query.Module), ("PROVEDOR", query.Provider), ("OPERACAO", query.Operation) })
                if (value is not null) { cmd.CommandText += $" AND {column}=@{column}"; cmd.Parameters.AddWithValue(column, value); }
            if (query.Model is not null)
            {
                cmd.CommandText += " AND (MODELO=@model OR MODELOSOLICITADO=@model)";
                cmd.Parameters.AddWithValue("model", query.Model);
            }
            if (query.Tests != "include") cmd.CommandText += query.Tests == "only" ? " AND TESTE=1" : " AND TESTE=0";
            var all = new Accumulator();
            var groups = new Dictionary<(string Module, string Provider, string? Model, string? RequestedModel, string Operation, bool Test, DateOnly Day), Accumulator>();
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                var start = DateTime.SpecifyKind(reader.GetDateTime(5), DateTimeKind.Utc);
                var end = DateTime.SpecifyKind(reader.GetDateTime(6), DateTimeKind.Utc);
                var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(start, IaDates.Brasilia));
                var key = (reader.GetString(0), reader.GetString(1), reader.IsDBNull(2) ? null : reader.GetString(2), reader.IsDBNull(17) ? null : reader.GetString(17),
                    reader.GetString(3), reader.GetInt16(4) == 1, day);
                if (!groups.TryGetValue(key, out var acc)) groups[key] = acc = new();
                var tokens = Enumerable.Range(8, 7).Select(i => reader.IsDBNull(i) ? (long?)null : reader.GetInt64(i)).ToArray();
                var cost = reader.IsDBNull(15) ? (decimal?)null : reader.GetDecimal(15);
                var currency = reader.IsDBNull(16) ? null : reader.GetString(16).Trim();
                all.Add(reader.GetInt16(7), start, end, tokens, cost, currency);
                acc.Add(reader.GetInt16(7), start, end, tokens, cost, currency);
            }
            return View("disponivel", null, all.View(), groups.OrderBy(g => g.Key.Day).ThenBy(g => g.Key.Module)
                .ThenBy(g => g.Key.Provider).ThenBy(g => g.Key.Model).ThenBy(g => g.Key.RequestedModel).ThenBy(g => g.Key.Operation).ThenBy(g => g.Key.Test)
                .Select(g => new IaConsumptionGroup(g.Key.Module, g.Key.Provider, g.Key.Model, g.Key.RequestedModel, g.Key.Operation, g.Key.Test, g.Key.Day, g.Value.View())).ToArray());
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception) { return View("erro", "Não foi possível consultar o histórico central de chamadas.", null, []); }
    }
    private sealed class Accumulator
    {
        private long attempts, succeeded, failed, cancelled, timed;
        private double seconds;
        private readonly decimal[] sums = new decimal[7];
        private readonly long[] samples = new long[7];
        private readonly Dictionary<string, (decimal Total, long Samples)> costs = new(StringComparer.Ordinal);
        public void Add(int outcome, DateTime start, DateTime end, long?[] tokens, decimal? cost, string? currency)
        {
            attempts++;
            if (outcome == 0) succeeded++; else if (outcome == 1) failed++; else if (outcome == 2) cancelled++;
            if (end >= start) { timed++; seconds += (end - start).TotalSeconds; }
            for (var i = 0; i < tokens.Length; i++) if (tokens[i].HasValue) { sums[i] += tokens[i]!.Value; samples[i]++; }
            if (cost.HasValue && currency is not null)
            { var prior = costs.GetValueOrDefault(currency); costs[currency] = (prior.Total + cost.Value, prior.Samples + 1); }
        }
        public IaConsumptionTotals View()
        {
            IaConsumptionMetric Metric(int i) => new(samples[i] == 0 ? null : sums[i], samples[i]);
            return new(attempts, succeeded, failed, cancelled, Metric(0), Metric(1), Metric(2), Metric(3), Metric(4), Metric(5), Metric(6),
                timed == 0 ? null : seconds / timed, timed,
                costs.OrderBy(x => x.Key).Select(x => new IaConsumptionCurrency(x.Key, x.Value.Total, x.Value.Samples)).ToArray());
        }
    }
}
