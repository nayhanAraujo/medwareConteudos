using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Dapper;
using FirebirdSql.Data.FirebirdClient;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using MdwConteudos.Api.Infrastructure;
using MdwConteudos.Api.Modules.ExportarBanco;
using MdwConteudos.Exportacao;

namespace ConversorHtml.Tests;

public sealed class ExportacaoConectorTests
{
    [FirebirdPublicationFact]
    public async Task MigracaoFilaEAutorizacaoFuncionamEmBancoIsolado()
    {
        var connectionString = new FbConnectionStringBuilder
        {
            Database = Path.Combine(Path.GetTempPath(), $"exportacao-test-{Guid.NewGuid():N}.fdb"),
            ServerType = FbServerType.Embedded,
            ClientLibrary = Environment.GetEnvironmentVariable("PUBLICACAO_TEST_FBCLIENT"),
            UserID = "SYSDBA", Password = "masterkey", Charset = "UTF8", Pooling = false
        }.ConnectionString;
        FbConnection.CreateDatabase(connectionString, overwrite: false);
        try
        {
            var db = new Factory(connectionString);
            await using (var c = await db.OpenConnectionAsync())
            {
                await c.ExecuteAsync("CREATE TABLE CLIENTES (CODCLIENTE INTEGER PRIMARY KEY,NOME VARCHAR(100),STATUS INTEGER)");
                await c.ExecuteAsync("CREATE TABLE USUARIO (CODUSUARIO INTEGER PRIMARY KEY,NOME VARCHAR(100),STATUS INTEGER)");
                await c.ExecuteAsync("INSERT INTO CLIENTES VALUES (1,'Cliente A',1)");
                await c.ExecuteAsync("INSERT INTO CLIENTES VALUES (2,'Cliente B',1)");
                await c.ExecuteAsync("INSERT INTO USUARIO VALUES (10,'Usuário A',-1)");
                await c.ExecuteAsync("INSERT INTO USUARIO VALUES (11,'Usuário B',-1)");
            }
            await ExportacaoSchema.MigrateAsync(db, default);
            var clock = new Relogio();
            var store = new ExportacaoStore(db, clock);
            var created = (await store.CriarFonteAsync(1, "Origem A", default))!.Value;
            var another = (await store.CriarFonteAsync(2, "Origem B", default))!.Value;
            var codigoRenovado = await store.RenovarAtivacaoAsync(created.Id, default);
            Assert.Null(await store.AtivarAsync(created.Codigo, default));
            var credencial = (await store.AtivarAsync(codigoRenovado!, default))!;
            Assert.Equal(created.Id, credencial.Conector);
            Assert.Null(await store.AtivarAsync(codigoRenovado!, default));
            Assert.Equal(created.Id, await store.AutorizarConectorAsync(credencial.Token, default));
            Assert.True(await store.VinculoAsync(1, 10, true, default));
            Assert.True(await store.VinculoAsync(1, 10, true, default));
            Assert.True(await store.VinculoAsync(2, 11, true, default));
            Assert.Null(await store.CriarPedidoAsync(created.Id, 11, new("catalogo"), default));
            Assert.Single(await store.FontesAsync(10, false, default));

            var catalogoId = (await store.CriarPedidoAsync(created.Id, 10, new("catalogo"), default))!.Value;
            Assert.Null(await store.ConsultarAsync(catalogoId, 11, default));
            Assert.Null(await store.ReservarAsync(another.Id, default));
            var catalogo = (await store.ReservarAsync(created.Id, default))!;
            Assert.Equal(catalogoId, catalogo.Id);
            Assert.Null(await store.ReservarAsync(created.Id, default));
            Assert.True(await store.FinalizarAsync(catalogo.Id, created.Id, catalogo.Reserva,
                null, new("", [new("MEDICO")], true, [new(1, "Médico")]), null, default));
            var consulta = (await store.ConsultarAsync(catalogoId, 10, default))!;
            Assert.Equal("concluido", consulta.Estado);
            Assert.Contains("MEDICO", consulta.CatalogoJson);

            var id = (await store.CriarPedidoAsync(created.Id, 10, new("exportacao", ["MEDICO"], "csv", "geral"), default))!.Value;
            var tentativa = (await store.ReservarAsync(created.Id, default))!;
            Assert.Equal(id, tentativa.Id);
            Assert.True(await store.ProgressoAsync(id, created.Id, new(tentativa.Reserva, 1), default));
            Assert.Contains("MEDICO", await store.PedidoReservadoAsync(id, created.Id, tentativa.Reserva, default));
            clock.Atual += TimeSpan.FromMinutes(3);
            var segunda = (await store.ReservarAsync(created.Id, default))!;
            Assert.Equal(id, segunda.Id);
            Assert.NotEqual(tentativa.Reserva, segunda.Reserva);
            Assert.False(await store.FinalizarAsync(id, created.Id, tentativa.Reserva, new string('A', 32), null, null, default));
            Assert.False(await store.CancelarAsync(id, 11, default));
            Assert.True(await store.CancelarAsync(id, 10, default));
            Assert.False(await store.ProgressoAsync(id, created.Id, new(segunda.Reserva, 1), default));
            Assert.Equal("cancelado", (await store.ConsultarAsync(id, 10, default))!.Estado);

            var expiravel = (await store.CriarPedidoAsync(created.Id, 10, new("exportacao", ["MEDICO"], "csv", "geral"), default))!.Value;
            var reserva = (await store.ReservarAsync(created.Id, default))!;
            Assert.True(await store.FinalizarAsync(expiravel, created.Id, reserva.Reserva, new string('A', 32), null, null, default));
            clock.Atual += TimeSpan.FromHours(1);
            await store.LimparAsync(default);
            var expirado = (await store.ConsultarAsync(expiravel, 10, default))!;
            Assert.Equal("expirado", expirado.Estado);
            Assert.Null(expirado.Arquivo);

            await ExportacaoSchema.MigrateAsync(db, default);
            Assert.Single(await store.FontesAsync(10, false, default));
            await store.RevogarAsync(created.Id, default);
            Assert.Null(await store.AutorizarConectorAsync(credencial.Token, default));
            Assert.Empty(await store.FontesAsync(10, false, default));
            await using var check = await db.OpenConnectionAsync();
            Assert.Equal(2, await check.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM CLIENTES"));
            Assert.Throws<FbException>(() => check.Execute("INSERT INTO CLIENTE_USUARIOEXPORTACAO VALUES (1,999)"));
        }
        finally { FbConnection.DropDatabase(connectionString); }
    }

    [Theory]
    [InlineData("csv")]
    [InlineData("json")]
    public async Task ZipExigeIntegridadeEContemSomenteArquivosSolicitados(string formato)
    {
        using var output = new MemoryStream();
        var selecionadas = new HashSet<string> { "MEDICO" };
        var connection = new ExportarBancoConnectionRequest("localhost", 3050, "CLINICO");
        var pedido = new PedidoExportacao("exportacao", ["MEDICO"], formato, "medico", 1);
        var service = new ExportadorTeste();
        var progresso = new List<int>();
        await ExportacaoPacote.CriarAsync(service, connection, selecionadas, pedido, output, progresso.Add, default);
        Assert.Equal([1], progresso);
        await Assert.ThrowsAsync<ExportarBancoValidationException>(() => ExportacaoPacote.CriarAsync(service, connection,
            new HashSet<string> { "AGENDA" }, pedido with { Tabelas = ["AGENDA"] }, new MemoryStream(), _ => { }, default));

        var root = Path.Combine(Path.GetTempPath(), $"exportacao-test-{Guid.NewGuid():N}");
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>
        {
            ["Exportacao:Conector:Diretorio"] = root
        }).Build();
        var files = new ExportacaoArquivos(config, new Ambiente());
        try
        {
            var serializado = JsonSerializer.Serialize(pedido, new JsonSerializerOptions(JsonSerializerDefaults.Web));
            output.Position = 0;
            await Assert.ThrowsAsync<InvalidDataException>(() => files.ReceberAsync(output, output.Length, new string('0', 64), serializado, default));
            Assert.Empty(Directory.EnumerateFiles(root));
            output.Position = 0;
            var chave = await files.ReceberAsync(output, output.Length, Convert.ToHexString(SHA256.HashData(output.ToArray())), serializado, default);
            await using var recebido = files.Abrir(chave);
            Assert.NotNull(recebido);
            using var zip = new ZipArchive(recebido, ZipArchiveMode.Read);
            var entry = Assert.Single(zip.Entries);
            Assert.Equal($"MEDICO.{formato}", entry.FullName);
            using var reader = new StreamReader(entry.Open());
            Assert.Equal(formato == "csv" ? "CODMEDICO\r\n1\r\n" : "[{\"CODMEDICO\":1}]", await reader.ReadToEndAsync());
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task PacoteInterrompeEscritaAoAtingirLimiteDescompactado()
    {
        using var output = new MemoryStream();
        await Assert.ThrowsAsync<ExportacaoLimiteException>(() => ExportacaoPacote.CriarAsync(
            new ExportadorTeste(grande: true), new("localhost", 3050, "CLINICO"), new HashSet<string> { "MEDICO" },
            new("exportacao", ["MEDICO"], "csv", "geral"), output, _ => Assert.Fail("Tabela incompleta."), default));
    }

    private sealed class ExportadorTeste(bool grande = false) : IExportarBancoService
    {
        public Task<ExportarBancoCatalogoResult> ListarCatalogoAsync(ExportarBancoConnectionRequest request, CancellationToken ct)
            => throw new NotSupportedException();

        public async Task ExportarTabelaAsync(ExportarBancoTabelaRequest request, Stream output,
            Action<string, string> onReady, CancellationToken ct)
        {
            if (grande)
            {
                var buffer = new byte[1024 * 1024];
                for (var i = 0; i <= 100; i++) await output.WriteAsync(buffer, ct);
                return;
            }
            var text = request.Formato == "csv" ? "CODMEDICO\r\n1\r\n" : "[{\"CODMEDICO\":1}]";
            await output.WriteAsync(Encoding.UTF8.GetBytes(text), ct);
        }
    }

    private sealed class Factory(string connectionString) : IFirebirdConnectionFactory
    {
        public async Task<FbConnection> OpenConnectionAsync(CancellationToken ct = default)
        {
            var c = new FbConnection(connectionString);
            await c.OpenAsync(ct);
            return c;
        }
    }

    private sealed class Relogio : TimeProvider
    {
        public DateTimeOffset Atual { get; set; } = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Atual;
    }

    private sealed class Ambiente : IWebHostEnvironment
    {
        public string ApplicationName { get; set; } = "Teste";
        public string EnvironmentName { get; set; } = "Development";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public string WebRootPath { get; set; } = "";
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
    }
}
