using System.Net;
using System.Net.Http.Json;
using System.Reflection;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MdwConteudos.Api.Configuration;
using MdwConteudos.Api.Modules.ApiPublica;
using MdwConteudos.Api.Modules.Permissions;

namespace ConversorHtml.Tests;

public sealed class ApiBancoFrasesAuthTests
{
    [Fact]
    public async Task Actual_routes_require_partner_jwt_and_accept_the_token_endpoint_result()
    {
        var options = new ApiPartnerOptions { JwtSecret = "isolated-phrases-test-key", JwtPassword = "isolated-phrases-test-password" };
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            EnvironmentName = "Testing", ContentRootPath = Path.GetTempPath(),
            ApplicationName = typeof(ApiPublicaController).Assembly.GetName().Name
        });
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddControllers().AddApplicationPart(typeof(ApiPublicaController).Assembly);
        builder.Services.AddSingleton(Options.Create(options));
        builder.Services.AddSingleton<IApiPublicaService>(new ApiPublicaService(new ApiV1NoDatabase(), Options.Create(options), null!));
        await using var app = builder.Build();
        app.UseMiddleware<ApiPartnerJwtMiddleware>();
        app.MapControllers();
        await app.StartAsync();
        try
        {
            using var http = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
            using var authResponse = await http.PostAsJsonAsync("/apiconteudos/v1/token", new { senha = options.JwtPassword });
            Assert.Equal(HttpStatusCode.OK, authResponse.StatusCode);
            var auth = await authResponse.Content.ReadFromJsonAsync<JsonElement>();
            var token = auth.GetProperty("token").GetString();
            foreach (var prefix in new[] { "/apiconteudos/v1", "/api/v1" })
            foreach (var path in new[] { "/grupos-frases?page=0", "/grupos-frases/0", "/frases?page=0", "/frases/0" })
            {
                foreach (var credential in new[] { null, "invalid", token })
                {
                    using var request = new HttpRequestMessage(HttpMethod.Get, prefix + path);
                    if (credential is not null) request.Headers.Authorization = new("Bearer", credential);
                    using var response = await http.SendAsync(request);
                    Assert.Equal(credential == token ? HttpStatusCode.BadRequest : HttpStatusCode.Unauthorized, response.StatusCode);
                    var body = await response.Content.ReadFromJsonAsync<JsonElement>();
                    Assert.False(body.GetProperty("success").GetBoolean());
                }
            }
        }
        finally { await app.StopAsync(); }
    }

    [Theory]
    [InlineData("/api/v1/grupos-frases")]
    [InlineData("/api/v1/grupos-frases/1")]
    [InlineData("/api/v1/frases")]
    [InlineData("/api/v1/frases/1")]
    public async Task Web_alias_checks_contents_read_permission(string path)
    {
        var permission = DispatchProxy.Create<IPermissionService, AvaliacaoAuthTests.PermissionProxy>();
        var proxy = (AvaliacaoAuthTests.PermissionProxy)permission;
        using var services = new ServiceCollection().AddSingleton(permission).BuildServiceProvider();
        foreach (var allowed in new[] { false, true })
        {
            proxy.Allow = allowed;
            var context = new DefaultHttpContext { RequestServices = services };
            context.User = new ClaimsPrincipal(new ClaimsIdentity([
                new Claim(ClaimTypes.NameIdentifier, "1"), new Claim(ClaimTypes.Role, "usuario")], "isolated-test"));
            context.Request.Path = path;
            context.Request.Method = "GET";
            context.Response.Body = new MemoryStream();
            var reached = false;
            await new ApiPartnerJwtMiddleware(_ => { reached = true; return Task.CompletedTask; }, Options.Create(new ApiPartnerOptions())).InvokeAsync(context);
            Assert.Equal(allowed, reached);
            Assert.Equal(allowed ? 200 : 403, context.Response.StatusCode);
            Assert.Equal(PermissionDomains.Conteudos, proxy.Domain);
            Assert.Equal(PermissionActions.Visualizar, proxy.Action);
        }
    }
}
