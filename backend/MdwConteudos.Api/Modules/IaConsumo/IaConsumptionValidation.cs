using System.Text.RegularExpressions;
using ConversorHtml.Application.Interfaces;

namespace MdwConteudos.Api.Modules.IaConsumo;

public static partial class IaConsumptionValidation
{
    [GeneratedRegex("^[A-Za-z0-9][A-Za-z0-9._:/+@-]*$", RegexOptions.CultureInvariant)]
    private static partial Regex SafeCode();
    public static bool Code(string? value, int limit, bool optional = false) =>
        value is null ? optional : value.Length <= limit && !value.Any(char.IsControl) && SafeCode().IsMatch(value)
        && !value.Contains("://", StringComparison.Ordinal) && !value.Contains('@');
    public static bool Valid(AiUsageEvent e) => e.AttemptId != Guid.Empty
        && Code(e.Module, 40) && Code(e.Provider, 40) && Code(e.Model, 120, true)
        && Code(e.Operation, 60) && Code(e.RequestedModel, 120, true)
        && Code(e.ProviderResponseId, 160, true) && Code(e.AdapterVersion, 20)
        && Enum.IsDefined(e.Outcome) && e.StartedAtUtc.Offset == TimeSpan.Zero
        && e.FinishedAtUtc.Offset == TimeSpan.Zero && e.FinishedAtUtc >= e.StartedAtUtc
        && e.StartedAtUtc.Year >= 1900 && e.FinishedAtUtc.Year <= 9998
        && new[] { e.InputTokens, e.OutputTokens, e.TotalTokens, e.CachedInputTokens,
            e.ReasoningTokens, e.AudioInputTokens, e.AudioOutputTokens }.All(x => x is null or >= 0)
        && (e.InputCharacters is null || (e.InputCharacters > 0 && e is { Module: "studio", Provider: "xai", Operation: "realtime-tts" }))
        && (e.ActualCost is null ? e.Currency is null : e.ActualCost >= 0
            && e.ActualCost <= 9999999999999999.999999999999m && decimal.Round(e.ActualCost.Value, 12) == e.ActualCost
            && e.Currency is { Length: 3 } && e.Currency.All(c => c is >= 'A' and <= 'Z'));
}
