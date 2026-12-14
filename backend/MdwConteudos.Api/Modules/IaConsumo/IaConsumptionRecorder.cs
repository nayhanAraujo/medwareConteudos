using System.Text.Json;
using ConversorHtml.Application.Interfaces;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MdwConteudos.Api.Modules.IaConsumo;

public sealed record IaConsumptionOptions(string SpoolDirectory, int MaxPendingFiles = 10000);
public sealed class IaConsumptionRecorder(IIaConsumptionStore store, IaConsumptionOptions options) : IAiUsageRecorder
{
    private readonly SemaphoreSlim gate = new(1, 1);
    private readonly SemaphoreSlim replayGate = new(1, 1);
    private readonly SemaphoreSlim gapGate = new(1, 1);
    private long gaps;
    private bool healthFailed;
    private string Root => Path.GetFullPath(options.SpoolDirectory);
    private static async Task WriteDurable(string path, byte[] data)
    {
        await using var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None,
            4096, FileOptions.WriteThrough);
        await file.WriteAsync(data, CancellationToken.None);
        file.Flush(true);
    }
    private async Task MarkGapAsync()
    {
        Interlocked.Increment(ref gaps);
        await gapGate.WaitAsync();
        try
        {
            Directory.CreateDirectory(Root);
            // Keep at most 100 durable markers; the incomplete-count flag stays false.
            if (Directory.EnumerateFiles(Root, "*.gap").Take(100).Count() < 100)
                await WriteDurable(Path.Combine(Root, Guid.NewGuid().ToString("N") + ".gap"), []);
        }
        catch (Exception) { healthFailed = true; }
        finally { gapGate.Release(); }
    }
    private async Task<AiUsageRecordResult> RejectAsync()
    {
        await MarkGapAsync();
        return new(AiUsageRecordStatus.Rejected);
    }
    public async Task<AiUsageRecordResult> RecordAsync(AiUsageEvent usage, CancellationToken cancellationToken = default)
    {
        if (!IaConsumptionValidation.Valid(usage)) return await RejectAsync();
        // A completed provider attempt must survive cancellation of its HTTP request.
        await gate.WaitAsync(CancellationToken.None);
        try
        {
            string? temp = null;
            try
            {
                Directory.CreateDirectory(Root);
                var target = Path.Combine(Root, usage.AttemptId.ToString("N") + ".json");
                if (File.Exists(target))
                {
                    var prior = JsonSerializer.Deserialize<AiUsageEvent>(await File.ReadAllBytesAsync(target));
                    return prior == usage ? new(AiUsageRecordStatus.Spooled) : await RejectAsync();
                }
                var occupied = Directory.EnumerateFiles(Root).Where(p => p.EndsWith(".json", StringComparison.Ordinal)
                    || p.EndsWith(".tmp", StringComparison.Ordinal) || p.EndsWith(".bad", StringComparison.Ordinal))
                    .Take(options.MaxPendingFiles).Count();
                if (options.MaxPendingFiles <= 0 || occupied >= options.MaxPendingFiles)
                {
                    await MarkGapAsync();
                    return new(AiUsageRecordStatus.Unavailable);
                }
                var data = JsonSerializer.SerializeToUtf8Bytes(usage);
                if (data.Length > 16384) return await RejectAsync();
                temp = Path.Combine(Root, Guid.NewGuid().ToString("N") + ".tmp");
                await WriteDurable(temp, data);
                try { File.Move(temp, target); }
                catch (IOException) when (File.Exists(target))
                {
                    var prior = JsonSerializer.Deserialize<AiUsageEvent>(await File.ReadAllBytesAsync(target));
                    return prior == usage ? new(AiUsageRecordStatus.Spooled) : await RejectAsync();
                }
                return new(AiUsageRecordStatus.Spooled);
            }
            catch (Exception)
            {
                healthFailed = true;
                await MarkGapAsync();
                return new(AiUsageRecordStatus.Unavailable);
            }
            finally { if (temp is not null) try { File.Delete(temp); } catch (Exception) { healthFailed = true; } }
        }
        finally { gate.Release(); }
    }
    public async Task ReplayAsync(CancellationToken ct = default)
    {
        if (!await replayGate.WaitAsync(0, ct)) return;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        var replayToken = timeout.Token;
        try
        {
            if (!Directory.Exists(Root)) return;
            // Bound each pass; a persistent outage must not accumulate an unbounded in-memory list.
            foreach (var path in Directory.EnumerateFiles(Root, "*.json").Take(100))
            {
                replayToken.ThrowIfCancellationRequested();
                AiUsageEvent? e;
                try
                {
                    if (new FileInfo(path).Length > 16384) throw new JsonException();
                    e = JsonSerializer.Deserialize<AiUsageEvent>(await File.ReadAllBytesAsync(path, replayToken));
                    if (e is null || !IaConsumptionValidation.Valid(e)
                        || Path.GetFileNameWithoutExtension(path) != e.AttemptId.ToString("N")) throw new JsonException();
                }
                catch (JsonException) { File.Move(path, path + ".bad", true); continue; }
                if (!await store.SaveAsync(e, replayToken)) { File.Move(path, path + ".bad", true); continue; }
                File.Delete(path);
            }
            healthFailed = false;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception) { healthFailed = true; }
        finally { replayGate.Release(); }
    }
    public IaConsumptionHealth Health()
    {
        try
        {
            var pending = Directory.Exists(Root) ? Directory.EnumerateFiles(Root, "*.json").LongCount() : 0;
            var bad = Directory.Exists(Root) ? Directory.EnumerateFiles(Root, "*.bad").LongCount() : 0;
            var partial = Directory.Exists(Root) ? Directory.EnumerateFiles(Root, "*.tmp").LongCount() : 0;
            var markers = Directory.Exists(Root) ? Directory.EnumerateFiles(Root, "*.gap").LongCount() : 0;
            var detected = Math.Max(Interlocked.Read(ref gaps), markers) + bad + partial;
            return new(detected > 0 ? "lacunas" : healthFailed ? "erro" : pending > 0 ? "pendente" : "disponivel",
                pending, bad, detected, false);
        }
        catch (Exception) { return new("erro", 0, 0, Interlocked.Read(ref gaps), false); }
    }
}
public sealed class IaConsumptionReplayWorker(IaConsumptionRecorder recorder) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        do { await recorder.ReplayAsync(stoppingToken); }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
public static class IaConsumptionServices
{
    // Directory must be persistent, private to the service account and outside static/wwwroot.
    // Schema installation is explicit; registering these services performs no DDL.
    public static IServiceCollection AddIaConsumption(this IServiceCollection services, string spoolDirectory, int maxPendingFiles = 10000)
    {
        if (!Path.IsPathFullyQualified(spoolDirectory)) throw new ArgumentException("Informe caminho absoluto privado para o spool.");
        if (maxPendingFiles <= 0) throw new ArgumentOutOfRangeException(nameof(maxPendingFiles));
        services.AddSingleton(new IaConsumptionOptions(spoolDirectory, maxPendingFiles));
        services.TryAddSingleton<TimeProvider>(TimeProvider.System);
        services.TryAddSingleton<IIaConsumptionStore, IaConsumptionStore>();
        services.AddSingleton<IaConsumptionRecorder>();
        services.AddSingleton<IAiUsageRecorder>(sp => sp.GetRequiredService<IaConsumptionRecorder>());
        services.AddTransient<IaConsumptionReader>();
        services.AddHostedService<IaConsumptionReplayWorker>();
        return services;
    }
}
