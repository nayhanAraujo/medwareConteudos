using ConversorHtml.Application.Interfaces;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using ConversorHtml.Application.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace ConversorHtml.Application.Services;

public sealed class MrdProviderException(string message) : InvalidOperationException(message);

internal static class VoiceBridgeRunner
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    public static async Task<T> RunJsonAsync<T>(
        IOptions<CursorOptions> cursorOptions,
        IOptions<VoiceOptions> voiceOptions,
        ILogger logger,
        string command,
        object payload,
        CancellationToken cancellationToken, IAiUsageRecorder? usage = null)
    {
        var cursor = cursorOptions.Value;
        var voice = voiceOptions.Value;

        var apiKey = cursor.ApiKey;
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            apiKey = Environment.GetEnvironmentVariable("CURSOR_API_KEY")?.Trim() ?? string.Empty;
        }

        if (string.IsNullOrWhiteSpace(apiKey))
        {
            throw new InvalidOperationException(
                "Cursor API key não configurada. Defina Cursor:ApiKey ou CURSOR_API_KEY.");
        }

        var bridgePath = ResolveBridgePath(cursor, voice);
        if (!File.Exists(bridgePath))
        {
            throw new FileNotFoundException($"Bridge voice não encontrado em '{bridgePath}'.", bridgePath);
        }

        var repoRoot = ResolveRepoRoot(bridgePath, cursor);
        var payloadPath = Path.Combine(Path.GetTempPath(), $"voice-payload-{Guid.NewGuid():N}.json");
        var isolated = command is "mrd" or "chat" ? Directory.CreateTempSubdirectory("studio-mrd-") : null;
        var timeout = TimeSpan.FromSeconds(Math.Max(30, cursor.TimeoutSeconds));

        try
        {
            await File.WriteAllTextAsync(payloadPath, JsonSerializer.Serialize(payload, JsonOptions), cancellationToken);

            var startInfo = new ProcessStartInfo
            {
                FileName = "node",
                Arguments = $"\"{bridgePath}\" \"{command}\" \"{payloadPath}\"",
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                // Node escreve UTF-8; a página de códigos do Windows/IIS pode ser OEM 850.
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
                UseShellExecute = false,
                CreateNoWindow = true,
                WorkingDirectory = Path.GetDirectoryName(bridgePath) ?? repoRoot
            };

            startInfo.Environment["CURSOR_API_KEY"] = apiKey;
            startInfo.Environment["CURSOR_MODEL"] = cursor.Model;
            startInfo.Environment["CURSOR_USE_FAST"] = cursor.UseFast ? "true" : "false";
            startInfo.Environment["CURSOR_REPO_ROOT"] = repoRoot;

            if (isolated is not null)
            {
                // Deny child processes, native addons and access to the project or clinical files.
                startInfo.Arguments = string.Empty;
                foreach (var arg in new[] { "--permission", $"--allow-fs-read={Path.GetDirectoryName(bridgePath)}",
                    $"--allow-fs-read={payloadPath}", $"--allow-fs-read={isolated.FullName}",
                    $"--allow-fs-write={isolated.FullName}", bridgePath, command, payloadPath })
                    startInfo.ArgumentList.Add(arg);
                startInfo.Environment.Remove("NODE_OPTIONS");
                foreach (var key in new[] { "HOME", "USERPROFILE", "CURSOR_REPO_ROOT" })
                    startInfo.Environment[key] = isolated.FullName;
                startInfo.WorkingDirectory = isolated.FullName;
            }

            using var process = new Process { StartInfo = startInfo };
            var stdout = new StringBuilder();
            var stderr = new StringBuilder();

            process.OutputDataReceived += (_, e) =>
            {
                if (e.Data is not null) stdout.AppendLine(e.Data);
            };
            process.ErrorDataReceived += (_, e) =>
            {
                if (e.Data is not null) stderr.AppendLine(e.Data);
            };

            if (!process.Start())
            {
                throw new InvalidOperationException("Não foi possível iniciar o processo Node.");
            }

            process.BeginOutputReadLine();
            process.BeginErrorReadLine();

            using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            cts.CancelAfter(timeout);

            var attempt = new AiProviderAttempt(usage, "studio", "cursor", "voz-" + command, cursor.Model);
            var outcome = AiUsageOutcome.Failed;
            try
            {
                await process.WaitForExitAsync(cts.Token);
                process.WaitForExit();
                outcome = process.ExitCode == 0 ? AiUsageOutcome.Succeeded : AiUsageOutcome.Failed;
            }
            catch (OperationCanceledException)
            {
                outcome = AiUsageOutcome.Cancelled;
                try
                {
                    if (!process.HasExited) process.Kill(entireProcessTree: true);
                    await process.WaitForExitAsync(CancellationToken.None);
                    process.WaitForExit();
                }
                catch
                {
                    // ignore
                }

                throw new TimeoutException($"Voice bridge excedeu timeout de {cursor.TimeoutSeconds}s.");
            }

            finally { await attempt.CompleteBridgeAsync(stderr.ToString(), outcome); }

            if (process.ExitCode != 0)
            {
                var detail = string.IsNullOrWhiteSpace(stderr.ToString()) ? stdout.ToString() : stderr.ToString();
                if (command is "structure" or "mrd" or "chat")
                {
                    logger.LogError("Voice bridge estruturado falhou, exit {Exit}; conteúdo omitido.", process.ExitCode);
                    if (command == "mrd")
                        throw new MrdProviderException("O provedor de IA falhou ao processar o pedido. Tente novamente ou confira a configuração do serviço.");
                    throw new InvalidOperationException("Não foi possível interpretar os comandos. O modelo importado foi preservado.");
                }
                logger.LogError("Voice bridge falhou ({Command}, exit {Exit}); conteúdo omitido.", command, process.ExitCode);
                throw new InvalidOperationException("Voice bridge falhou no provedor.");
            }

            var output = stdout.ToString().Trim();
            if (command == "mrd" && string.IsNullOrWhiteSpace(output))
                throw new MrdProviderException("A IA não retornou conteúdo. Tente novamente.");
            if (string.IsNullOrWhiteSpace(output))
            {
                throw new InvalidOperationException("Voice bridge retornou saída vazia.");
            }

            return JsonSerializer.Deserialize<T>(output, JsonOptions)
                   ?? throw new InvalidOperationException("Voice bridge retornou JSON inválido.");
        }
        finally
        {
            try
            {
                if (File.Exists(payloadPath)) File.Delete(payloadPath);
                isolated?.Delete(recursive: true);
            }
            catch
            {
                // ignore
            }
        }
    }

    private static string ResolveBridgePath(CursorOptions cursor, VoiceOptions voice)
    {
        var configured = voice.VoiceBridgeScriptPath;
        if (Path.IsPathRooted(configured) && File.Exists(configured))
        {
            return configured;
        }

        var candidates = new[]
        {
            Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "..", configured)),
            Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", configured)),
            Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), configured)),
            Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), "..", configured))
        };

        foreach (var candidate in candidates)
        {
            if (File.Exists(candidate)) return candidate;
        }

        return Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), "..", configured));
    }

    private static string ResolveRepoRoot(string bridgePath, CursorOptions cursor)
    {
        if (!string.IsNullOrWhiteSpace(cursor.RepoRoot) && Directory.Exists(cursor.RepoRoot))
        {
            return Path.GetFullPath(cursor.RepoRoot);
        }

        return Path.GetFullPath(Path.Combine(Path.GetDirectoryName(bridgePath)!, ".."));
    }

    private static string Truncate(string value, int max) =>
        value.Length <= max ? value : value[..max] + "...";
}
