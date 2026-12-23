using System.Text.Json.Serialization;

namespace ConversorHtml.Application.Interfaces;

public enum AiUsageOutcome { Succeeded, Failed, Cancelled }
// Spooled confirms durable local acceptance, not a committed database row.
// Replay detects conflicts with already committed attempts and quarantines them.
public enum AiUsageRecordStatus { Persisted, Spooled, Rejected, Unavailable }
public sealed record AiUsageEvent(
    Guid AttemptId, string Module, string Provider, string? Model, string Operation, bool IsTest,
    DateTimeOffset StartedAtUtc, DateTimeOffset FinishedAtUtc, AiUsageOutcome Outcome,
    long? InputTokens = null, long? OutputTokens = null, long? TotalTokens = null,
    decimal? ActualCost = null, string? Currency = null,
    string? RequestedModel = null, string? ProviderResponseId = null,
    long? CachedInputTokens = null, long? ReasoningTokens = null,
    long? AudioInputTokens = null, long? AudioOutputTokens = null, string AdapterVersion = "1",
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? InputCharacters = null);
public sealed record AiUsageRecordResult(AiUsageRecordStatus Status);
public interface IAiUsageRecorder
{
    // One final event per external attempt. Persistence retries reuse AttemptId.
    // Provider metrics and measured request metadata. Unknown values stay null.
    // Cancellation of the originating request does not discard an already completed attempt.
    Task<AiUsageRecordResult> RecordAsync(AiUsageEvent usage, CancellationToken cancellationToken = default);
}
