using System.Text.Json;
using System.Diagnostics;
using System.Text.RegularExpressions;
using ConversorHtml.Application.Interfaces;
using Dapper;
using FirebirdSql.Data.FirebirdClient;
using MdwConteudos.Api.Infrastructure;
using MdwConteudos.Api.Modules.IaConsumo;

namespace ConversorHtml.Tests;

// Targets only a random, newly created embedded database. Never reads application configuration.
public sealed class IaConsumptionFirebirdTests
{
    [FirebirdPublicationFact]
    public async Task VoiceMigrationPreservesLegacyRowsAndEstimatesFromIndependentMeters()
    {
        var path = Path.Combine(Path.GetTempPath(), "ia-voice-" + Guid.NewGuid().ToString("N"));
        var cs = new FbConnectionStringBuilder { Database = path + ".fdb", ServerType = FbServerType.Embedded,
            ClientLibrary = Environment.GetEnvironmentVariable("PUBLICACAO_TEST_FBCLIENT"), UserID = "SYSDBA",
            Password = "masterkey", Charset = "UTF8", Pooling = false }.ToString();
        FbConnection.CreateDatabase(cs);
        try
        {
            var factory = new Factory(cs);
            var store = new IaConsumptionStore(factory);
            var reader = new IaConsumptionReader(factory, new IaConsumptionRecorder(store, new(path)), TimeProvider.System);
            await using var connection = await factory.OpenConnectionAsync();
            await connection.ExecuteAsync($"CREATE TABLE IACONSUMO({IaConsumptionSchema.Definition})");
            var start = new DateTime(2026, 12, 1, 3, 0, 0, DateTimeKind.Utc);
            var old = IaConsumptionTests.Event() with { Provider = "xai", Operation = "realtime-tts", ActualCost = null, Currency = null };
            await connection.ExecuteAsync("""
                INSERT INTO IACONSUMO (CODTENTATIVA, MODULO, PROVEDOR, OPERACAO, TESTE, DTHRINICIO,
                DTHRFIM, RESULTADO, VERSAOADAPTADOR, RESUMOEVENTO, DTHRCRIACAO)
                VALUES (@attempt, 'studio', 'xai', 'realtime-tts', 0, @start, @start, 0, '1', @hash, @start)
                """, new { attempt = old.AttemptId.ToString("D"), start, hash = new string('0', 64) });
            await IaConsumptionSchema.MigrateAsync(factory);
            await IaConsumptionSchema.MigrateAsync(factory);
            Assert.Equal(1, await connection.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM IACONSUMO WHERE CARACTERESENTRADA IS NULL"));
            var session = old with { AttemptId = Guid.NewGuid(), Operation = "realtime-sessao", FinishedAtUtc = start.AddMinutes(5), InputTokens = null };
            var response = old with { AttemptId = Guid.NewGuid(), Operation = "realtime-resposta", ActualCost = 0.11m, Currency = "USD" };
            var tts = old with { AttemptId = Guid.NewGuid(), InputCharacters = 13 };
            Assert.True(await store.SaveAsync(session, default));
            Assert.True(await store.SaveAsync(session, default));
            Assert.True(await store.SaveAsync(response, default));
            Assert.True(await store.SaveAsync(tts, default));
            Assert.False(await store.SaveAsync(tts with { AttemptId = Guid.NewGuid(), InputCharacters = 0 }, default));
            Assert.True(await store.SaveAsync(tts with { AttemptId = Guid.NewGuid(), Outcome = AiUsageOutcome.Failed }, default));

            var query = new IaConsumptionQuery { From = new(2026, 12, 1), To = new(2026, 12, 1) };
            var report = await reader.ReadAsync(query);
            Assert.Equal(4, report.Summary!.Attempts);
            Assert.Equal(0.11m, Assert.Single(report.Summary.Costs).Total);
            var voice = Assert.IsType<IaVoiceConsumption>(report.Voice);
            Assert.Equal(1, voice.Sessions);
            Assert.Equal(300m, voice.SessionSeconds);
            Assert.Equal(1, voice.Responses);
            Assert.Equal(0.40m, voice.SessionEstimate?.Total);
            Assert.Equal(3, voice.TtsAttempts);
            Assert.Equal(1, voice.TtsSamples);
            Assert.Equal(13m, voice.TtsCharacters);
            Assert.Equal(0.000195m, voice.TtsEstimate?.Total);
            query.Operation = "realtime-tts";
            Assert.Equal(0, (await reader.ReadAsync(query)).Voice!.Sessions);
            query.Operation = "realtime-sessao";
            var realtime = await reader.ReadAsync(query);
            Assert.Equal(1, realtime.Voice!.Sessions);
            Assert.Equal(1, realtime.Summary!.Attempts);
            Assert.Equal(0, realtime.Voice.TtsAttempts);
        }
        finally { FbConnection.DropDatabase(cs); if (Directory.Exists(path)) Directory.Delete(path, true); }
    }

    [FirebirdPublicationFact]
    public async Task CleanRepeatMigrationExactDecimalsIdempotencyAggregatesAndFailClosedSchema()
    {
        var path = Path.Combine(Path.GetTempPath(), "ia-consumption-" + Guid.NewGuid().ToString("N"));
        var cs = new FbConnectionStringBuilder { Database = path + ".fdb", ServerType = FbServerType.Embedded,
            ClientLibrary = Environment.GetEnvironmentVariable("PUBLICACAO_TEST_FBCLIENT"), UserID = "SYSDBA",
            Password = "masterkey", Charset = "UTF8", Pooling = false }.ToString();
        FbConnection.CreateDatabase(cs);
        try
        {
            var factory = new Factory(cs); var store = new IaConsumptionStore(factory);
            var recorder = new IaConsumptionRecorder(store, new(path));
            var reader = new IaConsumptionReader(factory, recorder, TimeProvider.System);
            var query = new IaConsumptionQuery { From = new(2026, 12, 1), To = new(2026, 12, 1) };
            Assert.Equal("ausente", (await reader.ReadAsync(query)).SourceStatus);
            await IaConsumptionSchema.MigrateAsync(factory); await IaConsumptionSchema.MigrateAsync(factory);
            var empty = await reader.ReadAsync(query); Assert.Equal("disponivel", empty.SourceStatus);
            Assert.Equal(0, empty.Summary!.Attempts); Assert.Null(empty.Summary.InputTokens.Total);
            var e = IaConsumptionTests.Event();
            Assert.True(await store.SaveAsync(e, default)); Assert.True(await store.SaveAsync(e, default));
            Assert.True(await store.SaveAsync(e with { ActualCost = 0.000000001000m }, default));
            Assert.False(await store.SaveAsync(e with { InputTokens = 99 }, default));
            await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => store.SaveAsync(e, default)));
            var usd = e with { AttemptId = Guid.NewGuid(), ActualCost = 0.000000000001m, InputTokens = null, TotalTokens = 0 };
            Assert.True(await store.SaveAsync(usd, default));
            Assert.True(await store.SaveAsync(e with { AttemptId = Guid.NewGuid(), ActualCost = 1.234567891234m, Currency = "BRL", Outcome = AiUsageOutcome.Failed }, default));
            Assert.True(await store.SaveAsync(e with { AttemptId = Guid.NewGuid(), IsTest = true, ActualCost = 3m }, default));
            Assert.True(await store.SaveAsync(e with { AttemptId = Guid.NewGuid(), StartedAtUtc = e.StartedAtUtc.AddTicks(-TimeSpan.TicksPerSecond) }, default));
            var report = await reader.ReadAsync(query);
            Assert.Equal("disponivel", report.SourceStatus); Assert.Equal(3, report.Summary!.Attempts);
            Assert.Equal(2, report.Summary.InputTokens.Samples); Assert.Equal(20m, report.Summary.InputTokens.Total);
            Assert.Equal(0m, report.Summary.TotalTokens.Total); Assert.Equal(1, report.Summary.TotalTokens.Samples);
            Assert.Null(report.Summary.OutputTokens.Total); Assert.Equal(3, report.Summary.DurationSamples);
            Assert.Equal(0.000000001001m, report.Summary.Costs.Single(x => x.Currency == "USD").Total);
            Assert.Equal(1.234567891234m, report.Summary.Costs.Single(x => x.Currency == "BRL").Total);
            Assert.Single(report.Groups); Assert.Equal(new DateOnly(2026, 12, 1), report.Groups[0].Day);
            query.Tests = "include"; Assert.Equal(4, (await reader.ReadAsync(query)).Summary!.Attempts);
            query.Tests = "only"; Assert.Equal(1, (await reader.ReadAsync(query)).Summary!.Attempts);
            query.Tests = "exclude"; query.Operation = "other"; Assert.Equal(0, (await reader.ReadAsync(query)).Summary!.Attempts);
            query.Operation = null; query.Model = "requested-model"; Assert.Equal(3, (await reader.ReadAsync(query)).Summary!.Attempts);
            query.Model = null;
            Assert.Equal("requested-model", report.Groups[0].RequestedModel);
            Assert.Equal("actual-model", report.Groups[0].Model);
            Assert.DoesNotContain("resp_opaque", JsonSerializer.Serialize(report));
            Assert.DoesNotContain(e.AttemptId.ToString(), JsonSerializer.Serialize(report));
            await using var c = await factory.OpenConnectionAsync();
            Assert.Equal(5, await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM IACONSUMO"));
            Assert.Equal(0, await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM RDB$RELATION_CONSTRAINTS WHERE RDB$RELATION_NAME='IACONSUMO' AND RDB$CONSTRAINT_TYPE<>'NOT NULL' AND RDB$CONSTRAINT_NAME STARTING WITH 'INTEG_'"));
            await Assert.ThrowsAsync<FbException>(() => c.ExecuteAsync("UPDATE IACONSUMO SET TESTE=3"));
            await Assert.ThrowsAsync<FbException>(() => c.ExecuteAsync("UPDATE IACONSUMO SET TOKENSENTRADA=-1"));
            await IaConsumptionSchema.MigrateAsync(factory); Assert.Equal(5, await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM IACONSUMO"));
            await c.ExecuteAsync("ALTER TABLE IACONSUMO ALTER MODULO TYPE VARCHAR(41) CHARACTER SET ASCII");
            await Assert.ThrowsAsync<FbException>(() => IaConsumptionSchema.MigrateAsync(factory));
            Assert.Equal(5, await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM IACONSUMO"));
        }
        finally { FbConnection.DropDatabase(cs); if (Directory.Exists(path)) Directory.Delete(path, true); }
    }

    [FirebirdPublicationFact]
    public async Task ExactDecimalLimitsConcurrentNewAttemptAndFullIsqlScript()
    {
        var cs = new FbConnectionStringBuilder { Database = Path.Combine(Path.GetTempPath(), "ia-consumption-exact-" + Guid.NewGuid().ToString("N") + ".fdb"),
            ServerType = FbServerType.Embedded, ClientLibrary = Environment.GetEnvironmentVariable("PUBLICACAO_TEST_FBCLIENT"),
            UserID = "SYSDBA", Password = "masterkey", Charset = "UTF8", Pooling = false }.ToString();
        FbConnection.CreateDatabase(cs);
        try
        {
            var factory = new Factory(cs);
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "docs/sql/scripts/2026-12-13-iaconsumo.sql"))) dir = dir.Parent;
            Assert.NotNull(dir);
            var isql = Path.Combine(Path.GetDirectoryName(Environment.GetEnvironmentVariable("PUBLICACAO_TEST_FBCLIENT"))!, OperatingSystem.IsWindows() ? "isql.exe" : "isql");
            Assert.True(File.Exists(isql));
            for (var pass = 0; pass < 2; pass++)
            {
                var start = new ProcessStartInfo(isql) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
                foreach (var arg in new[] { "-b", "-user", "SYSDBA", "-password", "masterkey", "-i", Path.Combine(dir.FullName, "docs/sql/scripts/2026-12-13-iaconsumo.sql"), new FbConnectionStringBuilder(cs).Database }) start.ArgumentList.Add(arg);
                using var process = Process.Start(start)!;
                var output = process.StandardOutput.ReadToEndAsync(); var errors = process.StandardError.ReadToEndAsync();
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
                await process.WaitForExitAsync(timeout.Token);
                Assert.True(process.ExitCode == 0, await output + await errors);
            }
            await IaConsumptionSchema.MigrateAsync(factory);
            var store = new IaConsumptionStore(factory);
            await using var c = await factory.OpenConnectionAsync();
            foreach (var amount in new[] { 0.000000000001m, 0.000000001m, 9999999999999999.999999999999m })
            {
                var e = IaConsumptionTests.Event() with { ActualCost = amount };
                Assert.True(await store.SaveAsync(e, default));
                var actual = await c.ExecuteScalarAsync<decimal>("SELECT CUSTOREAL FROM IACONSUMO WHERE CODTENTATIVA=@key", new { key = e.AttemptId.ToString("D") });
                Assert.Equal(amount, actual);
            }
            var concurrent = IaConsumptionTests.Event();
            var writes = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => store.SaveAsync(concurrent, default)));
            Assert.All(writes, Assert.True);
            Assert.Equal(4, await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM IACONSUMO"));
        }
        finally { FbConnection.DropDatabase(cs); }
    }

    [FirebirdPublicationFact]
    public async Task ExplicitSqlIsRepeatablePreservesDataAndRejectsMissingUniqueConstraint()
    {
        var cs = new FbConnectionStringBuilder { Database = Path.Combine(Path.GetTempPath(), "ia-consumption-sql-" + Guid.NewGuid().ToString("N") + ".fdb"),
            ServerType = FbServerType.Embedded, ClientLibrary = Environment.GetEnvironmentVariable("PUBLICACAO_TEST_FBCLIENT"),
            UserID = "SYSDBA", Password = "masterkey", Charset = "UTF8", Pooling = false }.ToString();
        FbConnection.CreateDatabase(cs);
        try
        {
            var factory = new Factory(cs); await using var c = await factory.OpenConnectionAsync();
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "docs/sql/scripts/2026-12-13-iaconsumo.sql"))) dir = dir.Parent;
            Assert.NotNull(dir);
            var sql = await File.ReadAllTextAsync(Path.Combine(dir.FullName, "docs/sql/scripts/2026-12-13-iaconsumo.sql"));
            var blocks = Regex.Matches(sql, @"EXECUTE BLOCK AS[\s\S]*?END\^").Select(x => x.Value.TrimEnd('^')).ToArray();
            Assert.Equal(4, blocks.Length);
            await c.ExecuteAsync("CREATE OR ALTER EXCEPTION EX_IACONSUMO_ESQUEMA 'incompativel'");
            foreach (var block in blocks) await c.ExecuteAsync(block);
            Assert.True(await new IaConsumptionStore(factory).SaveAsync(IaConsumptionTests.Event(), default));
            foreach (var block in blocks) await c.ExecuteAsync(block);
            await IaConsumptionSchema.MigrateAsync(factory);
            Assert.Equal(1, await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM IACONSUMO"));
            await c.ExecuteAsync("ALTER TABLE IACONSUMO DROP CONSTRAINT UNQ_IACONSUMO_CODTENTATIVA");
            await Assert.ThrowsAsync<FbException>(() => c.ExecuteAsync(blocks[1]));
            await Assert.ThrowsAsync<FbException>(() => IaConsumptionSchema.MigrateAsync(factory));
            Assert.Equal(1, await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM IACONSUMO"));
        }
        finally { FbConnection.DropDatabase(cs); }
    }
    private sealed class Factory(string cs) : IFirebirdConnectionFactory
    {
        public async Task<FbConnection> OpenConnectionAsync(CancellationToken ct = default)
        { var c = new FbConnection(cs); try { await c.OpenAsync(ct); return c; } catch { await c.DisposeAsync(); throw; } }
    }
}
