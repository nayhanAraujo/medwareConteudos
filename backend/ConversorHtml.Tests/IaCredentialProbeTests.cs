using System.Net;
using System.Text;
using System.Text.Json;
using ConversorHtml.Application.Configuration;
using ConversorHtml.Application.Interfaces;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using MdwConteudos.Api.Modules.IaConsumo;
using MdwConteudos.Api.Modules.RealtimeVoice;

namespace ConversorHtml.Tests;

public sealed class IaCredentialProbeTests
{
    private sealed class FakeProbe(string state = "validated") : IIaCredentialProbe
    {
        public int Calls;
        public Task<IaProbeResult> Check(string provider, string key, string? model, CancellationToken ct) { Calls++; return Task.FromResult(new IaProbeResult(state)); }
    }
    private sealed class Recorder : IAiUsageRecorder
    {
        public List<AiUsageEvent> Events = [];
        public Task<AiUsageRecordResult> RecordAsync(AiUsageEvent usage, CancellationToken cancellationToken = default) { Events.Add(usage); return Task.FromResult(new AiUsageRecordResult(AiUsageRecordStatus.Spooled)); }
    }
    private static IaCredentialTests Service(IIaCredentialProbe probe, IAiUsageRecorder recorder, string key = "server-key-sentinel") =>
        new(IaConsumoTests.Inventory(), probe, new(TimeProvider.System), Options.Create(new CursorOptions { ApiKey = key }),
            Options.Create(new VoiceOptions()), Options.Create(new RealtimeVoiceOptions()), TimeProvider.System, recorder);
    [Fact]
    public async Task TestsAreExplicitSanitizedAndDistinctFromProductionUsage()
    {
        var probe = new FakeProbe(); var recorder = new Recorder(); var service = Service(probe, recorder);
        var result = await service.Run("studio-conversao", default);
        Assert.Equal("validated", result!.Status); Assert.Equal("catalogo_autenticado", result.Scope); Assert.Equal("spooled", result.RecordingStatus);
        var usage = Assert.Single(recorder.Events); Assert.True(usage.IsTest); Assert.Equal("teste_credencial", usage.Operation);
        Assert.Null(usage.TotalTokens); Assert.Null(usage.ActualCost); Assert.Null(usage.Model); Assert.Equal("current-model", usage.RequestedModel);
        Assert.DoesNotContain("server-key-sentinel", JsonSerializer.Serialize(result));
        Assert.Equal("rate_limited", (await service.Run("orcamentos", default))!.Status);
        Assert.Equal(1, probe.Calls); // shared Cursor credential is throttled across integrations
        Assert.Equal("unsupported", (await service.Run("pesquisas", default))!.Status);
        Assert.Null(await service.Run("untrusted-integration", default));
        Assert.Equal(1, probe.Calls);
    }
    [Fact]
    public async Task AbsentCredentialNeverCallsProviderAndUnavailableRecorderDoesNotInvalidateTest()
    {
        var probe = new FakeProbe(); var recorder = new Recorder();
        Assert.Equal("not_configured", (await Service(probe, recorder, "").Run("studio-conversao", default))!.Status);
        Assert.Equal(0, probe.Calls); Assert.Empty(recorder.Events);
        var result = await Service(probe, new ThrowingRecorder()).Run("studio-conversao", default);
        Assert.Equal("validated", result!.Status); Assert.Equal("unavailable", result.RecordingStatus);
    }
    private sealed class ThrowingRecorder : IAiUsageRecorder
    { public Task<AiUsageRecordResult> RecordAsync(AiUsageEvent usage, CancellationToken cancellationToken = default) => throw new IOException("private-path"); }
    [Theory]
    [InlineData(401, "credential_rejected")]
    [InlineData(403, "model_denied")]
    [InlineData(404, "inconclusive")]
    [InlineData(429, "rate_limited")]
    [InlineData(503, "unavailable")]
    public async Task HttpProbeUsesFixedGetEndpointAndSanitizesFailures(int status, string expected)
    {
        var handler = new Handler(status, "private-error-with-key-and-account");
        var probe = new IaCredentialProbe(new Clients(handler), new Host(), Options.Create(new CursorOptions()));
        var result = await probe.Check("openai", "secret-sentinel", "whisper-1", default);
        Assert.Equal(expected, result.Status); Assert.Equal("GET", handler.Method); Assert.Equal("https://api.openai.com/v1/models/whisper-1", handler.Url);
        Assert.DoesNotContain("private", JsonSerializer.Serialize(result)); Assert.DoesNotContain("secret", JsonSerializer.Serialize(result));
    }
    [Theory]
    [InlineData("openai", "{\"id\":\"whisper-1\"}", "whisper-1", "validated")]
    [InlineData("xai", "{\"data\":[{\"id\":\"grok-voice\"}]}", "grok-voice", "validated")]
    [InlineData("xai", "{\"data\":[]}", "grok-voice", "inconclusive")]
    public async Task SuccessfulCatalogDoesNotClaimToExerciseGeneration(string provider, string json, string model, string expected)
    {
        var probe = new IaCredentialProbe(new Clients(new Handler(200, json)), new Host(), Options.Create(new CursorOptions()));
        Assert.Equal(expected, (await probe.Check(provider, "secret-sentinel", model, default)).Status);
    }
    private sealed class Handler(int status, string body) : HttpMessageHandler
    {
        public string? Url, Method;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) {
            Url = request.RequestUri!.AbsoluteUri; Method = request.Method.Method;
            Assert.Equal("Bearer", request.Headers.Authorization!.Scheme); Assert.Null(request.Content);
            return Task.FromResult(new HttpResponseMessage((HttpStatusCode)status) { Content = new StringContent(body, Encoding.UTF8, "application/json") });
        }
    }
    private sealed class Clients(Handler handler) : IHttpClientFactory { public HttpClient CreateClient(string name) => new(handler, false); }
    private sealed class Host : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = "Test";
        public string ApplicationName { get; set; } = "Test";
        public string ContentRootPath { get; set; } = Path.GetTempPath();
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
