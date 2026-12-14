namespace MdwConteudos.Api.Modules.IaConsumo;

public sealed record IaIntegration(string Id, string Module, string Purpose, string Provider, string? Model,
    string Status, string History, string Note, string Tokens = "nao_registrados", string Costs = "nao_registrados",
    bool CanTest = false, string? TestNote = null, string? UsageHistory = null);
public sealed class IaUsageQuery
{
    public DateOnly? From { get; set; }
    public DateOnly? To { get; set; }
    public string? Module { get; set; }
    public string? Provider { get; set; }
    public string? Model { get; set; }
}
public sealed record IaPeriod(DateOnly From, DateOnly To, DateTime StartUtc, DateTime EndUtc);
public sealed record IaTotals(long Total, IReadOnlyDictionary<string, long> Statuses,
    double? AverageProcessingSeconds, long TimedAnalyses, DateTime? LastCreatedAtUtc);
public sealed record IaGroup(string Model, string Phase, IaTotals Totals);
public sealed record IaDay(DateOnly Day, long Total);
public sealed record IaUsage(string SourceStatus, string? Message, IaPeriod Period, string TimeZone,
    string[] CoveredModules, string[] UnavailableModules, string[] Models,
    IaTotals? Summary, IaGroup[] Groups, IaDay[] Days, DateTimeOffset QueriedAtUtc);

public static class IaDates
{
    public static readonly TimeZoneInfo Brasilia = TimeZoneInfo.FindSystemTimeZoneById("America/Sao_Paulo");
    public static IaPeriod Resolve(IaUsageQuery query, DateTimeOffset now)
    {
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now, Brasilia).DateTime);
        var to = query.To ?? today;
        var from = query.From ?? to.AddDays(-29);
        if (to < from || to.DayNumber - from.DayNumber >= 366 || to == DateOnly.MaxValue)
            throw new ArgumentException("Informe um período entre 1 e 366 dias, com início anterior ou igual ao fim.");
        return new(from, to, Midnight(from), Midnight(to.AddDays(1)));
    }
    private static DateTime Midnight(DateOnly day)
    {
        var local = day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        // Historical Brazilian DST can skip midnight; the date begins at the first valid local time.
        while (Brasilia.IsInvalidTime(local)) local = local.AddMinutes(1);
        if (Brasilia.IsAmbiguousTime(local))
            return new DateTimeOffset(local, Brasilia.GetAmbiguousTimeOffsets(local).Max()).UtcDateTime;
        return TimeZoneInfo.ConvertTimeToUtc(local, Brasilia);
    }
}
