namespace MdwConteudos.Api.Modules.ExportarBanco;

public static class ExportarBancoModuleExtensions
{
    public static IServiceCollection AddExportarBancoModule(this IServiceCollection services)
    {
        services.AddScoped<IExportarBancoService, ExportarBancoService>();
        return services;
    }
}
