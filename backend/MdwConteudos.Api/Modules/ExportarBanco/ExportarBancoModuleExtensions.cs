using MdwConteudos.Exportacao;

namespace MdwConteudos.Api.Modules.ExportarBanco;

public static class ExportarBancoModuleExtensions
{
    public static IServiceCollection AddExportarBancoModule(this IServiceCollection services)
    {
        services.AddScoped<IExportarBancoService, ExportarBancoService>();
        services.AddScoped<ExportacaoStore>();
        services.AddSingleton<ExportacaoArquivos>();
        services.AddHostedService<LimpezaExportacao>();
        return services;
    }
}
