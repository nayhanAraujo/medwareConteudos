using System.Diagnostics;
using System.Text.Json;
using ConversorHtml.Application.Interfaces;
using MdwConteudos.Api.Modules.IaConsumo;

namespace ConversorHtml.Tests;

public sealed class IaConsumptionTests
{
    internal static AiUsageEvent Event() => new(Guid.NewGuid(), "studio", "openai", "actual-model", "transcricao", false,
        new DateTimeOffset(2026, 12, 1, 3, 0, 0, TimeSpan.Zero), new DateTimeOffset(2026, 12, 1, 3, 0, 2, TimeSpan.Zero),
        AiUsageOutcome.Succeeded, InputTokens: 10, ActualCost: 0.000000001m, Currency: "USD", RequestedModel: "requested-model",
        ProviderResponseId: "resp_opaque-123", CachedInputTokens: 0, AudioInputTokens: 5);

    [Fact]
    public async Task CapacityNeverOverwritesPendingEventsAndGapMarkersAreBounded()
    {
        var root = Path.Combine(Path.GetTempPath(), "ia-consumption-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            var recorder = new IaConsumptionRecorder(new Store(), new(root, 1)); var e = Event();
            Assert.Equal(AiUsageRecordStatus.Spooled, (await recorder.RecordAsync(e)).Status);
            for (var i = 0; i < 110; i++)
                Assert.Equal(AiUsageRecordStatus.Unavailable, (await recorder.RecordAsync(Event())).Status);
            Assert.Equal(AiUsageRecordStatus.Spooled, (await recorder.RecordAsync(e)).Status);
            Assert.Single(Directory.GetFiles(root, "*.json")); Assert.Equal(100, Directory.GetFiles(root, "*.gap").Length);
            Assert.Equal(110, recorder.Health().DetectedGaps);
            await recorder.ReplayAsync(); Assert.Equal(0, recorder.Health().Pending);
            Assert.Equal(AiUsageRecordStatus.Spooled, (await recorder.RecordAsync(Event())).Status);
            Assert.Equal(AiUsageRecordStatus.Rejected, (await recorder.RecordAsync(Event() with { Model = "unsafe value" })).Status);
            Assert.Equal("lacunas", recorder.Health().Status);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, true); }
    }

    [Fact]
    public void CurrencyJsonPreservesAllDecimalDigitsAsAString()
    {
        foreach (var amount in new[] { 0.000000000001m, 0.000000001m, 9999999999999999.999999999999m })
        {
            using var json = JsonDocument.Parse(JsonSerializer.Serialize(new IaConsumptionCurrency("USD", amount, 1)));
            var total = json.RootElement.GetProperty("Total");
            Assert.Equal(JsonValueKind.String, total.ValueKind);
            Assert.Equal(amount, decimal.Parse(total.GetString()!, System.Globalization.CultureInfo.InvariantCulture));
        }
    }

    [Fact]
    public void RejectsUnsafeMetadataInvalidMetricsAndUnsupportedPrecision()
    {
        var e = Event(); Assert.True(IaConsumptionValidation.Valid(e));
        Assert.True(IaConsumptionValidation.Valid(e with { ActualCost = 0.000000000001m }));
        Assert.True(IaConsumptionValidation.Valid(e with { ActualCost = 9999999999999999.999999999999m }));
        foreach (var invalid in new[] { e with { Module = "patient name" }, e with { Model = "model\n" }, e with { Model = "https://private/path" },
            e with { ProviderResponseId = "person@example.com" }, e with { AdapterVersion = new string('a', 21) },
            e with { InputTokens = -1 }, e with { ActualCost = 0.0000000000001m }, e with { Currency = null },
            e with { ActualCost = null }, e with { AttemptId = Guid.Empty }, e with { FinishedAtUtc = e.StartedAtUtc.AddSeconds(-1) } })
            Assert.False(IaConsumptionValidation.Valid(invalid));
    }

    [Fact]
    public async Task ConcurrentRecordingNeverCallsDatabaseAndSurvivesRestartCancellationAndReplay()
    {
        var root = Path.Combine(Path.GetTempPath(), "ia-consumption-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            var store = new Store(); var recorder = new IaConsumptionRecorder(store, new(root));
            var e = Event(); var watch = Stopwatch.StartNew();
            var results = await Task.WhenAll(Enumerable.Range(0, 40).Select(_ => recorder.RecordAsync(e, new(true))));
            Assert.All(results, r => Assert.Equal(AiUsageRecordStatus.Spooled, r.Status));
            Assert.Equal(0, store.Calls); Assert.True(watch.Elapsed < TimeSpan.FromSeconds(5));
            Assert.Single(Directory.GetFiles(root, "*.json"));
            Assert.Equal(AiUsageRecordStatus.Rejected, (await recorder.RecordAsync(e with { InputTokens = 11 })).Status);
            var restarted = new IaConsumptionRecorder(store, new(root));
            Assert.Equal(1, restarted.Health().Pending);
            await restarted.ReplayAsync(); Assert.Equal(1, store.Calls); Assert.Equal(e, store.Events[e.AttemptId]);
            Assert.Empty(Directory.GetFiles(root, "*.json"));
            await restarted.RecordAsync(e); await restarted.ReplayAsync(); Assert.Single(store.Events);
            await restarted.RecordAsync(e with { InputTokens = 12 }); await restarted.ReplayAsync();
            Assert.Equal(1, restarted.Health().Quarantined); Assert.Equal("lacunas", restarted.Health().Status);
            Assert.False(restarted.Health().GapCountComplete);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, true); }
    }

    [Fact]
    public async Task ReplayDoesNotBlockNewEventsAndFailuresLeaveDurableBacklog()
    {
        var root = Path.Combine(Path.GetTempPath(), "ia-consumption-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var store = new Store { OnSave = async ct => { entered.TrySetResult(); await release.Task.WaitAsync(ct); throw new IOException("sensitive sentinel"); } };
            var recorder = new IaConsumptionRecorder(store, new(root));
            Assert.Equal(AiUsageRecordStatus.Spooled, (await recorder.RecordAsync(Event())).Status);
            var replay = recorder.ReplayAsync();
            try
            {
                // Synchronize with the actual save, not CI disk/thread scheduling within two seconds.
                // Replay has its own bounded cancellation budget; early completion is a failure.
                await Task.WhenAny(entered.Task, replay);
                Assert.True(entered.Task.IsCompletedSuccessfully, "Replay ended before entering the store.");
                Assert.False(replay.IsCompleted, "Replay must remain blocked in the store.");
                var recording = recorder.RecordAsync(Event());
                await Task.WhenAny(recording, replay);
                Assert.False(replay.IsCompleted, "Replay ended before the concurrent event was durably recorded.");
                Assert.Equal(AiUsageRecordStatus.Spooled, (await recording).Status);
            }
            finally
            {
                release.TrySetResult();
                await replay;
            }
            Assert.Equal(2, recorder.Health().Pending);
            Assert.DoesNotContain("sensitive", JsonSerializer.Serialize(recorder.Health()));
            store.OnSave = null; await recorder.ReplayAsync(); Assert.Equal(0, recorder.Health().Pending);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, true); }
    }

    [Fact]
    public async Task InvalidSpoolAndUnavailableDiskAreReportedWithoutThrowing()
    {
        var root = Path.Combine(Path.GetTempPath(), "ia-consumption-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            Directory.CreateDirectory(root);
            await File.WriteAllTextAsync(Path.Combine(root, "broken.json"), "{invalid");
            var recorder = new IaConsumptionRecorder(new Store(), new(root)); await recorder.ReplayAsync();
            Assert.Equal(1, recorder.Health().Quarantined);
            var blocked = Path.Combine(root, "file"); await File.WriteAllTextAsync(blocked, "blocked");
            var noDisk = new IaConsumptionRecorder(new Store(), new(blocked));
            Assert.Equal(AiUsageRecordStatus.Unavailable, (await noDisk.RecordAsync(Event())).Status);
            Assert.Equal(1, noDisk.Health().DetectedGaps); Assert.False(noDisk.Health().GapCountComplete);
            Assert.Equal(AiUsageRecordStatus.Rejected, (await noDisk.RecordAsync(Event() with { Module = "invalid text" })).Status);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, true); }
    }
    private sealed class Store : IIaConsumptionStore
    {
        public int Calls;
        public Func<CancellationToken, Task>? OnSave;
        public Dictionary<Guid, AiUsageEvent> Events { get; } = [];
        public async Task<bool> SaveAsync(AiUsageEvent e, CancellationToken ct)
        {
            Calls++; if (OnSave is not null) await OnSave(ct);
            if (Events.TryGetValue(e.AttemptId, out var prior)) return prior == e;
            Events.Add(e.AttemptId, e); return true;
        }
    }
}
