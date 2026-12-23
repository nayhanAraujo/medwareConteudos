using System.Collections.Concurrent;
using System.Net.Http.Headers;
using ConversorHtml.Application.Interfaces;
using ConversorHtml.Application.Services;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Options;

namespace MdwConteudos.Api.Modules.RealtimeVoice;

[ApiController, Authorize(AuthenticationSchemes = JwtBearerDefaults.AuthenticationScheme)]
[Route("api/voice/realtime/reply")]
public sealed class VoiceReplyController(IOptions<RealtimeVoiceOptions> options,
    IHttpClientFactory clients, IAiUsageRecorder recorder) : ControllerBase
{
    // Fixed vocabulary bounds the cache and keeps document content out of TTS.
    private static readonly ConcurrentDictionary<string, byte[]> Clips = new();
    private static readonly SemaphoreSlim Gate = new(1);

    [HttpPost("{operation}")]
    public async Task<IActionResult> Reply(string operation, CancellationToken ct)
    {
        var text = operation switch
        {
            "criar_secao" => "Seção criada.",
            "organizar_secao" => "Seção atualizada.",
            "incluir_medidas" => "Inclusão de medidas concluída.",
            "mover_medida" or "mover_medida_selecionada" => "Medida movida.",
            "desfazer_alteracao" => "Alteração desfeita.",
            "refazer_alteracao" => "Alteração refeita.",
            _ => null
        };
        var config = options.Value;
        if (!config.Enabled || text is null) return NotFound();
        try { await RealtimeVoiceManager.AuthorizeAsync(HttpContext.RequestServices, User, false, ct); }
        catch (HubException) { return Forbid(); }
        var key = string.IsNullOrWhiteSpace(config.ApiKey) ? Environment.GetEnvironmentVariable("XAI_API_KEY") : config.ApiKey;
        if (string.IsNullOrWhiteSpace(key)) return StatusCode(503);
        if (Clips.TryGetValue(text, out var cached)) return File(cached, "audio/mpeg");
        await Gate.WaitAsync(ct);
        try
        {
            if (Clips.TryGetValue(text, out cached)) return File(cached, "audio/mpeg");
            using var client = clients.CreateClient();
            client.Timeout = TimeSpan.FromSeconds(6);
            client.MaxResponseContentBufferSize = 512 * 1024;
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", key);
            var attempt = new AiProviderAttempt(recorder, "studio", "xai", "realtime-tts", null);
            var outcome = AiUsageOutcome.Failed;
            try
            {
                using var response = await client.PostAsJsonAsync("https://api.x.ai/v1/tts",
                    new { text, voice_id = "eve", language = "pt-BR" }, ct);
                if (!response.IsSuccessStatusCode || response.Content.Headers.ContentType?.MediaType is not ("audio/mpeg" or "audio/mp3"))
                    return StatusCode(502);
                var clip = await response.Content.ReadAsByteArrayAsync(ct);
                if (clip.Length == 0) return StatusCode(502);
                outcome = AiUsageOutcome.Succeeded;
                Clips[text] = clip;
                return File(clip, "audio/mpeg");
            }
            catch (HttpRequestException) { return StatusCode(502); }
            catch (OperationCanceledException)
            {
                if (ct.IsCancellationRequested) outcome = AiUsageOutcome.Cancelled;
                return StatusCode(504);
            }
            // The fixed Portuguese phrases use only single UTF-16 code units per character.
            finally { await attempt.CompleteAsync(outcome, inputCharacters: text.Length); }
        }
        finally { Gate.Release(); }
    }
}
