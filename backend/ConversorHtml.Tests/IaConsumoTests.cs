using System.Net;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using ConversorHtml.Application.Configuration;
using Dapper;
using FirebirdSql.Data.FirebirdClient;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using MdwConteudos.Api.Infrastructure;
using MdwConteudos.Api.Modules.Auditoria;
using MdwConteudos.Api.Modules.IaConsumo;
using MdwConteudos.Api.Modules.Orcamentos;
using MdwConteudos.Api.Modules.RealtimeVoice;

namespace ConversorHtml.Tests;

public sealed class IaConsumoTests
{
    [Fact]
    public void DefaultPeriodIsThirtyBrasiliaCalendarDaysAndDstIsSupported()
    {
        var period = IaDates.Resolve(new(), DateTimeOffset.Parse("2026-12-14T01:00:00Z"));
        Assert.Equal(new DateOnly(2026, 12, 13), period.To);
        Assert.Equal(new DateOnly(2026, 11, 14), period.From);
        Assert.Equal(DateTime.Parse("2026-12-14T03:00:00Z").ToUniversalTime(), period.EndUtc);
        var dst = IaDates.Resolve(new() { From = new(2018, 11, 4), To = new(2018, 11, 4) }, DateTimeOffset.UtcNow);
        Assert.Equal(23, (dst.EndUtc - dst.StartUtc).TotalHours);
        Assert.Throws<ArgumentException>(() => IaDates.Resolve(new() { From = new(2025, 1, 1), To = new(2026, 1, 2) }, DateTimeOffset.UtcNow));
        Assert.Throws<ArgumentException>(() => IaDates.Resolve(new() { From = new(2026, 2, 1), To = new(2026, 1, 1) }, DateTimeOffset.UtcNow));
    }

    internal static IaInventory Inventory(IConfiguration? config = null) => new(config ?? new ConfigurationBuilder().Build(),
        Options.Create(new CursorOptions { ApiKey = "secret-cursor-sentinel", Model = "current-model" }),
        Options.Create(new VoiceOptions { OpenAiApiKey = "secret-openai-sentinel" }),
        Options.Create(new RealtimeVoiceOptions { ApiKey = "secret-xai-sentinel", Enabled = true }),
        Options.Create(new OrcamentoAiOptions { Enabled = true, Model = "quote-model" }),
        Options.Create(new AzureOpenAIOptions { ApiKey = "secret-azure-sentinel", Endpoint = "https://private-endpoint", Deployment = "deployment" }));

    [Fact]
    public void InventoryReflectsProviderResolutionAndDoesNotExposeCredentials()
    {
        var items = Inventory().Read();
        Assert.Equal("cursor", items.Single(x => x.Id == "studio-conversao").Provider);
        Assert.Equal("openai", items.Single(x => x.Id == "studio-transcricao").Provider);
        Assert.Equal("quote-model", items.Single(x => x.Id == "orcamentos").Model);
        Assert.Equal("nao_implementado", items.Single(x => x.Provider == "azure_openai").Status);
        Assert.All(items, x => { Assert.Equal(x.UsageHistory == "chamadas" ? "conforme_provedor" : "nao_registrados", x.Tokens); Assert.Equal(x.Tokens, x.Costs); });
        var json = JsonSerializer.Serialize(items);
        Assert.DoesNotContain("secret-", json); Assert.DoesNotContain("private-endpoint", json);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Conversion:Provider"] = "Mock", ["Voice:Provider"] = "Mock", ["Voice:TranscriptionProvider"] = "Browser" }).Build();
        var simulated = Inventory(config).Read();
        Assert.Equal("mock", simulated.Single(x => x.Id == "studio-conversao").Provider);
        Assert.Equal("mock", simulated.Single(x => x.Id == "studio-voz").Provider);
        Assert.Equal("navegador", simulated.Single(x => x.Id == "studio-transcricao").Provider);
    }

    [FirebirdPublicationFact]
    public async Task TemporaryDatabaseAggregatesBoundariesDurationsFailuresAndAdminHttpAccess()
    {
        var cs = new FbConnectionStringBuilder { Database = Path.Combine(Path.GetTempPath(), $"ia-consumo-{Guid.NewGuid():N}.fdb"),
            ServerType = FbServerType.Embedded, ClientLibrary = Environment.GetEnvironmentVariable("PUBLICACAO_TEST_FBCLIENT"),
            UserID = "SYSDBA", Password = "masterkey", Charset = "UTF8", Pooling = false }.ToString();
        FbConnection.CreateDatabase(cs);
        var spool = Path.Combine(Path.GetTempPath(), "ia-http-spool-" + Guid.NewGuid().ToString("N"));
        try
        {
            var factory = new Factory(cs);
            var reader = new IaUsageReader(factory, TimeProvider.System, NullLogger<IaUsageReader>.Instance);
            var query = new IaUsageQuery { From = new(2026, 12, 1), To = new(2026, 12, 1) };
            Assert.Equal("ausente", (await reader.Read(query, default)).SourceStatus);
            var unavailable = await reader.Read(new() { Module = "studio" }, default);
            Assert.Equal("indisponivel", unavailable.SourceStatus); Assert.Null(unavailable.Summary);
            await using var connection = await factory.OpenConnectionAsync();
            await connection.ExecuteAsync("CREATE TABLE ORCAMENTOANALISE(CODORCAMENTOANALISE INTEGER NOT NULL, MODELO VARCHAR(80) NOT NULL, ETAPA VARCHAR(20) NOT NULL, STATUS VARCHAR(20) NOT NULL, DTHRCRIACAO TIMESTAMP NOT NULL, DTHRINICIO TIMESTAMP, DTHRFIM TIMESTAMP, CONSTRAINT PK_ORCAMENTOANALISE PRIMARY KEY(CODORCAMENTOANALISE))");
            var empty = await reader.Read(query, default);
            Assert.Equal("disponivel", empty.SourceStatus); Assert.Equal(0L, empty.Summary!.Total); Assert.Null(empty.Summary.AverageProcessingSeconds);
            for (var i = 0; i < 9; i++)
            {
                var state = new[] { "concluida", "aplicada", "erro", "executando", "pendente", "cancelada", "concluida", "concluida", "concluida" }[i];
                var created = new DateTime(2026, 12, 1, 3, 0, 0);
                if (i == 7) created = created.AddTicks(-TimeSpan.TicksPerSecond); // previous Brasilia day
                if (i == 8) created = created.AddDays(1); // exclusive boundary
                var start = created; DateTime? end = created.AddSeconds(i == 1 ? 20 : 10);
                if (i == 6) end = created.AddSeconds(-1); // invalid duration
                await connection.ExecuteAsync("INSERT INTO ORCAMENTOANALISE VALUES(@id,@model,@phase,@state,@created,@start,@end)",
                    new { id = i + 1, model = i == 1 ? "old-model" : "new-model", phase = i == 1 ? "classificacao" : "analise", state, created, start, end });
            }
            var result = await reader.Read(query, default);
            Assert.Equal("disponivel", result.SourceStatus); Assert.Equal(7L, result.Summary!.Total);
            Assert.Equal(2L, result.Summary.TimedAnalyses); Assert.Equal(15d, result.Summary.AverageProcessingSeconds);
            Assert.Equal(2L, result.Summary.Statuses["concluida"]);
            Assert.Equal(7L, Assert.Single(result.Days).Total); Assert.Equal(2, result.Groups.Length); Assert.Equal(2, result.Models.Length);
            var filtered = await reader.Read(new() { From = query.From, To = query.To, Model = "old-model" }, default);
            Assert.Equal(1L, filtered.Summary!.Total); Assert.Equal(20d, filtered.Summary.AverageProcessingSeconds);
            Assert.Equal(2, filtered.Models.Length); // selector retains all period models
            Assert.Null((await reader.Read(new() { Provider = "xai" }, default)).Summary);
            await Assert.ThrowsAsync<ArgumentException>(() => reader.Read(new() { Provider = "unrecognized" }, default));
            await connection.ExecuteAsync("CREATE TABLE USUARIO(CODUSUARIO INTEGER NOT NULL, STATUS SMALLINT NOT NULL, PERFIL VARCHAR(20) NOT NULL, CONSTRAINT PK_USUARIO PRIMARY KEY(CODUSUARIO))");
            await connection.ExecuteAsync("INSERT INTO USUARIO VALUES(1,-1,'admin')");
            await connection.ExecuteAsync("INSERT INTO USUARIO VALUES(2,-1,'usuario')");
            await connection.ExecuteAsync("INSERT INTO USUARIO VALUES(3,0,'admin')");
            var builder = WebApplication.CreateBuilder(); builder.Logging.ClearProviders(); builder.WebHost.UseUrls("http://127.0.0.1:0");
            builder.Services.AddSingleton<IFirebirdConnectionFactory>(factory).AddSingleton(TimeProvider.System).AddSingleton(Inventory());
            builder.Services.AddScoped<IaUsageReader>(); builder.Services.AddScoped<ActiveAuditAdminFilter>();
            builder.Services.AddIaConsumption(spool);
            builder.Services.AddSingleton<IIaCredentialProbe, FakeCredentialProbe>();
            builder.Services.AddSingleton<IaCredentialTestGate>(); builder.Services.AddScoped<IaCredentialTests>();
            builder.Services.AddSingleton(Options.Create(new CursorOptions { ApiKey = "http-secret-sentinel" }));
            builder.Services.AddSingleton(Options.Create(new VoiceOptions())); builder.Services.AddSingleton(Options.Create(new RealtimeVoiceOptions()));
            builder.Services.AddAuthentication("IaTest").AddScheme<AuthenticationSchemeOptions, TestAuthentication>("IaTest", _ => { });
            builder.Services.AddAuthorization(); builder.Services.AddControllers().AddApplicationPart(typeof(IaController).Assembly);
            await using var app = builder.Build(); app.UseRouting(); app.UseAuthentication(); app.UseAuthorization(); app.MapControllers(); await app.StartAsync();
            try
            {
                using var client = new HttpClient { BaseAddress = new(app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single()) };
                foreach (var endpoint in new[] { "integracoes", "consumo", "chamadas" })
                {
                    var path = $"/api/web/ia/{endpoint}";
                    Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(path)).StatusCode);
                    foreach (var id in new[] { "2", "3", "999" })
                    {
                        client.DefaultRequestHeaders.Remove("X-Test-User"); client.DefaultRequestHeaders.Add("X-Test-User", id);
                        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync(path)).StatusCode);
                    }
                    client.DefaultRequestHeaders.Remove("X-Test-User"); client.DefaultRequestHeaders.Add("X-Test-User", "1");
                    var response = await client.GetAsync(path); Assert.Equal(HttpStatusCode.OK, response.StatusCode); Assert.True(response.Headers.CacheControl!.NoStore);
                    var json = await response.Content.ReadAsStringAsync(); Assert.DoesNotContain("secret-", json); Assert.DoesNotContain("codusuario", json, StringComparison.OrdinalIgnoreCase);
                    client.DefaultRequestHeaders.Remove("X-Test-User");
                }
                Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsync("/api/web/ia/integracoes/studio-conversao/teste", null)).StatusCode);
                foreach (var id in new[] { "2", "3", "999" }) {
                    client.DefaultRequestHeaders.Remove("X-Test-User"); client.DefaultRequestHeaders.Add("X-Test-User", id);
                    Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsync("/api/web/ia/integracoes/studio-conversao/teste", null)).StatusCode);
                }
                client.DefaultRequestHeaders.Remove("X-Test-User");
                client.DefaultRequestHeaders.Add("X-Test-User", "1");
                var checkedKey = await client.PostAsync("/api/web/ia/integracoes/studio-conversao/teste", null);
                Assert.Equal(HttpStatusCode.OK, checkedKey.StatusCode); Assert.True(checkedKey.Headers.CacheControl!.NoStore);
                var checkedBody = await checkedKey.Content.ReadAsStringAsync(); Assert.Contains("validated", checkedBody); Assert.DoesNotContain("http-secret", checkedBody);
                Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/web/ia/chamadas?tests=invalid")).StatusCode);
                Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsync("/api/web/ia/integracoes/unknown/teste", null)).StatusCode);
                Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/web/ia/consumo?from=2025-01-01&to=2026-12-01")).StatusCode);
                await connection.ExecuteAsync("UPDATE USUARIO SET PERFIL='usuario' WHERE CODUSUARIO=1");
                Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/web/ia/integracoes")).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsync("/api/web/ia/integracoes/studio-conversao/teste", null)).StatusCode);
            }
            finally { await app.StopAsync(); }
            await connection.ExecuteAsync("ALTER TABLE ORCAMENTOANALISE DROP ETAPA");
            var failure = await reader.Read(query, default); Assert.Equal("erro", failure.SourceStatus); Assert.Null(failure.Summary);
        }
        finally { FbConnection.DropDatabase(cs); if (Directory.Exists(spool)) Directory.Delete(spool, true); }
    }
    private sealed class Factory(string cs) : IFirebirdConnectionFactory
    { public async Task<FbConnection> OpenConnectionAsync(CancellationToken ct = default) { var c = new FbConnection(cs); await c.OpenAsync(ct); return c; } }
    private sealed class FakeCredentialProbe : IIaCredentialProbe
    { public Task<IaProbeResult> Check(string provider, string key, string? model, CancellationToken ct) => Task.FromResult(new IaProbeResult("validated")); }
    private sealed class TestAuthentication(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!int.TryParse(Request.Headers["X-Test-User"], out var id)) return Task.FromResult(AuthenticateResult.NoResult());
            var user = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, id.ToString()), new Claim(ClaimTypes.Role, "admin")], Scheme.Name));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(user, Scheme.Name)));
        }
    }
}
