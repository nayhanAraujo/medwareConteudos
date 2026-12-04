using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Encodings.Web;
using System.Text.Json;
using Dapper;
using FirebirdSql.Data.FirebirdClient;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MdwConteudos.Api.Infrastructure;
using MdwConteudos.Api.Modules.Auditoria;
using MdwConteudos.Api.Modules.ExportarBanco;
using MdwConteudos.Api.Modules.Permissions;
using MdwConteudos.Exportacao;

namespace ConversorHtml.Tests;

public sealed class ExportacaoConectorHttpTests
{
    [FirebirdPublicationFact]
    public async Task PaginaPodeSolicitarExportacaoEReceberZipDoConectorPorHttp()
    {
        var path = Path.Combine(Path.GetTempPath(), $"exportacao-http-{Guid.NewGuid():N}");
        Directory.CreateDirectory(path);
        var cs = new FbConnectionStringBuilder
        {
            Database = Path.Combine(path, "portal.fdb"), ServerType = FbServerType.Embedded,
            ClientLibrary = Environment.GetEnvironmentVariable("PUBLICACAO_TEST_FBCLIENT"),
            UserID = "SYSDBA", Password = "masterkey", Charset = "UTF8", Pooling = false
        }.ConnectionString;
        FbConnection.CreateDatabase(cs, overwrite: false);
        try
        {
            var db = new Factory(cs);
            await using (var c = await db.OpenConnectionAsync())
            {
                await c.ExecuteAsync("CREATE TABLE CLIENTES (CODCLIENTE INTEGER PRIMARY KEY,NOME VARCHAR(100),STATUS INTEGER)");
                await c.ExecuteAsync("CREATE TABLE USUARIO (CODUSUARIO INTEGER PRIMARY KEY,NOME VARCHAR(100),STATUS INTEGER,PERFIL VARCHAR(20))");
                await c.ExecuteAsync("INSERT INTO CLIENTES VALUES (1,'Cliente piloto',1)");
                await c.ExecuteAsync("INSERT INTO USUARIO VALUES (1,'Operador A',-1,'admin')");
                await c.ExecuteAsync("INSERT INTO USUARIO VALUES (2,'Operador B',-1,'admin')");
            }
            await ExportacaoSchema.MigrateAsync(db, default);
            var permissions = new PermissionService(db);
            await permissions.EnsureSchemaAsync();

            var options = new WebApplicationOptions { EnvironmentName = "Development" };
            var builder = WebApplication.CreateBuilder(options);
            builder.Logging.ClearProviders();
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            builder.Configuration["Exportacao:Conector:Habilitado"] = "true";
            builder.Configuration["Exportacao:Conector:Diretorio"] = Path.Combine(path, "artefatos");
            builder.Configuration["Exportacao:Direto:Habilitado"] = "true";
            builder.Configuration["Exportacao:Direto:Fontes:0:Host"] = "localhost";
            builder.Configuration["Exportacao:Direto:Fontes:0:Banco"] = "CLINICO";
            builder.Configuration["Exportacao:Direto:Fontes:0:Usuario"] = "LEITOR_FIXTURE";
            builder.Configuration["Exportacao:Direto:Fontes:0:Senha"] = "segredo_fixture";
            builder.Services.AddSingleton<IFirebirdConnectionFactory>(db);
            builder.Services.AddSingleton<IPermissionService>(permissions);
            builder.Services.AddSingleton(TimeProvider.System);
            builder.Services.AddScoped<AuditWriter>();
            builder.Services.AddExportarBancoModule();
            builder.Services.AddSingleton<IExportarBancoService, ExportadorFixture>();
            builder.Services.AddAuthentication("teste").AddScheme<AuthenticationSchemeOptions, Auth>("teste", _ => {});
            builder.Services.AddAuthorization();
            builder.Services.AddControllers().AddApplicationPart(typeof(ExportacaoAgenteController).Assembly);
            await using var app = builder.Build();
            // Emulates the trusted production proxy after TLS termination on the ephemeral test listener.
            app.Use((context, next) =>
            {
                if (context.Request.Headers["X-Fixture-Https"] == "1") context.Request.Scheme = "https";
                return next(context);
            });
            app.UseAuthentication();
            app.UseAuthorization();
            app.MapControllers();
            await app.StartAsync();
            var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
            using var web = new HttpClient { BaseAddress = new Uri(address) };
            using var agente = new HttpClient { BaseAddress = new Uri(address) };
            const string webBase = "api/web/exportar-banco";
            const string conector = webBase + "/conector";
            const string agentBase = "api/conector-exportacao/v1";
            using var blockedPlain = await agente.PostAsJsonAsync($"{agentBase}/ativar", new AtivacaoConector(new string('A', 64)));
            Assert.Equal(HttpStatusCode.NotFound, blockedPlain.StatusCode);
            using var unauth = await web.GetAsync(conector + "/fontes");
            Assert.Equal(HttpStatusCode.Unauthorized, unauth.StatusCode);
            web.DefaultRequestHeaders.Add("X-Fixture-Usuario", "1");
            var fonte = await Data(await web.PostAsJsonAsync(conector + "/admin/fontes", new { cliente = 1, nome = "Banco piloto" }));
            var id = fonte.GetProperty("id").GetInt64();
            using var vinculo = await web.PutAsync(conector + "/admin/clientes/1/usuarios/1", null);
            Assert.Equal(HttpStatusCode.NoContent, vinculo.StatusCode);
            agente.DefaultRequestHeaders.Add("X-Fixture-Https", "1");
            using var ativar = await agente.PostAsJsonAsync($"{agentBase}/ativar", new AtivacaoConector(fonte.GetProperty("codigo").GetString()!));
            ativar.EnsureSuccessStatusCode();
            var cred = (await ativar.Content.ReadFromJsonAsync<CredencialConector>())!;
            agente.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Conector", cred.Token);

            var catalogo = await Data(await web.PostAsJsonAsync(conector + $"/fontes/{id}/pedidos", new PedidoExportacao("catalogo")));
            var catalogoId = catalogo.GetProperty("id").GetInt64();
            var primeira = await Reservar(agente, agentBase);
            Assert.Equal(catalogoId, primeira.Id);
            using var catalogoResult = await agente.PutAsJsonAsync($"{agentBase}/pedidos/{primeira.Id}/catalogo",
                new CatalogoConector(primeira.Reserva, new("", [new("MEDICO")], false, [])));
            Assert.Equal(HttpStatusCode.NoContent, catalogoResult.StatusCode);
            Assert.Equal("concluido", (await Data(await web.GetAsync($"{conector}/pedidos/{catalogoId}"))).GetProperty("estado").GetString());

            var pedido = new PedidoExportacao("exportacao", ["MEDICO"], "csv", "geral");
            var exportacao = await Data(await web.PostAsJsonAsync(conector + $"/fontes/{id}/pedidos", pedido));
            var pedidoId = exportacao.GetProperty("id").GetInt64();
            var tarefa = await Reservar(agente, agentBase);
            using var buffer = new MemoryStream();
            await ExportacaoPacote.CriarAsync(new ExportadorFixture(), new("localhost", 3050, "CLINICO"),
                new HashSet<string> { "MEDICO" }, tarefa.Pedido, buffer, _ => {}, default);
            var bytes = buffer.ToArray();
            using var upload = new HttpRequestMessage(HttpMethod.Put, $"{agentBase}/pedidos/{pedidoId}/arquivo");
            upload.Headers.Add("X-Exportacao-Reserva", tarefa.Reserva);
            upload.Headers.Add("X-Exportacao-Sha256", Convert.ToHexString(SHA256.HashData(bytes)));
            upload.Content = new ByteArrayContent(bytes);
            upload.Content.Headers.ContentType = new MediaTypeHeaderValue("application/zip");
            using var uploaded = await agente.SendAsync(upload);
            Assert.Equal(HttpStatusCode.NoContent, uploaded.StatusCode);

            using var intruso = new HttpClient { BaseAddress = new Uri(address) };
            intruso.DefaultRequestHeaders.Add("X-Fixture-Usuario", "2");
            using var negado = await intruso.GetAsync($"{conector}/pedidos/{pedidoId}/arquivo");
            Assert.Equal(HttpStatusCode.NotFound, negado.StatusCode);
            using var download = await web.GetAsync($"{conector}/pedidos/{pedidoId}/arquivo");
            Assert.Equal(HttpStatusCode.OK, download.StatusCode);
            Assert.True(download.Headers.CacheControl?.NoStore);
            using var zip = new ZipArchive(await download.Content.ReadAsStreamAsync());
            Assert.Equal("MEDICO.csv", Assert.Single(zip.Entries).FullName);

            var direto = await Data(await web.GetAsync(webBase + "/direto/fontes"));
            Assert.DoesNotContain("segredo_fixture", direto.GetRawText());
            using var remoto = await web.PostAsJsonAsync(webBase + "/catalogo", new ExportarBancoConnectionRequest("192.168.1.99", 3050, "CLINICO"));
            Assert.Equal(HttpStatusCode.BadRequest, remoto.StatusCode);
            var local = await Data(await web.PostAsJsonAsync(webBase + "/catalogo", new ExportarBancoConnectionRequest("localhost", 3050, "CLINICO", "outro", "outra")));
            Assert.Contains("MEDICO", local.GetRawText());
        }
        finally
        {
            FbConnection.DropDatabase(cs);
            Directory.Delete(path, recursive: true);
        }
    }

    private static async Task<JsonElement> Data(HttpResponseMessage response)
    {
        using (response)
        {
            response.EnsureSuccessStatusCode();
            var json = await response.Content.ReadFromJsonAsync<JsonElement>();
            return json.GetProperty("data").Clone();
        }
    }

    private static async Task<TrabalhoExportacao> Reservar(HttpClient agente, string prefixo)
    {
        using var resposta = await agente.PostAsync(prefixo + "/reservar", null);
        resposta.EnsureSuccessStatusCode();
        return (await resposta.Content.ReadFromJsonAsync<TrabalhoExportacao>())!;
    }

    private sealed class Auth(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var usuario = Request.Headers["X-Fixture-Usuario"].ToString();
            if (usuario is not ("1" or "2")) return Task.FromResult(AuthenticateResult.NoResult());
            var claims = new[] { new Claim(ClaimTypes.NameIdentifier, usuario), new Claim(ClaimTypes.Role, "admin") };
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(
                new ClaimsPrincipal(new ClaimsIdentity(claims, Scheme.Name)), Scheme.Name)));
        }
    }

    private sealed class Factory(string cs) : IFirebirdConnectionFactory
    {
        public async Task<FbConnection> OpenConnectionAsync(CancellationToken ct = default)
        {
            var c = new FbConnection(cs);
            await c.OpenAsync(ct);
            return c;
        }
    }

    private sealed class ExportadorFixture : IExportarBancoService
    {
        public Task<ExportarBancoCatalogoResult> ListarCatalogoAsync(ExportarBancoConnectionRequest request, CancellationToken ct)
        {
            Assert.Equal("127.0.0.1", request.Host);
            Assert.Equal("LEITOR_FIXTURE", request.User);
            return Task.FromResult(new ExportarBancoCatalogoResult("", [new("MEDICO")], false, []));
        }

        public async Task ExportarTabelaAsync(ExportarBancoTabelaRequest request, Stream output,
            Action<string, string> onReady, CancellationToken ct)
            => await output.WriteAsync("CODMEDICO\r\n1\r\n"u8.ToArray(), ct);
    }
}
