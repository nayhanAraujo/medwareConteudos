using System.Text.Json.Serialization;

namespace MdwConteudos.Api.Modules.IaConsumo;

public sealed class IaConsumptionQuery
{
    public DateOnly? From { get; set; }
    public DateOnly? To { get; set; }
    public string? Module { get; set; }
    public string? Provider { get; set; }
    public string? Model { get; set; }
    public string? Operation { get; set; }
    public string Tests { get; set; } = "exclude";
}
public sealed record IaConsumptionMetric(decimal? Total, long Samples);
public sealed record IaConsumptionCurrency(string Currency, [property: JsonNumberHandling(JsonNumberHandling.WriteAsString)] decimal Total, long Samples);
public sealed record IaVoiceConsumption(long Sessions, decimal SessionSeconds, long Responses, long TtsAttempts,
    long TtsSamples, decimal TtsCharacters, IaConsumptionCurrency? SessionEstimate, IaConsumptionCurrency? TtsEstimate);
public sealed record IaConsumptionTotals(long Attempts, long Succeeded, long Failed, long Cancelled,
    IaConsumptionMetric InputTokens, IaConsumptionMetric OutputTokens, IaConsumptionMetric TotalTokens,
    IaConsumptionMetric CachedInputTokens, IaConsumptionMetric ReasoningTokens,
    IaConsumptionMetric AudioInputTokens, IaConsumptionMetric AudioOutputTokens,
    double? AverageDurationSeconds, long DurationSamples, IaConsumptionCurrency[] Costs);
public sealed record IaConsumptionGroup(string Module, string Provider, string? Model, string? RequestedModel, string Operation,
    bool IsTest, DateOnly Day, IaConsumptionTotals Totals);
public sealed record IaConsumptionHealth(string Status, long Pending, long Quarantined,
    long DetectedGaps, bool GapCountComplete);
public sealed record IaConsumptionReport(string SourceStatus, string? Message, IaPeriod Period,
    string TimeZone, string Tests, IaConsumptionTotals? Summary, IaConsumptionGroup[] Groups,
    IaConsumptionHealth Recording, DateTimeOffset QueriedAtUtc, IaVoiceConsumption? Voice = null);
