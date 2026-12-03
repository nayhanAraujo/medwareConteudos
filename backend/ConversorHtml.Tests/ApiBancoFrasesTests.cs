using System.Text;
using System.Text.Json;
using Dapper;
using FirebirdSql.Data.FirebirdClient;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using MdwConteudos.Api.Configuration;
using MdwConteudos.Api.Infrastructure;
using MdwConteudos.Api.Modules.ApiPublica;

namespace ConversorHtml.Tests;

public sealed class ApiBancoFrasesTests
{
    [Theory]
    [InlineData(0, 30, null, null, null)]
    [InlineData(-1, 30, null, null, null)]
    [InlineData(1, 0, null, null, null)]
    [InlineData(1, 201, null, null, null)]
    [InlineData(1, 30, 2, null, null)]
    [InlineData(1, 30, -1, null, null)]
    [InlineData(1, 30, null, -1, null)]
    [InlineData(1, 30, null, null, 0)]
    public async Task Invalid_filters_fail_before_database_access(int page, int size, int? status, int? parent, int? group)
    {
        var api = Service(new ApiV1NoDatabase());
        if (group == 0)
            Assert.IsType<BadRequestObjectResult>(await api.GetFrasesAsync(null, status, group, page, size, default));
        else
            Assert.IsType<BadRequestObjectResult>(await api.GetGruposFrasesAsync(null, status, parent, page, size, default));
        if (parent is null && group is null)
            Assert.IsType<BadRequestObjectResult>(await api.GetFrasesAsync(null, status, null, page, size, default));
    }

    [Fact]
    public async Task Invalid_codes_and_long_search_fail_before_database_access()
    {
        var api = Service(new ApiV1NoDatabase());
        Assert.IsType<BadRequestObjectResult>(await api.GetGrupoFraseAsync(0, default));
        Assert.IsType<BadRequestObjectResult>(await api.GetFraseAsync(-1, default));
        Assert.IsType<BadRequestObjectResult>(await api.GetFrasesAsync(new string('x', 201), null, null, 1, 30, default));
        Assert.IsType<BadRequestObjectResult>(await api.GetGruposFrasesAsync(new string('x', 201), null, null, 1, 30, default));
    }

    [FirebirdPublicationFact]
    public async Task References_queries_preserve_hierarchy_content_and_filtered_pagination()
    {
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        var cs = new FbConnectionStringBuilder
        {
            Database = Path.Combine(Path.GetTempPath(), $"frases-api-{Guid.NewGuid():N}.fdb"),
            ServerType = FbServerType.Embedded,
            ClientLibrary = Environment.GetEnvironmentVariable("PUBLICACAO_TEST_FBCLIENT"),
            UserID = "SYSDBA", Password = "isolated-test-only", Charset = "UTF8", Pooling = false
        }.ToString();
        FbConnection.CreateDatabase(cs, overwrite: false);
        try
        {
            var factory = new Factory(cs);
            var html = "\uFEFF  <table><tr><td>ação &amp; coração</td></tr></table>\r\n" + string.Concat(Enumerable.Repeat("<p>preservar espaços  e acentos</p>\r\n", 4000));
            var rtf = @"{\rtf1\ansi\ansicpg1252\b Cora\'e7\'e3o\b0\par " + new string('x', 70000) + "}\r\n  ";
            var plain = "  texto\r\nsem conversao\t ";
            var bodies = new string?[] { html, rtf, plain, null, "", "percentual", "sem grupo" };
            await using (var conn = await factory.OpenConnectionAsync())
            {
                await conn.ExecuteAsync("""
                    CREATE TABLE GRUPOFRASE (
                        CODGRUPO INTEGER NOT NULL, CODGRUPOPAI INTEGER,
                        GRUPO VARCHAR(120) CHARACTER SET UTF8, STATUS SMALLINT,
                        CONSTRAINT PK_GRUPOFRASE PRIMARY KEY (CODGRUPO),
                        CONSTRAINT FK_GRUPOFRASE_CODGRUPOPAI FOREIGN KEY (CODGRUPOPAI) REFERENCES GRUPOFRASE(CODGRUPO))
                    """);
                await conn.ExecuteAsync("""
                    CREATE TABLE FRASE (
                        CODFRASE INTEGER NOT NULL, CODGRUPO INTEGER,
                        CODIGO VARCHAR(50) CHARACTER SET UTF8, TITULO VARCHAR(120) CHARACTER SET UTF8,
                        FRASE BLOB SUB_TYPE TEXT CHARACTER SET UTF8, STATUS SMALLINT,
                        CONSTRAINT PK_FRASE PRIMARY KEY (CODFRASE),
                        CONSTRAINT FK_FRASE_CODGRUPO FOREIGN KEY (CODGRUPO) REFERENCES GRUPOFRASE(CODGRUPO))
                    """);
                await conn.ExecuteAsync("INSERT INTO GRUPOFRASE VALUES (1,NULL,'Alfa',1)");
                await conn.ExecuteAsync("INSERT INTO GRUPOFRASE VALUES (2,1,'Beta',1)");
                await conn.ExecuteAsync("INSERT INTO GRUPOFRASE VALUES (3,NULL,'Alfa',0)");
                await conn.ExecuteAsync("INSERT INTO GRUPOFRASE VALUES (4,2,'Gama',1)");
                var codes = new[] { "HTML", "RTF", "TEXTO", "AUSENTE", "VAZIO", "50%_'", "SOLTA" };
                var titles = new[] { "A", "A", "B", "C", "D", "E", "F" };
                var groups = new int?[] { 1, 2, 2, 3, 3, 1, null };
                for (var index = 0; index < bodies.Length; index++)
                    await conn.ExecuteAsync("INSERT INTO FRASE VALUES (@codfrase,@codgrupo,@codigo,@titulo,@conteudo,@status)",
                        new { codfrase = index + 1, codgrupo = groups[index], codigo = codes[index], titulo = titles[index], conteudo = new FirebirdTextBlob(bodies[index]), status = index == 1 ? 0 : 1 });
            }
            var api = Service(factory);
            var first = Body(await api.GetGruposFrasesAsync(null, null, null, 1, 2, default));
            Assert.Equal(4, first.GetProperty("total").GetInt32());
            Assert.Equal(2, first.GetProperty("totalPages").GetInt32());
            Assert.Equal(new[] { 1, 3 }, Ids(first, "codgrupo"));
            var second = Body(await api.GetGruposFrasesAsync(null, null, null, 2, 2, default));
            Assert.Equal(new[] { 2, 4 }, Ids(second, "codgrupo"));
            Assert.Equal(new[] { 1, 3 }, Ids(Body(await api.GetGruposFrasesAsync(null, null, 0, 1, 30, default)), "codgrupo"));
            Assert.Equal(new[] { 2 }, Ids(Body(await api.GetGruposFrasesAsync("bEt", 1, 1, 1, 30, default)), "codgrupo"));
            Assert.Equal(new[] { 3 }, Ids(Body(await api.GetGruposFrasesAsync("alfa", 0, null, 1, 30, default)), "codgrupo"));
            var child = Body(await api.GetGrupoFraseAsync(4, default)).GetProperty("data");
            Assert.Equal(2, child.GetProperty("codgrupopai").GetInt32());
            Assert.IsType<NotFoundObjectResult>(await api.GetGrupoFraseAsync(999, default));
            Assert.IsType<NotFoundObjectResult>(await api.GetFraseAsync(999, default));

            var phrases = Body(await api.GetFrasesAsync(null, null, null, 1, 2, default));
            Assert.Equal(7, phrases.GetProperty("total").GetInt32());
            Assert.Equal(4, phrases.GetProperty("totalPages").GetInt32());
            Assert.Equal(new[] { 1, 2 }, Ids(phrases, "codfrase"));
            Assert.Equal(new[] { 3, 4 }, Ids(Body(await api.GetFrasesAsync(null, null, null, 2, 2, default)), "codfrase"));
            Assert.Equal(new[] { 2 }, Ids(Body(await api.GetFrasesAsync("rtf", 0, 2, 1, 30, default)), "codfrase"));
            Assert.Equal(new[] { 1, 2, 4, 5, 7 }, Ids(Body(await api.GetFrasesAsync("a", null, null, 1, 30, default)), "codfrase"));
            Assert.Equal(new[] { 1, 6 }, Ids(Body(await api.GetFrasesAsync(null, 1, 1, 1, 30, default)), "codfrase"));
            Assert.Equal(new[] { 6 }, Ids(Body(await api.GetFrasesAsync("%_'", null, null, 1, 30, default)), "codfrase"));
            Assert.Empty(Ids(Body(await api.GetFrasesAsync("' OR 1=1 --", null, null, 1, 30, default)), "codfrase"));
            var empty = Body(await api.GetFrasesAsync(null, null, 999, 1, 30, default));
            Assert.Empty(Ids(empty, "codfrase"));
            Assert.Equal(0, empty.GetProperty("totalPages").GetInt32());
            var beyond = Body(await api.GetFrasesAsync(null, null, null, int.MaxValue, 200, default));
            Assert.Empty(Ids(beyond, "codfrase"));
            Assert.Equal(7, beyond.GetProperty("total").GetInt32());

            var formats = new string?[] { "HTML", "RTF", "TEXTO", null, "TEXTO", "TEXTO", "TEXTO" };
            var all = Body(await api.GetFrasesAsync(null, null, null, 1, 200, default)).GetProperty("data").EnumerateArray().ToArray();
            for (var index = 0; index < bodies.Length; index++)
            {
                var detail = Body(await api.GetFraseAsync(index + 1, default)).GetProperty("data");
                Assert.Equal(bodies[index], detail.GetProperty("conteudo").GetString());
                Assert.Equal(formats[index], detail.GetProperty("formato").GetString());
                Assert.Equal(bodies[index], all[index].GetProperty("conteudo").GetString());
            }
        }
        finally { FbConnection.DropDatabase(cs); }
    }

    private static JsonElement Body(IActionResult result) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);
    private static int[] Ids(JsonElement body, string name) => body.GetProperty("data").EnumerateArray().Select(r => r.GetProperty(name).GetInt32()).ToArray();
    private static ApiPublicaService Service(IFirebirdConnectionFactory db) => new(db, Options.Create(new ApiPartnerOptions()), null!);

    private sealed class Factory(string cs) : IFirebirdConnectionFactory
    {
        public async Task<FbConnection> OpenConnectionAsync(CancellationToken ct = default)
        {
            var conn = new FbConnection(cs);
            await conn.OpenAsync(ct);
            return conn;
        }
    }
}
