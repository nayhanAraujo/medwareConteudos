using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using MdwConteudos.Exportacao;

namespace MdwConteudos.ConectorExportacao;

internal sealed class ConectorWorker(IExportarBancoService exportador, ILogger<ConectorWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        ConfiguracaoLocal? config = null;
        DateTime versao = default;
        HttpClient? http = null;
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    var atual = ConfiguracaoLocal.UltimaAlteracao;
                    if (atual != versao || http is null)
                    {
                        config = ConfiguracaoLocal.Ler();
                        versao = atual;
                        http?.Dispose();
                        http = config is null ? null : ConfiguracaoLocal.Http(config.Portal);
                        if (http is not null) http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Conector", config!.Token);
                    }

                    if (config is not null && http is not null)
                    {
                        using var resposta = await http.PostAsync("reservar", null, stoppingToken);
                        if (resposta.StatusCode == HttpStatusCode.Unauthorized)
                        {
                            logger.LogWarning("Credencial do conector rejeitada pelo portal. Confira a vinculação.");
                            await Task.Delay(TimeSpan.FromMinutes(1), stoppingToken);
                            continue;
                        }

                        resposta.EnsureSuccessStatusCode();
                        if (resposta.StatusCode != HttpStatusCode.NoContent)
                        {
                            var trabalho = await resposta.Content.ReadFromJsonAsync<TrabalhoExportacao>(stoppingToken);
                            if (trabalho is not null)
                            {
                                await ProcessarAsync(config, http, trabalho, stoppingToken);
                                continue;
                            }
                        }
                    }
                    await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
                catch (Exception ex)
                {
                    logger.LogWarning("Falha no conector ({Tipo}).", ex.GetType().Name);
                    if (!stoppingToken.IsCancellationRequested)
                        await Task.Delay(TimeSpan.FromSeconds(15), stoppingToken);
                }
            }
        }
        finally { http?.Dispose(); }
    }

    private async Task ProcessarAsync(ConfiguracaoLocal config, HttpClient http, TrabalhoExportacao trabalho, CancellationToken ct)
    {
        using var trabalhoCt = CancellationTokenSource.CreateLinkedTokenSource(ct);
        var token = trabalhoCt.Token;
        var concluidas = 0;
        var endpoint = $"pedidos/{trabalho.Id}";
        var pulso = RenovarAsync(http, endpoint, trabalho.Reserva, () => Volatile.Read(ref concluidas), trabalhoCt);
        try
        {
            var permitidas = config.Tabelas.ToHashSet(StringComparer.Ordinal);
            if (trabalho.Pedido.Tipo == "catalogo")
            {
                var catalogo = await exportador.ListarCatalogoAsync(config.Conexao, token);
                var tabelas = catalogo.Tabelas.Where(t => permitidas.Contains(t.Nome)).ToArray();
                var payload = catalogo with { Summary = "", Tabelas = tabelas };
                using var resposta = await http.PutAsJsonAsync(endpoint + "/catalogo", new CatalogoConector(trabalho.Reserva, payload), token);
                resposta.EnsureSuccessStatusCode();
            }
            else if (trabalho.Pedido.Tipo == "exportacao")
            {
                var path = Path.Combine(Path.GetTempPath(), $"mdw-exportacao-{Guid.NewGuid():N}.part");
                await using var file = new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 65536,
                    FileOptions.Asynchronous | FileOptions.DeleteOnClose);
                await ExportacaoPacote.CriarAsync(exportador, config.Conexao, permitidas, trabalho.Pedido,
                    file, count => Volatile.Write(ref concluidas, count), token);
                file.Position = 0;
                var sha256 = Convert.ToHexString(await SHA256.HashDataAsync(file, token));
                file.Position = 0;
                using var upload = new HttpRequestMessage(HttpMethod.Put, endpoint + "/arquivo");
                upload.Headers.Add("X-Exportacao-Reserva", trabalho.Reserva);
                upload.Headers.Add("X-Exportacao-Sha256", sha256);
                upload.Content = new StreamContent(file);
                upload.Content.Headers.ContentType = new MediaTypeHeaderValue("application/zip");
                upload.Content.Headers.ContentLength = file.Length;
                using var resposta = await http.SendAsync(upload, token);
                if (resposta.StatusCode == HttpStatusCode.BadRequest)
                    await InformarFalhaAsync(http, endpoint, trabalho.Reserva, "upload", token);
                else if (resposta.StatusCode != HttpStatusCode.Conflict)
                    resposta.EnsureSuccessStatusCode();
            }
            else throw new ExportarBancoValidationException("Pedido de exportação inválido.");
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        catch (HttpRequestException) { /* A reserva vence e pode ser retomada após falhas de transporte. */ }
        catch (Exception ex)
        {
            var codigo = ex switch
            {
                ExportacaoLimiteException => "limite",
                ExportarBancoConnectionException => "conexao",
                ExportarBancoValidationException => "validacao",
                _ => "exportacao"
            };
            logger.LogWarning("Pedido {Pedido} falhou ({Codigo}).", trabalho.Id, codigo);
            if (!token.IsCancellationRequested) await InformarFalhaAsync(http, endpoint, trabalho.Reserva, codigo, token);
        }
        finally
        {
            await trabalhoCt.CancelAsync();
            await pulso;
        }
    }

    private static async Task InformarFalhaAsync(HttpClient http, string endpoint, string reserva, string codigo, CancellationToken ct)
    {
        using var response = await http.PutAsJsonAsync(endpoint + "/falha", new FalhaExportacao(reserva, codigo), ct);
        if (response.StatusCode != HttpStatusCode.Conflict) response.EnsureSuccessStatusCode();
    }

    private static async Task RenovarAsync(HttpClient http, string endpoint, string reserva, Func<int> progresso,
        CancellationTokenSource trabalhoCt)
    {
        var ct = trabalhoCt.Token;
        var validoEm = System.Diagnostics.Stopwatch.StartNew();
        try
        {
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(15));
            while (await timer.WaitForNextTickAsync(ct))
            {
                try
                {
                    using var pulsoCt = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    pulsoCt.CancelAfter(TimeSpan.FromSeconds(10));
                    using var response = await http.PutAsJsonAsync(endpoint + "/progresso",
                        new ProgressoExportacao(reserva, progresso()), pulsoCt.Token);
                    if (response.IsSuccessStatusCode)
                    {
                        validoEm.Restart();
                        continue;
                    }
                    if (response.StatusCode is HttpStatusCode.Conflict or HttpStatusCode.Unauthorized)
                    {
                        await trabalhoCt.CancelAsync();
                        return;
                    }
                }
                catch (HttpRequestException) { }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested) { }
                if (validoEm.Elapsed >= TimeSpan.FromSeconds(105))
                {
                    await trabalhoCt.CancelAsync();
                    return;
                }
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
    }
}
