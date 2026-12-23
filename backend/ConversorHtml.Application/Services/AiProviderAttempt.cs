using System.Text.Json;
using System.Text.RegularExpressions;
using ConversorHtml.Application.Interfaces;

namespace ConversorHtml.Application.Services;

/// <summary>Allowlisted provider metadata only. No prompts, payloads, errors or transcripts.</summary>
public sealed class AiProviderAttempt(IAiUsageRecorder? recorder, string module, string provider, string operation, string? requestedModel)
{
    private readonly Guid _id = Guid.NewGuid();
    private readonly DateTimeOffset _started = DateTimeOffset.UtcNow;
    private int _recorded;
    public static string? Safe(string? value, int limit = 160) => value is not null && value.Length <= limit && !value.Contains("://", StringComparison.Ordinal) && Regex.IsMatch(value, @"\A[A-Za-z0-9][A-Za-z0-9._:/+-]*\z") ? value : null;
    public static string? Text(JsonElement element, string name) => element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? Safe(v.GetString(), name == "model" ? 120 : 160) : null;
    public static long? Count(JsonElement element, string name) => element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var n) && n >= 0 ? n : null;
    // Read only explicit amounts with an explicit denomination. No prices, rates, inferred totals or rounding.
    public static (decimal? Amount, string? Currency) Cost(JsonElement metadata, bool cursorBilledCents = false)
    {
        if (metadata.ValueKind != JsonValueKind.Object) return (null, null);
        JsonElement amount = default;
        string? currency = null;
        var cents = cursorBilledCents && metadata.TryGetProperty("chargedCents", out amount) && amount.ValueKind == JsonValueKind.Number;
        if (cents) currency = "USD";
        else if (metadata.TryGetProperty("actualCost", out amount) || metadata.TryGetProperty("actual_cost", out amount))
            currency = Text(metadata, "currency");
        else if (metadata.TryGetProperty("cost_usd", out amount) || metadata.TryGetProperty("actualCostUsd", out amount))
            currency = "USD"; // The returned field itself explicitly denominates USD.
        else if (metadata.TryGetProperty("cost", out var cost) && cost.ValueKind == JsonValueKind.Object)
        {
            cost.TryGetProperty("amount", out amount);
            currency = Text(cost, "currency");
        }
        if (amount.ValueKind != JsonValueKind.Number || !amount.TryGetDecimal(out var n)) return (null, null);
        if (cents) n /= 100m;
        if (n < 0
            || n > 9999999999999999.999999999999m || decimal.Round(n, 12) != n
            || currency is not {Length:3} || !currency.All(c => c is >= 'A' and <= 'Z')) return (null, null);
        return (n, currency);
    }
    public async Task CompleteAsync(AiUsageOutcome outcome, JsonElement metadata = default, string? responseId = null,
        bool snakeCase = false, string? reportedModel = null, long? inputCharacters = null, DateTimeOffset? finishedAtUtc = null)
    {
        if (Interlocked.Exchange(ref _recorded, 1) != 0 || recorder is null) return;
        var usage = snakeCase && metadata.ValueKind == JsonValueKind.Object && metadata.TryGetProperty("usage", out var u) ? u : metadata;
        var details = usage.ValueKind == JsonValueKind.Object && usage.TryGetProperty("input_token_details", out var d) ? d : default;
        var outputDetails = usage.ValueKind == JsonValueKind.Object && usage.TryGetProperty("output_token_details", out var o) ? o : default;
        if (outputDetails.ValueKind != JsonValueKind.Object && usage.ValueKind == JsonValueKind.Object && usage.TryGetProperty("output_tokens_details", out var od)) outputDetails = od;
        var inputDetails = usage.ValueKind == JsonValueKind.Object && usage.TryGetProperty("input_tokens_details", out var i) ? i : details;
        var cost = Cost(metadata, provider == "cursor");
        if (cost.Amount is null && snakeCase) cost = Cost(usage, provider == "cursor");
        try
        {
            await recorder.RecordAsync(new AiUsageEvent(_id, module, provider, Safe(reportedModel, 120) ?? Text(metadata, "model"), operation, false,
                _started, finishedAtUtc ?? DateTimeOffset.UtcNow, outcome,
                InputTokens: Count(usage, snakeCase ? "input_tokens" : "inputTokens"),
                OutputTokens: Count(usage, snakeCase ? "output_tokens" : "outputTokens"),
                TotalTokens: Count(usage, snakeCase ? "total_tokens" : "totalTokens"),
                ActualCost: cost.Amount, Currency: cost.Currency,
                RequestedModel: Safe(requestedModel, 120), ProviderResponseId: Safe(responseId) ?? Text(metadata, "providerResponseId"),
                CachedInputTokens: snakeCase ? Count(inputDetails, "cached_tokens") : Count(usage, "cachedInputTokens"),
                ReasoningTokens: snakeCase ? Count(outputDetails, "reasoning_tokens") : Count(usage, "reasoningTokens"),
                AudioInputTokens: snakeCase ? Count(inputDetails, "audio_tokens") : null,
                AudioOutputTokens: snakeCase ? Count(outputDetails, "audio_tokens") : null,
                InputCharacters: inputCharacters), CancellationToken.None);
        }
        catch { /* Metering must not replace the provider result or leak provider payloads. */ }
    }
    public async Task CompleteBridgeAsync(string stderr, AiUsageOutcome fallback)
    {
        if (!stderr.Split('\n').Any(line => line.Trim() == "AI_USAGE_STARTED")) return;
        // Prefer final billing metadata; the snapshot is only a fallback if Node was interrupted during billing.
        var lines = stderr.Split('\n');
        foreach (var line in lines.Where(l => l.StartsWith("AI_USAGE:", StringComparison.Ordinal))
                     .Concat(lines.Where(l => l.StartsWith("AI_USAGE_RESULT:", StringComparison.Ordinal))))
        {
            try
            {
                using var doc = JsonDocument.Parse(line[(line.IndexOf(':') + 1)..]);
                var outcome = Text(doc.RootElement, "outcome") switch { "Succeeded" => AiUsageOutcome.Succeeded, "Cancelled" => AiUsageOutcome.Cancelled, _ => AiUsageOutcome.Failed };
                await CompleteAsync(outcome, doc.RootElement);
                return;
            }
            catch (JsonException) { }
        }
        await CompleteAsync(fallback);
    }
}
