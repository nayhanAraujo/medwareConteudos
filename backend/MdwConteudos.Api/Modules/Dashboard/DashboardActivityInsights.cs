using System.Globalization;
using Dapper;

namespace MdwConteudos.Api.Modules.Dashboard;

public sealed record DashboardResponsible(string Value, string Label);
public sealed record DashboardActivityPoint(string Label, int Scripts, int Paineis);
public sealed record DashboardActivityDistribution(int VersoesScripts, int AlteracoesScripts, int AlteracoesPaineis);
public sealed record DashboardRecentEvent(DateTime At, string User, string Entity, string Action, string Kind);
public sealed record DashboardActivityInsights(
    IReadOnlyList<DashboardResponsible> Responsaveis,
    string? Responsavel,
    IReadOnlyList<DashboardActivityPoint> Series,
    DashboardActivityDistribution Distribution,
    int Total,
    int PreviousTotal,
    IReadOnlyList<DashboardRecentEvent> Recent);

public sealed partial class DashboardService
{
    private sealed record ActivitySource(
        string Kind, string From, string Timestamp, string User, string Entity, string Action, string Fallback);

    private static readonly ActivitySource[] ActivitySources =
    [
        new("alteracoesScripts", """
            SCRIPTVERSAOHISTORICO h
            LEFT JOIN SCRIPTVERSOES sv ON sv.CODVERSAO = h.CODVERSAO_DESTINO
            LEFT JOIN SCRIPTLAUDO s ON s.CODSCRIPTLAUDO = sv.CODSCRIPTLAUDO
            """, "h.DATA_ALTERACAO", "h.USUARIO", "COALESCE(s.NOME, 'Script')", "h.TIPO_ALTERACAO", "atualizou"),
        new("versoesScripts", """
            SCRIPTVERSOES sv LEFT JOIN SCRIPTLAUDO s ON s.CODSCRIPTLAUDO = sv.CODSCRIPTLAUDO
            """, "sv.DATA_CRIACAO", "sv.USUARIO_RESPONSAVEL", "COALESCE(s.NOME, 'Script')", "'criou nova versão'", "criou nova versão"),
        new("alteracoesPaineis", """
            LOGALTERACOES l
            LEFT JOIN VERSOESPAINEL v ON v.CODVERSAOPAINEL = l.CODVERSAOPAINEL
            LEFT JOIN PAINEIS p ON p.CODPAINEL = v.CODPAINEL
            """, "l.DATAALTERACAO", "l.RESPONSAVEL", "COALESCE(p.NOME, 'Painel')", "l.TIPOALTERACAO", "atualizou")
    ];

    private sealed record ActivityCount(DateTime EventDay, int EventHour, string UserKey, string UserLabel, int Total);
    private sealed record ActivityRow(DateTime EventAt, string UserLabel, string Entity, string? EventAction);

    public async Task<DashboardActivityInsights> GetActivityInsightsAsync(string period, string? responsavel, CancellationToken ct)
    {
        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(System.Data.IsolationLevel.Snapshot, ct);
        var now = await conn.ExecuteScalarAsync<DateTime>(new CommandDefinition(
            "SELECT LOCALTIMESTAMP FROM RDB$DATABASE", transaction: tx, cancellationToken: ct));
        var hourly = period is "hoje" or "ontem";
        var days = period switch { "7d" => 7, "30d" => 30, _ => 1 };
        var day = period == "ontem" ? now.Date.AddDays(-1) : now.Date;
        var start = day.AddDays(1 - days);
        var end = period == "ontem" ? now.Date : now;
        var previousStart = start.AddDays(-days);
        var previousEnd = end.AddDays(-days);
        var counts = new List<(string Kind, ActivityCount Count)>();

        // Only identifiers and expressions declared in ActivitySources are interpolated into SQL.
        foreach (var source in ActivitySources)
        {
            var user = $"COALESCE(NULLIF(TRIM({source.User}), ''), 'Sistema')";
            var hour = hourly ? $"CAST(EXTRACT(HOUR FROM {source.Timestamp}) AS INTEGER)" : "CAST(0 AS INTEGER)";
            var rows = await conn.QueryAsync<ActivityCount>(new CommandDefinition($"""
                SELECT CAST({source.Timestamp} AS DATE) AS EventDay, {hour} AS EventHour,
                    UPPER({user}) AS UserKey, MIN({user}) AS UserLabel, CAST(COUNT(*) AS INTEGER) AS Total
                FROM {source.From}
                WHERE ({source.Timestamp} >= @Start AND {source.Timestamp} < @End)
                   OR ({source.Timestamp} >= @PreviousStart AND {source.Timestamp} < @PreviousEnd)
                GROUP BY 1, 2, 3
                """, new { Start = start, End = end, PreviousStart = previousStart, PreviousEnd = previousEnd }, tx, cancellationToken: ct));
            counts.AddRange(rows.Select(row => (source.Kind, row)));
        }

        var current = counts.Where(row => row.Count.EventDay >= start).ToArray();
        var responsaveis = current.GroupBy(row => row.Count.UserKey, StringComparer.Ordinal)
            .Select(group => new DashboardResponsible(group.Key, group.Select(row => row.Count.UserLabel).Min(StringComparer.Ordinal)!))
            .OrderBy(user => user.Label, StringComparer.Create(CultureInfo.GetCultureInfo("pt-BR"), true))
            .ToArray();
        var selected = responsaveis.FirstOrDefault(user =>
            string.Equals(user.Value, responsavel?.Trim(), StringComparison.OrdinalIgnoreCase))?.Value;
        var filtered = current.Where(row => selected is null || row.Count.UserKey == selected).ToArray();
        var previousTotal = counts.Where(row => row.Count.EventDay < start && (selected is null || row.Count.UserKey == selected))
            .Sum(row => row.Count.Total);
        var distribution = filtered.ToLookup(row => row.Kind, row => row.Count.Total);
        var byBucket = filtered.ToLookup(row => row.Count.EventDay.AddHours(row.Count.EventHour));
        var series = new List<DashboardActivityPoint>();
        for (var bucket = start; bucket <= end && bucket < day.AddDays(1); bucket = hourly ? bucket.AddHours(1) : bucket.AddDays(1))
        {
            var rows = byBucket[bucket];
            series.Add(new DashboardActivityPoint(
                bucket.ToString(hourly ? "HH':00'" : "dd/MM", CultureInfo.InvariantCulture),
                rows.Where(row => row.Kind != "alteracoesPaineis").Sum(row => row.Count.Total),
                rows.Where(row => row.Kind == "alteracoesPaineis").Sum(row => row.Count.Total)));
        }

        var recent = new List<DashboardRecentEvent>();
        foreach (var source in ActivitySources)
        {
            var user = $"COALESCE(NULLIF(TRIM({source.User}), ''), 'Sistema')";
            var responsibleFilter = selected is null ? "" : $"AND UPPER({user}) = @Selected";
            var rows = await conn.QueryAsync<ActivityRow>(new CommandDefinition($"""
                SELECT FIRST 12 {source.Timestamp} AS EventAt, {user} AS UserLabel,
                    {source.Entity} AS Entity, {source.Action} AS EventAction
                FROM {source.From}
                WHERE {source.Timestamp} >= @Start AND {source.Timestamp} < @End {responsibleFilter}
                ORDER BY 1 DESC, 2, 3, 4
                """, new { Start = start, End = end, Selected = selected }, tx, cancellationToken: ct));
            recent.AddRange(rows.Select(row => new DashboardRecentEvent(
                DateTime.SpecifyKind(row.EventAt, DateTimeKind.Unspecified), row.UserLabel, row.Entity.Trim(),
                HumanizeAction(row.EventAction, source.Fallback), source.Kind)));
        }

        await tx.CommitAsync(ct);
        return new DashboardActivityInsights(responsaveis, selected, series,
            new DashboardActivityDistribution(distribution["versoesScripts"].Sum(), distribution["alteracoesScripts"].Sum(),
                distribution["alteracoesPaineis"].Sum()), filtered.Sum(row => row.Count.Total), previousTotal,
            recent.OrderByDescending(row => row.At).Take(12).ToArray());
    }
}
