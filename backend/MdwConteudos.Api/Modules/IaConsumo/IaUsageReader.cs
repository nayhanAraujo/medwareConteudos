using System.Data;
using Dapper;
using MdwConteudos.Api.Infrastructure;

namespace MdwConteudos.Api.Modules.IaConsumo;

public sealed class IaUsageReader(IFirebirdConnectionFactory db, TimeProvider clock, ILogger<IaUsageReader> logger)
{
    private static readonly string[] States = ["pendente", "executando", "concluida", "erro", "cancelada", "aplicada"];
    public async Task<IaUsage> Read(IaUsageQuery query, CancellationToken ct)
    {
        var now = clock.GetUtcNow(); var period = IaDates.Resolve(query, now);
        if (query.Module is not (null or "" or "orcamentos" or "studio" or "pesquisas") ||
            query.Provider is not (null or "" or "cursor" or "xai" or "openai" or "navegador" or "mock" or "azure_openai") ||
            query.Model is { Length: > 80 } || query.Model?.Any(char.IsControl) == true)
            throw new ArgumentException("Filtros de módulo, provedor ou modelo inválidos.");
        IaUsage Unavailable(string status, string message) => new(status, message, period, "America/Sao_Paulo", [], ["studio", "pesquisas"], [], null, [], [], now);
        if (!string.IsNullOrEmpty(query.Module) && query.Module != "orcamentos" || !string.IsNullOrEmpty(query.Provider) && query.Provider != "cursor")
            return Unavailable("indisponivel", "Histórico não disponível para o módulo ou provedor selecionado.");
        try
        {
            await using var connection = await db.OpenConnectionAsync(ct);
            var exists = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
                "SELECT COUNT(*) FROM RDB$RELATIONS WHERE RDB$RELATION_NAME='ORCAMENTOANALISE'", cancellationToken: ct));
            if (exists == 0) return Unavailable("ausente", "O histórico de análises de Orçamentos não está instalado neste banco.");
            // Snapshot keeps models, totals and daily counts consistent while a worker updates statuses.
            await using var tx = await connection.BeginTransactionAsync(IsolationLevel.Snapshot, ct);
            var models = (await connection.QueryAsync<string>(new CommandDefinition(
                "SELECT DISTINCT MODELO FROM ORCAMENTOANALISE WHERE DTHRCRIACAO>=@start AND DTHRCRIACAO<@end ORDER BY MODELO",
                new { start = period.StartUtc, end = period.EndUtc }, tx, cancellationToken: ct))).ToArray();
            var summary = new Accumulator();
            var groups = new Dictionary<(string Model, string Phase), Accumulator>();
            var days = new SortedDictionary<DateOnly, long>();
            for (var day = period.From; day <= period.To; day = day.AddDays(1)) days[day] = 0;
            // Stream only operational metadata, never IDs, prompts, documents, results or user data.
            await using var command = connection.CreateCommand(); command.Transaction = (FirebirdSql.Data.FirebirdClient.FbTransaction)tx;
            command.CommandText = "SELECT MODELO,ETAPA,STATUS,DTHRCRIACAO,DTHRINICIO,DTHRFIM FROM ORCAMENTOANALISE WHERE DTHRCRIACAO>=@start AND DTHRCRIACAO<@end";
            command.Parameters.AddWithValue("start", period.StartUtc); command.Parameters.AddWithValue("end", period.EndUtc);
            if (!string.IsNullOrEmpty(query.Model)) { command.CommandText += " AND MODELO=@model"; command.Parameters.AddWithValue("model", query.Model); }
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                var model = reader.GetString(0); var phase = reader.GetString(1); var status = reader.GetString(2);
                var created = DateTime.SpecifyKind(reader.GetDateTime(3), DateTimeKind.Utc);
                var start = reader.IsDBNull(4) ? (DateTime?)null : reader.GetDateTime(4);
                var end = reader.IsDBNull(5) ? (DateTime?)null : reader.GetDateTime(5);
                var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(created, IaDates.Brasilia));
                days[day]++;
                summary.Add(status, created, start, end);
                if (!groups.TryGetValue((model, phase), out var group)) groups[(model, phase)] = group = new();
                group.Add(status, created, start, end);
            }
            return new("disponivel", null, period, "America/Sao_Paulo", ["orcamentos"], ["studio", "pesquisas"], models,
                summary.View(), groups.OrderBy(g => g.Key.Model).ThenBy(g => g.Key.Phase).Select(g => new IaGroup(g.Key.Model, g.Key.Phase, g.Value.View())).ToArray(),
                days.Select(day => new IaDay(day.Key, day.Value)).ToArray(), now);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex)
        {
            logger.LogWarning("Falha ao consultar metadados de consumo de IA. Tipo={ErrorType}", ex.GetType().Name);
            return Unavailable("erro", "Não foi possível consultar o histórico de Orçamentos. Confira a conexão e a compatibilidade do esquema.");
        }
    }
    private sealed class Accumulator
    {
        private readonly Dictionary<string, long> statuses = States.ToDictionary(state => state, _ => 0L);
        private long total, timed; private double duration; private DateTime? last;
        public void Add(string state, DateTime created, DateTime? start, DateTime? end)
        {
            total++; statuses[state] = statuses.GetValueOrDefault(state) + 1;
            if (last is null || created > last) last = created;
            if (state is "concluida" or "aplicada" && start.HasValue && end.HasValue && end >= start)
            { timed++; duration += (end.Value - start.Value).TotalSeconds; }
        }
        public IaTotals View() => new(total, statuses, timed == 0 ? null : duration / timed, timed, last);
    }
}
