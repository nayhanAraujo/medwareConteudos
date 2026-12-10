using Dapper;
using FirebirdSql.Data.FirebirdClient;
using Microsoft.Extensions.Logging.Abstractions;
using MdwConteudos.Api.Infrastructure;
using MdwConteudos.Api.Modules.Dashboard;

namespace ConversorHtml.Tests;

public sealed class DashboardActivityTests
{
    [FirebirdPublicationFact]
    public async Task InsightsUseCalendarBoundariesAndFilterBeforeLimitingRecentEvents()
    {
        var connectionString = new FbConnectionStringBuilder
        {
            Database = Path.Combine(Path.GetTempPath(), $"dashboard-{Guid.NewGuid():N}.fdb"),
            ServerType = FbServerType.Embedded,
            ClientLibrary = Environment.GetEnvironmentVariable("PUBLICACAO_TEST_FBCLIENT"),
            UserID = "SYSDBA", Password = "masterkey", Charset = "UTF8", Pooling = false
        }.ToString();
        FbConnection.CreateDatabase(connectionString);
        var factory = new Factory(connectionString);
        try
        {
            await using var conn = await factory.OpenConnectionAsync();
            foreach (var sql in new[]
            {
                "CREATE TABLE SCRIPTLAUDO (CODSCRIPTLAUDO INTEGER, NOME VARCHAR(100))",
                "CREATE TABLE SCRIPTVERSOES (CODVERSAO INTEGER, CODSCRIPTLAUDO INTEGER, USUARIO_RESPONSAVEL VARCHAR(100), DATA_CRIACAO TIMESTAMP)",
                "CREATE TABLE SCRIPTVERSAOHISTORICO (CODVERSAO_DESTINO INTEGER, USUARIO VARCHAR(100), TIPO_ALTERACAO VARCHAR(30), DATA_ALTERACAO TIMESTAMP)",
                "CREATE TABLE PAINEIS (CODPAINEL INTEGER, NOME VARCHAR(100))",
                "CREATE TABLE VERSOESPAINEL (CODVERSAOPAINEL INTEGER, CODPAINEL INTEGER)",
                "CREATE TABLE LOGALTERACOES (CODVERSAOPAINEL INTEGER, RESPONSAVEL VARCHAR(100), TIPOALTERACAO VARCHAR(30), DATAALTERACAO TIMESTAMP)",
                "CREATE TABLE PACOTES (CODPACOTE INTEGER)",
                "CREATE TABLE REFERENCIA (ANO VARCHAR(10))",
                "INSERT INTO PACOTES VALUES (1)",
                "INSERT INTO REFERENCIA VALUES ('2024')",
                "INSERT INTO REFERENCIA VALUES ('0')",
                "INSERT INTO REFERENCIA VALUES (NULL)",
                "INSERT INTO SCRIPTLAUDO VALUES (1, 'Hemograma')",
                "INSERT INTO PAINEIS VALUES (1, 'Assistencial')",
                "INSERT INTO VERSOESPAINEL VALUES (1, 1)"
            })
                await conn.ExecuteAsync(sql);

            var today = await conn.ExecuteScalarAsync<DateTime>("SELECT CURRENT_DATE FROM RDB$DATABASE");
            var yesterday = today.AddDays(-1);
            var midnightBefore = yesterday.AddDays(-1);
            await conn.ExecuteAsync("INSERT INTO SCRIPTVERSOES VALUES (1, 1, ' Ana ', @At)", new { At = yesterday });
            await conn.ExecuteAsync("INSERT INTO SCRIPTVERSOES VALUES (2, 1, 'ana', @At)", new { At = today });
            await conn.ExecuteAsync("INSERT INTO SCRIPTVERSAOHISTORICO VALUES (1, 'ANA', 'update', @At)", new { At = midnightBefore });
            await conn.ExecuteAsync("INSERT INTO LOGALTERACOES VALUES (1, 'ana', 'update', @At)", new { At = today.AddSeconds(-1) });
            for (var i = 1; i <= 14; i++)
                await conn.ExecuteAsync("INSERT INTO SCRIPTVERSAOHISTORICO VALUES (1, 'Bruno', 'update', @At)", new { At = yesterday.AddHours(i) });

            var service = new DashboardService(factory, NullLogger<DashboardService>.Instance);
            var insights = await service.GetActivityInsightsAsync("ontem", " ana ", default);
            Assert.Equal(new[] { "ANA", "BRUNO" }, insights.Responsaveis.Select(user => user.Value));
            Assert.Equal("ANA", insights.Responsavel);
            Assert.Equal(2, insights.Total);
            Assert.Equal(1, insights.PreviousTotal);
            Assert.Equal(new DashboardActivityDistribution(1, 0, 1), insights.Distribution);
            Assert.Equal(24, insights.Series.Count);
            Assert.Equal(new DashboardActivityPoint("00:00", 1, 0), insights.Series[0]);
            Assert.Equal(new DashboardActivityPoint("23:00", 0, 1), insights.Series[^1]);
            Assert.Equal(new[] { today.AddSeconds(-1), yesterday }, insights.Recent.Select(item => item.At));

            var all = await service.GetActivityInsightsAsync("ontem", "inexistente", default);
            Assert.Null(all.Responsavel);
            Assert.Equal(16, all.Total);
            Assert.Equal(12, all.Recent.Count);
            var bruno = await service.GetActivityInsightsAsync("ontem", "BRUNO", default);
            Assert.Equal(0, bruno.PreviousTotal);
            var week = await service.GetActivityInsightsAsync("7d", null, default);
            Assert.Equal(7, week.Series.Count);
            Assert.Equal(18, week.Total);
            var stats = await service.GetStatsAsync(default);
            Assert.Equal(1, stats.Pacotes);
            Assert.Equal(0, stats.Variaveis);
            Assert.Contains("variaveis", stats.Unavailable);
            var references = await service.GetReferenciasPorAnoAsync(default);
            Assert.Equal(new[] { new DashboardReferenciasAnoItem("2024", 1), new DashboardReferenciasAnoItem("Sem ano", 2) }, references);

            await conn.ExecuteAsync("DROP TABLE LOGALTERACOES");
            await Assert.ThrowsAsync<FbException>(() => service.GetActivityInsightsAsync("ontem", null, default));
        }
        finally
        {
            FbConnection.DropDatabase(connectionString);
        }
    }

    private sealed class Factory(string connectionString) : IFirebirdConnectionFactory
    {
        public async Task<FbConnection> OpenConnectionAsync(CancellationToken ct = default)
        {
            var conn = new FbConnection(connectionString);
            await conn.OpenAsync(ct);
            return conn;
        }
    }
}
