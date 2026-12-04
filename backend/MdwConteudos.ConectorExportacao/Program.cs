using MdwConteudos.ConectorExportacao;
using MdwConteudos.Exportacao;

if (args is ["configurar"])
{
    try { await ConfiguracaoLocal.ConfigurarAsync(); return 0; }
    catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or IOException or HttpRequestException
        or UnauthorizedAccessException or System.Security.Cryptography.CryptographicException)
    {
        Console.Error.WriteLine(ex is InvalidOperationException or ArgumentException
            ? ex.Message : $"Não foi possível configurar o conector ({ex.GetType().Name}).");
        return 1;
    }
}

var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(options => options.ServiceName = "MdwConteudosConectorExportacao");
builder.Services.AddSingleton<IExportarBancoService, ExportarBancoService>();
builder.Services.AddHostedService<ConectorWorker>();
await builder.Build().RunAsync();
return 0;
