using System.Net;
using System.Text;
using System.Text.Json;
using ConversorHtml.Application.Configuration;
using ConversorHtml.Application.Interfaces;
using ConversorHtml.Application.Services;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace ConversorHtml.Tests;

public sealed class AiProviderUsageTests
{
    private sealed class Recorder : IAiUsageRecorder
    {
        public List<AiUsageEvent> Events { get; } = [];
        public Task<AiUsageRecordResult> RecordAsync(AiUsageEvent usage, CancellationToken cancellationToken = default)
        { Events.Add(usage); Assert.False(cancellationToken.IsCancellationRequested); return Task.FromResult(new AiUsageRecordResult(AiUsageRecordStatus.Persisted)); }
    }
    private sealed class Handler(Func<CancellationToken, Task<HttpResponseMessage>> send) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) => send(cancellationToken);
    }
    [Fact]
    public async Task BridgeDeduplicatesAndDoesNotInferMissingMetadata()
    {
        var recorder = new Recorder();
        var attempt = new AiProviderAttempt(recorder, "studio", "cursor", "voz-mrd", "requested");
        const string stderr = "AI_USAGE_STARTED\nAI_USAGE:{\"outcome\":\"Succeeded\",\"inputTokens\":12,\"totalTokens\":null,\"model\":null,\"result\":\"PRIVATE\"}\n";
        await attempt.CompleteBridgeAsync(stderr, AiUsageOutcome.Failed);
        await attempt.CompleteBridgeAsync(stderr, AiUsageOutcome.Failed);
        var e = Assert.Single(recorder.Events);
        Assert.Equal(12L, e.InputTokens); Assert.Null(e.TotalTokens); Assert.Null(e.Model); Assert.Null(e.ActualCost);
        Assert.Equal("requested", e.RequestedModel); Assert.DoesNotContain("PRIVATE", JsonSerializer.Serialize(e));
    }
    [Fact]
    public async Task NoExternalAttemptMeansNoEventAndInterruptedAttemptIsCancelled()
    {
        var recorder = new Recorder();
        await new AiProviderAttempt(recorder,"studio","cursor","convert",null).CompleteBridgeAsync("local prerequisite error",AiUsageOutcome.Failed);
        Assert.Empty(recorder.Events);
        await new AiProviderAttempt(recorder,"studio","cursor","convert",null).CompleteBridgeAsync("AI_USAGE_STARTED\n",AiUsageOutcome.Cancelled);
        Assert.Equal(AiUsageOutcome.Cancelled, Assert.Single(recorder.Events).Outcome);
    }
    [Theory]
    [InlineData(200)] [InlineData(429)] [InlineData(499)]
    public async Task WhisperUsesOnlyActualResponseMetadataAndRecordsFailuresAndCancellation(int status)
    {
        var recorder = new Recorder();
        using var client = new HttpClient(new Handler(ct => {
            if(status==499) throw new OperationCanceledException(ct);
            var response=new HttpResponseMessage((HttpStatusCode)status) {
                Content = new StringContent("{\"text\":\"PRIVATE\",\"model\":\"actual-model\",\"usage\":{\"input_tokens\":8,\"output_tokens\":2,\"total_tokens\":10}}",Encoding.UTF8,"application/json") };
            response.Headers.Add("x-request-id","req-actual");return Task.FromResult(response);
        }));
        var service = new WhisperTranscriptionService(Options.Create(new VoiceOptions {OpenAiApiKey="MOCK_ONLY",WhisperModel="requested"}),NullLogger<WhisperTranscriptionService>.Instance,client,recorder);
        using var audio = new MemoryStream([1,2,3]);
        if(status==200) Assert.Equal("PRIVATE",await service.TranscribeAsync(audio,"audio/wav"));
        else await Assert.ThrowsAnyAsync<Exception>(()=>service.TranscribeAsync(audio,"audio/wav"));
        var e=Assert.Single(recorder.Events);
        Assert.Equal(status==200?AiUsageOutcome.Succeeded:status==499?AiUsageOutcome.Cancelled:AiUsageOutcome.Failed,e.Outcome);
        Assert.Equal(status==499?null:10L,e.TotalTokens);Assert.Equal(status==499?null:"actual-model",e.Model);
        Assert.Null(e.ActualCost);Assert.DoesNotContain("PRIVATE",JsonSerializer.Serialize(e));
    }
    [Theory]
    [InlineData("chat")] [InlineData("mrd")] [InlineData("structure")] [InlineData("bootstrap")] [InlineData("apply")] [InlineData("export")]
    public async Task EveryVoiceOperationPropagatesSanitizedBridgeMetadata(string command)
    {
        var directory=Directory.CreateTempSubdirectory("usage-fake-voice-");
        try
        {
            var script=Path.Combine(directory.FullName,"fake.mjs");
            await File.WriteAllTextAsync(script,"""
                process.stderr.write('AI_USAGE_STARTED\nAI_USAGE:{"outcome":"Succeeded","model":"actual-composer","providerResponseId":"run-mock","inputTokens":7,"outputTokens":2,"totalTokens":9}\n');
                process.stdout.write(JSON.stringify({camposScriptJson:'{"camposScript":[]}',content:'output',commands:[],summary:'summary'}));
                """,new UTF8Encoding(false));
            var usage=new Recorder();
            var service=new CursorVoiceLaudoService(Options.Create(new CursorOptions {ApiKey="MOCK_ONLY",RepoRoot=directory.FullName}),
                Options.Create(new VoiceOptions {VoiceBridgeScriptPath=script}),NullLogger<CursorVoiceLaudoService>.Instance,usage);
            var session=new ConversorHtml.Domain.Models.VoiceSession();
            switch(command)
            {
                case "chat":await service.ChatAsync(new {},default);break;
                case "mrd":await service.ProposeMrdAsync(new {},default);break;
                case "structure":await service.PlanStructureAsync(new {},new {},"mock");break;
                case "bootstrap":using(var image=new MemoryStream([1,2,3])) await service.BootstrapFromImageAsync(image,"mock.png");break;
                case "apply":await service.ApplyUtteranceAsync(session,"mock");break;
                case "export":await service.ExportAsync(session,ConversorHtml.Domain.Enums.ConversionOutputFormat.ModoTexto);break;
            }
            var e=Assert.Single(usage.Events);Assert.Equal("voz-"+command,e.Operation);Assert.Equal(9L,e.TotalTokens);
            Assert.Equal("actual-composer",e.Model);Assert.Equal("run-mock",e.ProviderResponseId);Assert.Null(e.ActualCost);
        }
        finally {directory.Delete(true);}
    }

    [Theory]
    [InlineData("{\"chargedCents\":12.3456789012}", "0.123456789012", "USD")]
    [InlineData("{\"actualCost\":0.123456789012,\"currency\":\"USD\"}", "0.123456789012", "USD")]
    [InlineData("{\"usage\":{\"cost_usd\":0.000000000001}}", "0.000000000001", "USD")]
    [InlineData("{\"actualCost\":1}", null, null)]
    [InlineData("{\"actualCost\":0.1234567890123,\"currency\":\"USD\"}", null, null)]
    public async Task ExplicitDenominatedCostsPreservePrecisionAndInvalidMetadataDoesNotDropEvent(string json,string? amount,string? currency)
    {
        var usage=new Recorder();using var doc=JsonDocument.Parse(json);
        await new AiProviderAttempt(usage,"studio","cursor","realtime",new string('a',121)).CompleteAsync(AiUsageOutcome.Failed,doc.RootElement,snakeCase:true,reportedModel:"https://private");
        var e=Assert.Single(usage.Events);
        Assert.Equal(amount is null?(decimal?)null:decimal.Parse(amount,System.Globalization.CultureInfo.InvariantCulture),e.ActualCost);
        Assert.Equal(currency,e.Currency);Assert.Null(e.RequestedModel);Assert.Null(e.Model);
        Assert.True(MdwConteudos.Api.Modules.IaConsumo.IaConsumptionValidation.Valid(e));
    }

    [Theory]
    [InlineData(false)] [InlineData(true)]
    public async Task ImageConversionAndAnalysisReadActualBridgeMetadata(bool analysis)
    {
        var directory=Directory.CreateTempSubdirectory("usage-fake-convert-");
        try
        {
            Directory.CreateDirectory(Path.Combine(directory.FullName,"node_modules","@cursor","sdk"));
            var script=Path.Combine(directory.FullName,"fake.mjs");
            await File.WriteAllTextAsync(script,"""
                process.stderr.write('AI_USAGE_STARTED\nAI_USAGE:{"outcome":"Succeeded","inputTokens":4,"outputTokens":1,"totalTokens":5}\n');
                process.stdout.write(JSON.stringify({html:'<div class="containerHtml"></div>',measures:[]}));
                """,new UTF8Encoding(false));
            var usage=new Recorder();var service=new CursorComposerImageToHtmlConverter(
                Options.Create(new CursorOptions {ApiKey="MOCK_ONLY",BridgeScriptPath=script,RepoRoot=directory.FullName}),
                NullLogger<CursorComposerImageToHtmlConverter>.Instance,usage);
            using var image=new MemoryStream([1,2,3]);
            if(analysis) await service.AnalyzeAsync(image,"mock.png");
            else await service.ConvertAsync(image,"mock.png",ConversorHtml.Domain.Enums.ConversionOutputFormat.Html);
            var e=Assert.Single(usage.Events);Assert.Equal(5L,e.TotalTokens);Assert.Null(e.Model);Assert.Null(e.ActualCost);
            Assert.Equal(analysis?"conversao-analysis":"conversao-html",e.Operation);
        }
        finally {directory.Delete(true);}
    }

    private sealed class HostEnvironment : Microsoft.AspNetCore.Hosting.IWebHostEnvironment
    {
        public string EnvironmentName {get;set;}="Development";
        public string ApplicationName {get;set;}="MockProvider";
        public string ContentRootPath {get;set;}="";
        public string WebRootPath {get;set;}="";
        public Microsoft.Extensions.FileProviders.IFileProvider ContentRootFileProvider {get;set;}=new Microsoft.Extensions.FileProviders.NullFileProvider();
        public Microsoft.Extensions.FileProviders.IFileProvider WebRootFileProvider {get;set;}=new Microsoft.Extensions.FileProviders.NullFileProvider();
    }
    [Theory]
    [InlineData(false, false)] [InlineData(true, false)] [InlineData(false, true)] [InlineData(true, true)]
    public async Task QuoteFailureAndCancellationStillRecordOneAttempt(bool cancel, bool classification)
    {
        var directory=Directory.CreateTempSubdirectory("usage-fake-quote-");
        try
        {
            var script=Path.Combine(directory.FullName,"fake.mjs");
            await File.WriteAllTextAsync(script,"""
                import {writeFileSync} from 'node:fs';
                process.stdin.resume();
                process.stderr.write('AI_USAGE_STARTED\n');
                writeFileSync(new URL('./started',import.meta.url),'1');
                """ + (cancel ? "setInterval(()=>{},100);" : "process.stderr.write('AI_USAGE:{\"outcome\":\"Failed\",\"inputTokens\":6,\"chargedCents\":0.123456789,\"currency\":\"USD\"}\\n');process.exitCode=1;"),new UTF8Encoding(false));
            var usage=new Recorder();var service=new MdwConteudos.Api.Modules.Orcamentos.CursorQuoteAiProvider(
                Options.Create(new MdwConteudos.Api.Modules.Orcamentos.OrcamentoAiOptions {Enabled=true,BridgePath=script}),
                Options.Create(new CursorOptions {ApiKey="MOCK_ONLY"}),new HostEnvironment {ContentRootPath=directory.FullName},usage);
            using var cts=new CancellationTokenSource();
            var phase = classification ? "classificacao" : "analise";
            var task=service.Analyze(new MdwConteudos.Api.Modules.Orcamentos.QuoteAiInput("mock","mock","",[],[]) { Phase = phase },cts.Token);
            if(cancel)
            {
                using var ready=new CancellationTokenSource(TimeSpan.FromSeconds(5));
                while(!File.Exists(Path.Combine(directory.FullName,"started"))) await Task.Delay(10,ready.Token);
                cts.Cancel();
            }
            await Assert.ThrowsAnyAsync<Exception>(()=>task);
            var e=Assert.Single(usage.Events);Assert.Equal("orcamentos",e.Module);Assert.Equal(phase,e.Operation);
            Assert.Equal(cancel?AiUsageOutcome.Cancelled:AiUsageOutcome.Failed,e.Outcome);
            Assert.Equal(cancel?null:6L,e.InputTokens);Assert.Equal(cancel?null:0.00123456789m,e.ActualCost);
        }
        finally {directory.Delete(true);}
    }
    [Fact]
    public async Task InterruptedBillingKeepsReturnedTokensAndFinalBillingTakesPrecedence()
    {
        var usage=new Recorder();
        const string snapshot="AI_USAGE_STARTED\nAI_USAGE_RESULT:{\"outcome\":\"Succeeded\",\"inputTokens\":8}\n";
        await new AiProviderAttempt(usage,"studio","cursor","convert",null).CompleteBridgeAsync(snapshot,AiUsageOutcome.Cancelled);
        var first=Assert.Single(usage.Events);Assert.Equal(8L,first.InputTokens);Assert.Equal(AiUsageOutcome.Succeeded,first.Outcome);
        await new AiProviderAttempt(usage,"studio","cursor","convert",null).CompleteBridgeAsync(snapshot+"AI_USAGE:{\"outcome\":\"Succeeded\",\"inputTokens\":8,\"chargedCents\":12.3456789012}\n",AiUsageOutcome.Failed);
        Assert.Equal(2,usage.Events.Count);Assert.Equal(0.123456789012m,usage.Events.Last().ActualCost);
    }

}
