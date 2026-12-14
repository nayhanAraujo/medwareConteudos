using ConversorHtml.Application.Configuration;
using ConversorHtml.Domain.Enums;
using Microsoft.Extensions.Options;
using MdwConteudos.Api.Modules.Orcamentos;
using MdwConteudos.Api.Modules.RealtimeVoice;

namespace MdwConteudos.Api.Modules.IaConsumo;

public sealed class IaInventory(IConfiguration config, IOptions<CursorOptions> cursorOptions,
    IOptions<VoiceOptions> voiceOptions, IOptions<RealtimeVoiceOptions> realtimeOptions,
    IOptions<OrcamentoAiOptions> quoteOptions, IOptions<AzureOpenAIOptions> azureOptions)
{
    public IaIntegration[] Read()
    {
        var cursor = cursorOptions.Value; var voice = voiceOptions.Value;
        var realtime = realtimeOptions.Value; var quote = quoteOptions.Value;
        var selected = config["Conversion:Provider"] ?? "Cursor";
        if (!Enum.TryParse<ConversionProvider>(selected, true, out var conversion)) conversion = ConversionProvider.Cursor;
        var result = new List<IaIntegration>();
        const string untested = "Configuração local; credenciais e conectividade não testadas.";
        static bool Present(string? text) => !string.IsNullOrWhiteSpace(text);
        static string? Model(string? text) => Present(text) ? text!.Trim() : null;
        string CursorState(string? model) => Present(cursor.ApiKey) && Present(model) ? "configurado" : "incompleto";
        var azure = new IaIntegration("studio-azure", "studio", "Conversão Azure OpenAI (deployment)", "azure_openai",
            Model(azureOptions.Value.Deployment), "nao_implementado", "indisponivel", "Conversor ainda não implementado; deployment não identifica necessariamente o modelo subjacente.");
        if (conversion == ConversionProvider.AzureOpenAI) result.Add(azure with { Id = "studio-conversao" });
        else if (conversion == ConversionProvider.Mock)
            result.Add(new("studio-conversao", "studio", "Conversão de imagens", "mock", null, "desabilitado", "indisponivel", "Conversor simulado; não é uma chamada a um provedor de IA."));
        else result.Add(new("studio-conversao", "studio", "Conversão de imagens", "cursor", Model(cursor.Model), CursorState(cursor.Model), "indisponivel", untested));
        var mockVoice = string.Equals(config["Voice:Provider"] ?? "Cursor", "Mock", StringComparison.OrdinalIgnoreCase);
        result.Add(new("studio-voz", "studio", "Edição por voz e estruturação", mockVoice ? "mock" : "cursor", mockVoice ? null : Model(cursor.Model),
            mockVoice ? "desabilitado" : CursorState(cursor.Model), "indisponivel", mockVoice ? "Serviço de voz simulado." : untested));
        var realtimeKey = Present(realtime.ApiKey) ? realtime.ApiKey : Environment.GetEnvironmentVariable("XAI_API_KEY");
        result.Add(new("studio-realtime", "studio", "Voz em tempo real", "xai", Model(realtime.Model),
            !realtime.Enabled ? "desabilitado" : Present(realtimeKey) && Present(realtime.Model) ? "configurado" : "incompleto", "indisponivel", untested));
        // Match DependencyInjection: an absent transcription setting selects Whisper, not VoiceOptions' default.
        var transcription = config["Voice:TranscriptionProvider"] ?? "Whisper";
        if (string.Equals(transcription, "Whisper", StringComparison.OrdinalIgnoreCase))
        {
            var key = voice.OpenAiApiKey?.Trim() ?? Environment.GetEnvironmentVariable("OPENAI_API_KEY")?.Trim();
            result.Add(new("studio-transcricao", "studio", "Transcrição de áudio", "openai", Model(voice.WhisperModel),
                Present(key) && Present(voice.WhisperModel) ? "configurado" : "incompleto", "indisponivel", untested));
        }
        else result.Add(new("studio-transcricao", "studio", "Transcrição de áudio", "navegador", null,
            string.Equals(transcription, "Browser", StringComparison.OrdinalIgnoreCase) ? "configurado" : "desabilitado", "indisponivel",
            "Sem transcrição de áudio pelo servidor; disponibilidade depende do navegador e do fluxo de voz."));
        result.Add(new("orcamentos", "orcamentos", "Classificação e análise de orçamentos", "cursor", Model(quote.Model),
            !quote.Enabled ? "desabilitado" : CursorState(quote.Model), "orcamentos", untested));
        if (conversion != ConversionProvider.AzureOpenAI) result.Add(azure);
        result.Add(new("pesquisas", "pesquisas", "Agente de pesquisas da Biblioteca", "xai", null, "legado", "indisponivel",
            "Acesso ao serviço Flask legado; modelo e disponibilidade operacional não verificados pela API .NET."));
        return result.Select(item => item with {
            UsageHistory = item.Id != "pesquisas" && item.Provider is "cursor" or "openai" or "xai" ? "chamadas" : "indisponivel",
            Tokens = item.Id != "pesquisas" && item.Provider is "cursor" or "openai" or "xai" ? "conforme_provedor" : "nao_registrados",
            Costs = item.Id != "pesquisas" && item.Provider is "cursor" or "openai" or "xai" ? "conforme_provedor" : "nao_registrados",
            CanTest = item.Id != "pesquisas" && item.Provider is "cursor" or "openai" or "xai",
            TestNote = item.Id != "pesquisas" && item.Provider is "cursor" or "openai" or "xai"
                ? "Consulta autenticada ao catálogo, sem geração de conteúdo. Não comprova execução ou áudio."
                : "Sem teste autenticado disponível para esta integração."
        }).ToArray();
    }
}
