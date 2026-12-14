using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using ConversorHtml.Application.Configuration;
using ConversorHtml.Application.Interfaces;
using Microsoft.Extensions.Options;
using MdwConteudos.Api.Modules.RealtimeVoice;

namespace MdwConteudos.Api.Modules.IaConsumo;

public sealed record IaProbeResult(string Status, bool Attempted = true, bool? RequestSucceeded = null);
public interface IIaCredentialProbe
{
    Task<IaProbeResult> Check(string provider, string key, string? model, CancellationToken ct);
}

public sealed class IaCredentialProbe(IHttpClientFactory clients, IHostEnvironment environment, IOptions<CursorOptions> cursor) : IIaCredentialProbe
{
    public async Task<IaProbeResult> Check(string provider, string key, string? model, CancellationToken ct)
    {
        if (provider == "cursor") return await CursorCatalog(key, model, ct);
        // Fixed provider endpoints only. No URL, key or model can be supplied by the browser.
        var endpoint = provider switch {
            "openai" => "https://api.openai.com/v1/models/" + Uri.EscapeDataString(model ?? ""),
            "xai" => "https://api.x.ai/v1/models",
            _ => throw new ArgumentException("Provedor sem teste disponível.")
        };
        using var request = new HttpRequestMessage(HttpMethod.Get, endpoint);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        using var response = await clients.CreateClient("ia-credential-tests").SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        if (!response.IsSuccessStatusCode) return new(response.StatusCode switch {
            HttpStatusCode.Unauthorized => "credential_rejected", HttpStatusCode.Forbidden => "model_denied",
            HttpStatusCode.TooManyRequests => "rate_limited", HttpStatusCode.NotFound => "inconclusive", _ => "unavailable"
        });
        // Bound the catalog body; never deserialize/store arbitrary account/pricing information.
        await using var body = await response.Content.ReadAsStreamAsync(ct);
        using var bytes = new MemoryStream(); var buffer = new byte[8192]; int count;
        while ((count = await body.ReadAsync(buffer, ct)) != 0) {
            if (bytes.Length + count > 1024 * 1024) return new("inconclusive");
            bytes.Write(buffer, 0, count);
        }
        using var document = JsonDocument.Parse(bytes.ToArray());
        var root = document.RootElement;
        if (provider == "openai") return new(root.TryGetProperty("id", out var id) && id.GetString() == model ? "validated" : "inconclusive", RequestSucceeded: true);
        if (!root.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Array) return new("inconclusive", RequestSucceeded: true);
        return new(data.EnumerateArray().Any(row => row.TryGetProperty("id", out var id) && id.ValueKind == JsonValueKind.String && id.GetString() == model) ? "validated" : "inconclusive", RequestSucceeded: true);
    }

    private async Task<IaProbeResult> CursorCatalog(string key, string? model, CancellationToken ct)
    {
        var file = "test-credentials.mjs";
        var configured = Path.GetDirectoryName(cursor.Value.BridgeScriptPath) ?? "agent-bridge";
        var roots = new[] { environment.ContentRootPath, AppContext.BaseDirectory, Directory.GetCurrentDirectory() };
        var candidates = roots.SelectMany(root => new[] {
            Path.GetFullPath(Path.Combine(root, configured, file)),
            Path.GetFullPath(Path.Combine(root, "..", configured, file)),
            Path.GetFullPath(Path.Combine(root, "..", "agent-bridge", file)),
            Path.GetFullPath(Path.Combine(root, "backend", "agent-bridge", file)) });
        var path = candidates.FirstOrDefault(File.Exists);
        if (path is null) return new("unavailable", false);
        var start = new ProcessStartInfo("node") { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
        start.ArgumentList.Add(path); start.WorkingDirectory = Path.GetDirectoryName(path)!;
        start.Environment["CURSOR_API_KEY"] = key; start.Environment["CURSOR_MODEL"] = model ?? "";
        start.Environment.Remove("NODE_OPTIONS");
        using var process = new Process { StartInfo = start };
        if (!process.Start()) return new("unavailable", false);
        async Task<string> ReadBounded(StreamReader reader, bool capture) {
            var text = new StringBuilder(); var chars = new char[2048]; int read;
            while ((read = await reader.ReadAsync(chars.AsMemory(), ct)) != 0) {
                if (capture && text.Length + read <= 4096) text.Append(chars, 0, read);
            }
            return text.ToString();
        }
        var output = ReadBounded(process.StandardOutput, true); var errors = ReadBounded(process.StandardError, false);
        try {
            await process.WaitForExitAsync(ct); await errors;
            if (process.ExitCode != 0) return new("unavailable");
            using var result = JsonDocument.Parse(await output);
            var status = result.RootElement.GetProperty("status").GetString();
            return new(status is "validated" or "credential_rejected" or "model_denied" or "rate_limited" or "inconclusive" or "not_configured" ? status : "unavailable",
                RequestSucceeded: status is "validated" or "inconclusive");
        }
        finally {
            if (!process.HasExited) { try { process.Kill(true); } catch { } }
            try { await Task.WhenAll(output, errors); } catch { }
        }
    }
}

public sealed record IaCredentialTestResult(string Status, string Message, DateTimeOffset CheckedAtUtc, long DurationMs, string Scope, string? RecordingStatus = null);
public sealed class IaCredentialTestGate(TimeProvider clock)
{
    private readonly ConcurrentDictionary<string, DateTimeOffset> attempts = new();
    public bool TryBegin(string provider) {
        lock (attempts) {
            var now = clock.GetUtcNow();
            if (attempts.TryGetValue(provider, out var at) && now - at < TimeSpan.FromSeconds(30)) return false;
            attempts[provider] = now; return true;
        }
    }
}

public sealed class IaCredentialTests(IaInventory inventory, IIaCredentialProbe probe, IaCredentialTestGate gate,
    IOptions<CursorOptions> cursor, IOptions<VoiceOptions> voice, IOptions<RealtimeVoiceOptions> realtime, TimeProvider clock,
    IAiUsageRecorder? recorder = null)
{
    public async Task<IaCredentialTestResult?> Run(string id, CancellationToken ct)
    {
        var item = inventory.Read().FirstOrDefault(item => item.Id == id);
        if (item is null) return null;
        const string scope = "catalogo_autenticado";
        IaCredentialTestResult Result(string state, long elapsed = 0, string? recorded = null) => new(state, state switch {
            "validated" => "Credencial aceita e modelo localizado no catálogo. Geração, transcrição e áudio em tempo real não foram exercitados.",
            "credential_rejected" => "O provedor rejeitou a credencial configurada.",
            "model_denied" => "O provedor negou acesso ao recurso de verificação. A chave pode ter permissões restritas.",
            "rate_limited" => "Limite de consultas atingido. Aguarde e tente novamente.",
            "not_configured" => "A chave necessária não está configurada no servidor.",
            "unsupported" => "Esta integração não possui teste autenticado disponível neste servidor.",
            "inconclusive" => "Não foi possível comprovar acesso ao modelo pelo catálogo. Isso não comprova falha na geração ou no áudio.",
            _ => "Não foi possível concluir a verificação. Confira conectividade e disponibilidade do provedor."
        }, clock.GetUtcNow(), elapsed, scope, recorded);
        if (!item.CanTest) return Result("unsupported");
        var key = item.Provider switch {
            "cursor" => cursor.Value.ApiKey,
            "openai" => voice.Value.OpenAiApiKey?.Trim() ?? Environment.GetEnvironmentVariable("OPENAI_API_KEY")?.Trim(),
            "xai" => string.IsNullOrWhiteSpace(realtime.Value.ApiKey) ? Environment.GetEnvironmentVariable("XAI_API_KEY") : realtime.Value.ApiKey,
            _ => null
        };
        if (string.IsNullOrWhiteSpace(key)) return Result("not_configured");
        if (!gate.TryBegin(item.Provider)) return Result("rate_limited");
        var began = clock.GetUtcNow(); var watch = Stopwatch.StartNew(); IaProbeResult result;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct); timeout.CancelAfter(TimeSpan.FromSeconds(20));
        try { result = await probe.Check(item.Provider, key.Trim(), item.Model, timeout.Token); }
        catch (Exception ex) when (ex is OperationCanceledException or HttpRequestException or IOException or JsonException or InvalidOperationException or ArgumentException or System.ComponentModel.Win32Exception)
        { result = new("unavailable"); }
        string? recorded = null;
        if (result.Attempted && recorder is not null) {
            try {
                var saved = await recorder.RecordAsync(new(Guid.NewGuid(), item.Module, item.Provider, null, "teste_credencial", true,
                    began, clock.GetUtcNow(), ct.IsCancellationRequested ? AiUsageOutcome.Cancelled : (result.RequestSucceeded ?? result.Status == "validated") ? AiUsageOutcome.Succeeded : AiUsageOutcome.Failed,
                    RequestedModel: item.Model), CancellationToken.None);
                recorded = saved.Status.ToString().ToLowerInvariant();
            } catch { recorded = "unavailable"; }
        }
        return Result(result.Status, watch.ElapsedMilliseconds, recorded);
    }
}
