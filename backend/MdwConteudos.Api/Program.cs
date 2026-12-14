using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.FileProviders;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi;
using MdwConteudos.Api.Configuration;
using MdwConteudos.Api.Infrastructure;
using MdwConteudos.Api.Infrastructure.Swagger;
using MdwConteudos.Api.Modules.ApiPublica;
using MdwConteudos.Api.Modules.Assistente.Dominios;
using MdwConteudos.Api.Modules.Assistente.Importacao;
using MdwConteudos.Api.Modules.Assistente.Vinculos;
using MdwConteudos.Api.Modules.Assistente.Publicacao;
using MdwConteudos.Api.Modules.Auth;
using MdwConteudos.Api.Modules.Auditoria;
using MdwConteudos.Api.Modules.Orcamentos;
using MdwConteudos.Api.Modules.Cadastros;
using MdwConteudos.Api.Modules.Dashboard;
using MdwConteudos.Api.Modules.Documentation;
using MdwConteudos.Api.Modules.FirebirdAdmin;
using MdwConteudos.Api.Modules.FormulasModelos;
using MdwConteudos.Api.Modules.PaineisCadastros;
using MdwConteudos.Api.Modules.PaineisComplementos;
using MdwConteudos.Api.Modules.Permissions;
using MdwConteudos.Api.Modules.RelatoriosComplementos;
using MdwConteudos.Api.Modules.Users;
using MdwConteudos.Api.Modules.Web;
using MdwConteudos.Api.Modules.Avaliacoes;
using MdwConteudos.Api.Services;
using ConversorHtml.Application;
using MdwConteudos.Api.Modules.RealtimeVoice;
using MdwConteudos.Api.Modules.StudioDrafts;
using MdwConteudos.Api.Modules.Automacoes;
using MdwConteudos.Api.Modules.IaConsumo;

Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);

var builder = WebApplication.CreateBuilder(args.Where(arg => arg != "--migrate-chatfast" && arg != "--migrate-database" && arg != "--migrate-permissions" && arg != "--migrate-package-icons" && arg != "--migrate-report-module-icons" && arg != "--migrate-evaluations" && arg != "--migrate-assistente-universal-code" && arg != "--migrate-ia-consumo").ToArray());
// Override local por máquina (appsettings.*.local.json está no .gitignore)
builder.Configuration.AddJsonFile(
    $"appsettings.{builder.Environment.EnvironmentName}.local.json",
    optional: true,
    reloadOnChange: true);
EnvFileLoader.LoadFromRepoRoot(builder.Configuration, builder.Environment.ContentRootPath, builder.Environment.EnvironmentName);
HomologacaoGuard.Configure(builder);
ProductionSecurity.Configure(builder);
const string DefaultWebJwtSecret = "mdw-web-dev-secret-change-me-2026-local-migration-only";

builder.Services.Configure<FirebirdOptions>(builder.Configuration.GetSection(FirebirdOptions.SectionName));
builder.Services.PostConfigure<FirebirdOptions>(opt =>
{
    opt.Database = FirstNonEmpty(
        Environment.GetEnvironmentVariable("FIREBIRD_DB"),
        opt.Database) ?? opt.Database;
    opt.Password = FirstNonEmpty(
        Environment.GetEnvironmentVariable("FIREBIRD_PASSWORD"),
        Environment.GetEnvironmentVariable("LOCAL_DB_PASSWORD"),
        opt.Password) ?? opt.Password;
    opt.Host = FirstNonEmpty(Environment.GetEnvironmentVariable("FIREBIRD_HOST"), opt.Host) ?? opt.Host;
    if (int.TryParse(Environment.GetEnvironmentVariable("FIREBIRD_PORT"), out var port))
        opt.Port = port;
    if (string.IsNullOrWhiteSpace(opt.Database))
    {
        var root = MigrationRootResolver.ResolveMigrationRoot(builder.Configuration, builder.Environment.ContentRootPath);
        opt.Database = Path.Combine(root, "bd", "REFERENCIAS.FDB").Replace('\\', '/');
    }
    else if (!Path.IsPathFullyQualified(opt.Database))
    {
        var root = MigrationRootResolver.ResolveMigrationRoot(builder.Configuration, builder.Environment.ContentRootPath);
        opt.Database = Path.GetFullPath(Path.Combine(root, opt.Database));
    }
});

builder.Services.Configure<AssistantFirebirdOptions>(builder.Configuration.GetSection(AssistantFirebirdOptions.SectionName));
builder.Services.PostConfigure<AssistantFirebirdOptions>(opt =>
{
    opt.ApplyEnvironmentVariables();
    if (!Path.IsPathFullyQualified(opt.Database))
    {
        var root = MigrationRootResolver.ResolveMigrationRoot(builder.Configuration, builder.Environment.ContentRootPath);
        opt.Database = Path.GetFullPath(Path.Combine(root, opt.Database));
    }
});

builder.Services.Configure<WebAuthOptions>(builder.Configuration.GetSection(WebAuthOptions.SectionName));
builder.Services.PostConfigure<WebAuthOptions>(opt =>
{
    if (builder.Environment.IsDevelopment() && string.IsNullOrWhiteSpace(opt.JwtSecret))
        opt.JwtSecret = DefaultWebJwtSecret;
});

builder.Services.Configure<ApiPartnerOptions>(builder.Configuration.GetSection("ApiPartner"));
builder.Services.PostConfigure<ApiPartnerOptions>(opt =>
{
    opt.JwtSecret = FirstNonEmpty(Environment.GetEnvironmentVariable("API_JWT_SECRET"), opt.JwtSecret) ?? opt.JwtSecret;
    opt.JwtPassword = FirstNonEmpty(Environment.GetEnvironmentVariable("API_JWT_PASSWORD"), opt.JwtPassword) ?? opt.JwtPassword;
    if (double.TryParse(Environment.GetEnvironmentVariable("API_JWT_DATETIME_TOLERANCE_HOURS"), out var tol))
        opt.JwtDatetimeToleranceHours = tol;
});
builder.Services.Configure<LegacyPathsOptions>(builder.Configuration.GetSection("LegacyPaths"));

builder.Services.AddSingleton<IFirebirdConnectionFactory, FirebirdConnectionFactory>();
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<AuditReader>();
builder.Services.Configure<ChatfastOptions>(builder.Configuration.GetSection("AutomacoesChatfast"));
builder.Services.AddScoped<ChatfastService>();
builder.Services.AddScoped<ChatfastErrors>();
builder.Services.AddRateLimiter(options =>
{
    options.AddPolicy("chatfast", context => System.Threading.RateLimiting.RateLimitPartition.GetFixedWindowLimiter("chatfast-write", _ => new() { PermitLimit = 120, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    options.AddPolicy("chatfast-public", context => System.Threading.RateLimiting.RateLimitPartition.GetFixedWindowLimiter(context.Connection.RemoteIpAddress?.ToString() ?? "unknown", _ => new() { PermitLimit = 120, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
});
builder.Services.AddScoped<AuditWriter>();
builder.Services.AddScoped<ActiveAuditAdminFilter>();
builder.Services.AddScoped<MdwConteudos.Api.Modules.IaConsumo.IaInventory>();
builder.Services.AddScoped<MdwConteudos.Api.Modules.IaConsumo.IaUsageReader>();
builder.Services.AddIaConsumption(builder.Configuration["IaConsumption:SpoolDirectory"]
    ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "MedwareSGC", "ia-consumo"),
    builder.Configuration.GetValue<int>("IaConsumption:MaxPendingFiles", 10000));
builder.Services.AddSingleton<IaCredentialTestGate>();
builder.Services.AddSingleton<IIaCredentialProbe, IaCredentialProbe>();
builder.Services.AddScoped<IaCredentialTests>();
builder.Services.AddHttpClient("ia-credential-tests", client => client.Timeout = TimeSpan.FromSeconds(20))
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
builder.Services.AddScoped<AvaliacaoService>();
builder.Services.AddSingleton<IAssistantFirebirdConnectionFactory, AssistantFirebirdConnectionFactory>();
builder.Services.AddScoped<IAssistenteDominiosService, AssistenteDominiosService>();
builder.Services.AddScoped<IAssistenteImportacaoService, AssistenteImportacaoService>();
builder.Services.AddScoped<IAssistenteVinculosService, AssistenteVinculosService>();
builder.Services.Configure<PublicacaoOptions>(builder.Configuration.GetSection("PublicacaoAssistente"));
builder.Services.AddScoped<PublicacaoService>();
builder.Services.AddHostedService<PublicacaoWorker>();
builder.Services.AddScoped<IAuthService, AuthService>();
builder.Services.AddScoped<OrcamentoService>();
builder.Services.AddScoped<IQuoteEmailSender, QuoteEmailSender>();
builder.Services.Configure<AdminDirectoryOptions>(builder.Configuration.GetSection("AdminDirectory"));
builder.Services.AddHttpClient<IAdminClientDirectory, AdminClientDirectory>()
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
builder.Services.Configure<OrcamentoAiOptions>(builder.Configuration.GetSection("OrcamentosAI"));
builder.Services.AddScoped<IQuoteAiProvider, CursorQuoteAiProvider>();
builder.Services.AddHostedService<OrcamentoAiWorker>();
builder.Services.AddScoped<IPasswordRecoveryService, PasswordRecoveryService>();
builder.Services.AddScoped<IPasswordRecoveryStore, FirebirdPasswordRecoveryStore>();
builder.Services.AddScoped<IRecoveryEmailSender, RecoveryEmailSender>();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<IUsersService, UsersService>();
builder.Services.AddScoped<IApiPublicaService, ApiPublicaService>();
builder.Services.AddScoped<ApiScriptOperations>();
builder.Services.AddScoped<IScriptsWebService, ScriptsWebService>();
builder.Services.AddScoped<IAgenteWebService, AgenteWebService>();
builder.Services.AddScoped<IConteudosWebService, ConteudosWebService>();
builder.Services.AddScoped<ImportacaoBancoFrases>();
builder.Services.AddScoped<IPaineisWebService, PaineisWebService>();
builder.Services.AddScoped<IRelatoriosWebService, RelatoriosWebService>();
builder.Services.AddScoped<IVariaveisWebService, VariaveisWebService>();
builder.Services.AddScoped<IImportacaoVariaveisService, ImportacaoVariaveisService>();
builder.Services.AddScoped<IReferenciasService, ReferenciasService>();
builder.Services.AddScoped<IPadroesClienteNormalidadeService, PadroesClienteNormalidadeService>();
builder.Services.AddScoped<INormalidadesJsonImportService, NormalidadesJsonImportService>();
builder.Services.AddScoped<INormalidadeUnidadeConversaoService, NormalidadeUnidadeConversaoService>();
builder.Services.AddScoped<IConversionAnalysisService, ConversionAnalysisService>();
builder.Services.AddScoped<ScriptsService>();
builder.Services.AddPermissionsModule();
builder.Services.AddCadastrosModules();
builder.Services.AddDashboardModule();
builder.Services.AddFirebirdAdminModule();
builder.Services.AddFormulasModelosModules();
builder.Services.AddPaineisCadastros();
builder.Services.AddPaineisComplementos();
builder.Services.AddRelatoriosComplementos();
builder.Services.AddApplicationServices(builder.Configuration);
builder.Services.AddRequestTimeouts();

builder.Services.AddPortalOpenApiMetadata();
builder.Services.AddControllers(options =>
{
    options.Filters.Add<AuditFileResultFilter>();
    options.Filters.Add<LegacyApiValidationFilter>();
    options.Filters.Add<ProductionErrorFilter>();
}).AddJsonOptions(o =>
{
    o.JsonSerializerOptions.PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase;
    o.JsonSerializerOptions.PropertyNameCaseInsensitive = true;
    o.JsonSerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter(
        System.Text.Json.JsonNamingPolicy.CamelCase));
});
builder.Services.Configure<Microsoft.AspNetCore.Mvc.ApiBehaviorOptions>(options =>
{
    var originalFactory = options.InvalidModelStateResponseFactory;
    options.InvalidModelStateResponseFactory = context =>
    {
        if (context.ActionDescriptor is Microsoft.AspNetCore.Mvc.Controllers.ControllerActionDescriptor action
            && action.ControllerTypeInfo.AsType() == typeof(ApiPublicaController))
            return new Microsoft.AspNetCore.Mvc.BadRequestObjectResult(new
            {
                success = false,
                error = "Parâmetros inválidos",
                message = "Confira os tipos e os campos obrigatórios da requisição."
            });
        return originalFactory(context);
    };
});
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.EnableAnnotations();
    c.SwaggerDoc(SwaggerDocPaths.Parceiros, new OpenApiInfo
    {
        Title = "MDW Conteúdos — API Parceiros",
        Version = "1.0.0",
        Description =
            "Base **/apiconteudos/v1** com autenticação JWT.\n\n" +
            "**Como usar:**\n" +
            "1. Chame `POST /apiconteudos/v1/token` com `{\"senha\":\"...\"}` (sem Authorize).\n" +
            "2. Clique em **Authorize** e informe somente o valor de `token`; o Swagger acrescenta `Bearer`.\n" +
            "3. Use **Try it out** nos demais endpoints.\n\n" +
            "Os mesmos recursos existem em `/api/v1` com JWT de parceiro ou web (documento separado na UI)."
    });
    c.SwaggerDoc(SwaggerDocPaths.ApiInterna, new OpenApiInfo
    {
        Title = "MDW Conteúdos — API Interna",
        Version = "1.0.0",
        Description =
            "Base **/api/v1** com JWT de parceiro ou JWT web sujeito às permissões do usuário. " +
            "Parceiros externos devem usar **/apiconteudos/v1** com JWT."
    });
    c.SwaggerDoc(SwaggerDocPaths.Web, new OpenApiInfo
    {
        Title = "MDW Conteúdos — Web Admin",
        Version = "1.0.0",
        Description =
            "API do sistema web migrado (cadastros, scripts, usuários). " +
            "Requer JWT de login web (`POST /api/web/auth/login`), não o JWT de parceiros."
    });

    c.DocInclusionPredicate((docName, apiDesc) =>
    {
        var path = apiDesc.RelativePath ?? "";
        return docName switch
        {
            SwaggerDocPaths.Parceiros => path.StartsWith("apiconteudos/v1", StringComparison.OrdinalIgnoreCase),
            SwaggerDocPaths.ApiInterna =>
                path.StartsWith("api/v1", StringComparison.OrdinalIgnoreCase)
                || path.StartsWith("api/conversions", StringComparison.OrdinalIgnoreCase)
                || path.StartsWith("api/voice", StringComparison.OrdinalIgnoreCase),
            SwaggerDocPaths.Web => path.StartsWith("api/web", StringComparison.OrdinalIgnoreCase),
            _ => false
        };
    });

    c.AddPortalOpenApi();
});

var jwtSecret = builder.Configuration["WebAuth:JwtSecret"];
if (builder.Environment.IsDevelopment() && string.IsNullOrWhiteSpace(jwtSecret))
    jwtSecret = DefaultWebJwtSecret;

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        o.Events = new JwtBearerEvents
        {
            OnMessageReceived = context =>
            {
                // Browser WebSocket transport cannot set Authorization headers.
                // Accept query tokens ONLY for this hub; never log its query string.
                if (context.Request.Path.StartsWithSegments("/api/voice/realtime/hub")
                    && context.Request.Query.TryGetValue("access_token", out var token))
                    context.Token = token;
                return Task.CompletedTask;
            }
        };
        o.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ClockSkew = TimeSpan.Zero,
            ValidateIssuerSigningKey = true,
            ValidIssuer = builder.Configuration["WebAuth:Issuer"] ?? "MdwConteudos",
            ValidAudience = builder.Configuration["WebAuth:Audience"] ?? "MdwConteudos.Web",
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecret ?? "")),
            RoleClaimType = System.Security.Claims.ClaimTypes.Role
        };
    });
builder.Services.AddAuthorization();
builder.Services.Configure<StudioDraftOptions>(builder.Configuration.GetSection("StudioDrafts"));
builder.Services.AddScoped<StudioDraftService>();
builder.Services.AddSingleton<StudioJsonReviews>();
builder.Services.AddDataProtection();
builder.Services.AddSingleton<StudioChoices>();
builder.Services.Configure<RealtimeVoiceOptions>(builder.Configuration.GetSection("RealtimeVoice"));
builder.Services.AddSingleton<RealtimeVoiceManager>();
builder.Services.AddSignalR(o =>
{
    o.MaximumReceiveMessageSize = 8 * 1024;
    o.MaximumParallelInvocationsPerClient = 1;
    o.EnableDetailedErrors = false;
});

var app = builder.Build();
ProductionSecurity.Validate(app);
HomologacaoGuard.Validate(app);
if (args.Contains("--migrate-ia-consumo", StringComparer.Ordinal))
{
    using var migrationScope = app.Services.CreateScope();
    await IaConsumptionSchema.MigrateAsync(migrationScope.ServiceProvider.GetRequiredService<IFirebirdConnectionFactory>());
    app.Logger.LogInformation("Histórico central de consumo de IA preparado. Nenhuma chamada a provedor foi executada.");
    return;
}
if (args.Contains("--migrate-assistente-universal-code", StringComparer.Ordinal))
{
    using var scope = app.Services.CreateScope();
    var filled = await AssistenteCodigoUniversalSchema.MigrateAsync(
        scope.ServiceProvider.GetRequiredService<IFirebirdConnectionFactory>(),
        scope.ServiceProvider.GetRequiredService<IAssistantFirebirdConnectionFactory>(),
        app.Configuration["PublicacaoAssistente:SourceKey"] ?? "");
    app.Logger.LogInformation("[Migration] Codigos universais preenchidos no Assistente: {Count}", filled);
    return;
}
if (args.Contains("--migrate-chatfast", StringComparer.Ordinal))
{
    using var migrationScope = app.Services.CreateScope();
    await ChatfastSchema.MigrateAsync(migrationScope.ServiceProvider.GetRequiredService<IFirebirdConnectionFactory>());
    app.Logger.LogInformation("Schema ChatFast preparado. Nenhum fluxo externo foi ativado.");
    return;
}
if (args.Contains("--migrate-database", StringComparer.Ordinal))
{
    using var migrationScope = app.Services.CreateScope();
    await DatabaseMigrations.RunAsync(migrationScope.ServiceProvider, app.Logger);
    return;
}
if (args.Contains("--migrate-evaluations", StringComparer.Ordinal))
{
    using var evaluationScope = app.Services.CreateScope();
    await AvaliacaoSchema.MigrateAsync(evaluationScope.ServiceProvider.GetRequiredService<IFirebirdConnectionFactory>());
    await evaluationScope.ServiceProvider.GetRequiredService<IPermissionService>().EnsureSchemaAsync();
    return;
}
if (args.Contains("--migrate-report-module-icons", StringComparer.Ordinal))
{
    using var iconScope = app.Services.CreateScope();
    await ModuloRelatorioIcone.MigrateAsync(iconScope.ServiceProvider.GetRequiredService<IFirebirdConnectionFactory>());
    return;
}
if (args.Contains("--migrate-package-icons", StringComparer.Ordinal))
{
    using var iconScope = app.Services.CreateScope();
    await MdwConteudos.Api.Modules.Cadastros.PacoteIcone.MigrateAsync(iconScope.ServiceProvider.GetRequiredService<IFirebirdConnectionFactory>());
    return;
}
using (var scope = app.Services.CreateScope())
{
    var permissions = scope.ServiceProvider.GetRequiredService<IPermissionService>();
    if (args.Contains("--migrate-permissions", StringComparer.Ordinal))
    {
        await permissions.EnsureSchemaAsync();
        return;
    }
    if (app.Environment.IsProduction()) await permissions.ValidateSchemaAsync();
    else await permissions.EnsureSchemaAsync();
}
{
    using var auditScope = app.Services.CreateScope();
    await AuditSchema.ValidateAsync(auditScope.ServiceProvider.GetRequiredService<IFirebirdConnectionFactory>());
    await OrcamentoSchema.ValidateAsync(auditScope.ServiceProvider.GetRequiredService<IFirebirdConnectionFactory>());
}
await HomologacaoTestUser.EnsureAsync(app);
app.UseForwardedHeaders();
if (app.Environment.IsProduction())
{
    app.UseExceptionHandler(handler => handler.Run(async context =>
    {
        context.Response.StatusCode = 500;
        await context.Response.WriteAsJsonAsync(new { success = false, error = "Erro interno", message = "Não foi possível concluir a operação.", traceId = context.TraceIdentifier });
    }));
}
app.UseRouting();
app.UseCors();
app.UseRequestTimeouts();
var migrationRoot = MigrationRootResolver.ResolveMigrationRoot(builder.Configuration, builder.Environment.ContentRootPath);
var staticDir = MigrationRootResolver.StaticRoot(migrationRoot);
if (Directory.Exists(staticDir))
{
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(staticDir),
        RequestPath = "/static"
    });
}
// Compatibilidade para assets do Flask pai, sem depender do nome da pasta da migração.
var legacyRoot = MigrationRootResolver.ResolveLegacyRoot(
    builder.Configuration,
    migrationRoot,
    builder.Environment.ContentRootPath);
var legacyStaticDir = legacyRoot is null ? null : Path.Combine(legacyRoot, "static");
if (legacyStaticDir is not null && Directory.Exists(legacyStaticDir))
{
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(legacyStaticDir),
        RequestPath = "/static-legacy"
    });
}
app.UseAuthentication();
app.UseMiddleware<AuditMiddleware>();
app.UseRateLimiter();
app.UseMiddleware<ApiPartnerJwtMiddleware>();
app.UseAuthorization();
app.UseMiddleware<StudioConcurrencyMiddleware>();
app.UseMiddleware<DocumentationAccessMiddleware>();
app.UseMiddleware<HomologacaoEffectsMiddleware>();
app.UseSwagger(options => options.OpenApiVersion = OpenApiSpecVersion.OpenApi3_0);
app.UseSwaggerUI(c =>
{
    c.DocumentTitle = "MDW Conteúdos — Documentação API";
    c.RoutePrefix = "swagger";
    c.SwaggerEndpoint($"/swagger/{SwaggerDocPaths.Parceiros}/swagger.json", "API Parceiros (JWT)");
    c.DisplayRequestDuration();
    c.SupportedSubmitMethods(
        Swashbuckle.AspNetCore.SwaggerUI.SubmitMethod.Get,
        Swashbuckle.AspNetCore.SwaggerUI.SubmitMethod.Post);
});
app.MapGet("/apiconteudos/docs", () => Results.Redirect(
    app.Configuration["Documentation:PortalUrl"] ?? "http://localhost:3000/apiconteudos/docs"));
app.MapGet("/api/documentacao/contexto", () => Results.Ok(new
{
    environment = app.Environment.EnvironmentName,
    allowWrites = app.Environment.IsEnvironment("Homologacao") && app.Configuration.GetValue<bool>("Documentation:AllowWrites"),
    instanceId = app.Configuration["Documentation:InstanceId"] ?? ""
}));
app.MapControllers();
app.MapHub<RealtimeVoiceHub>("/api/voice/realtime/hub", o =>
{
    o.CloseOnAuthenticationExpiration = true;
    o.Transports = Microsoft.AspNetCore.Http.Connections.HttpTransportType.WebSockets;
});
ProductionSecurity.MapHealth(app);
app.Run();

static string? FirstNonEmpty(params string?[] values)
{
    foreach (var v in values)
        if (!string.IsNullOrWhiteSpace(v)) return v;
    return null;
}
