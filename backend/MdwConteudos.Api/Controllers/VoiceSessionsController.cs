using ConversorHtml.Application;
using ConversorHtml.Application.Dtos;
using ConversorHtml.Application.Interfaces;
using ConversorHtml.Domain.Enums;
using ConversorHtml.Domain.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Security.Claims;
using MdwConteudos.Api.Modules.Permissions;
using MdwConteudos.Api.Modules.FormulasModelos;
using MdwConteudos.Api.Modules.StudioDrafts;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.RateLimiting;

namespace MdwConteudos.Api.Controllers;

[ApiController]
[Authorize(AuthenticationSchemes = JwtBearerDefaults.AuthenticationScheme)]
[RequirePermission("studio", "visualizar")]
[RequirePermission("studio", "voz")]
[Route("api/voice")]
public class VoiceSessionsController : ControllerBase
{
    private static readonly string[] AllowedImageTypes =
    [
        "image/jpeg", "image/jpg", "image/png", "image/webp", "image/bmp", "image/gif"
    ];

    private static readonly string[] AllowedAudioTypes =
    [
        "audio/webm", "audio/wav", "audio/x-wav", "audio/mpeg", "audio/mp3", "audio/ogg"
    ];

    private const long MaxImageSize = 10 * 1024 * 1024;
    private const long MaxAudioSize = 25 * 1024 * 1024;

    private readonly IVoiceSessionStore _store;
    private readonly IVoiceLaudoService _voiceService;
    private readonly ITranscriptionService _transcriptionService;
    private readonly ILaudosUxHtmlValidator _htmlValidator;
    private readonly ILaudosUxModoTextoValidator _modoTextoValidator;
    private readonly IConfiguration _configuration;
    private readonly ILogger<VoiceSessionsController> _logger;

    public VoiceSessionsController(
        IVoiceSessionStore store,
        IVoiceLaudoService voiceService,
        ITranscriptionService transcriptionService,
        ILaudosUxHtmlValidator htmlValidator,
        ILaudosUxModoTextoValidator modoTextoValidator,
        IConfiguration configuration,
        ILogger<VoiceSessionsController> logger)
    {
        _store = store;
        _voiceService = voiceService;
        _transcriptionService = transcriptionService;
        _htmlValidator = htmlValidator;
        _modoTextoValidator = modoTextoValidator;
        _configuration = configuration;
        _logger = logger;
    }

    [HttpPost("sessions")]
    [EnableRateLimiting("studio")]
    [RequestSizeLimit(MaxImageSize)]
    public async Task<ActionResult<VoiceSessionResponseDto>> CreateSession(
        [FromForm] string? mode,
        IFormFile? image,
        CancellationToken cancellationToken,
        [FromForm] int? modeloId = null)
    {
        var ownerUserId = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (User.Identity?.IsAuthenticated != true || string.IsNullOrWhiteSpace(ownerUserId))
            return Unauthorized();
        _store.RemoveExpired();

        var sessionMode = Enum.TryParse<VoiceSessionMode>(mode, ignoreCase: true, out var parsed)
            ? parsed
            : VoiceSessionMode.FromScratch;
        if (sessionMode == VoiceSessionMode.FromJson) return BadRequest(new { message = "Utilize a importação de JSON com revisão e confirmação." });

        if (sessionMode == VoiceSessionMode.FromImage && (image is null || image.Length == 0))
        {
            return BadRequest(new { message = "Modo FromImage requer upload de imagem." });
        }

        var ttlMinutes = _configuration.GetValue("Voice:SessionTtlMinutes", 120);
        var now = DateTime.UtcNow;
        var session = new VoiceSession
        {
            Id = Guid.NewGuid(),
            OwnerUserId = ownerUserId,
            Mode = sessionMode,
            CamposScriptJson = "{\"camposScript\":[]}",
            CreatedAt = now,
            UpdatedAt = now,
            ExpiresAt = now.AddMinutes(ttlMinutes)
        };
        if(modeloId is { } modelId)
        {
            var models=HttpContext.RequestServices.GetRequiredService<MdwConteudos.Api.Modules.FormulasModelos.IFormulasModelosService>();
            var model=await models.GetModeloAsync(modelId,int.Parse(ownerUserId),cancellationToken);
            if(model is null)return NotFound(new {message="Modelo não encontrado."});
            var generated=await models.GenerateModeloAsync(modelId,int.Parse(ownerUserId),"texto",cancellationToken);
            session.CamposScriptJson=ConversorHtml.Application.Services.ModoTextoToJsonStudioConverter.Convert(generated.Conteudo);session.SourceFileName=model.Nome;
        }

        if (sessionMode == VoiceSessionMode.FromImage && image is not null)
        {
            if (image.Length > MaxImageSize)
            {
                return BadRequest(new { message = "Imagem excede 10MB." });
            }

            if (!AllowedImageTypes.Contains(image.ContentType, StringComparer.OrdinalIgnoreCase))
            {
                return BadRequest(new { message = $"Tipo de imagem não suportado: {image.ContentType}" });
            }

            session.SourceFileName = image.FileName;
            await using var stream = image.OpenReadStream();
            session.CamposScriptJson = await _voiceService.BootstrapFromImageAsync(stream, image.FileName, cancellationToken);
        }

        _store.Create(session);
        return Ok(MapSession(session));
    }

    [HttpGet("sessions/{id:guid}")]
    public ActionResult<VoiceSessionResponseDto> GetSession(Guid id)
    {
        _store.RemoveExpired();
        var session = GetOwnedSession(id);
        if (session is null)
        {
            return NotFound(new { message = "Sessão não encontrada ou expirada." });
        }

        return Ok(MapSession(session));
    }

    [HttpPost("sessions/{id:guid}/utterance")]
    [EnableRateLimiting("studio")]
    public async Task<ActionResult<VoiceUtteranceResponseDto>> ApplyUtterance(
        Guid id,
        [FromBody] VoiceUtteranceRequestDto request,
        CancellationToken cancellationToken)
    {
        _store.RemoveExpired();
        var session = GetOwnedSession(id);
        if (session is null)
        {
            return NotFound(new { message = "Sessão não encontrada ou expirada." });
        }

        if (string.IsNullOrWhiteSpace(request.Transcript))
        {
            return BadRequest(new { message = "Transcript vazio." });
        }

        if (HttpContext.RequestServices?.GetService<MdwConteudos.Api.Modules.RealtimeVoice.RealtimeVoiceManager>()?.IsActive(id) == true)
            return Conflict(new { message = "Pare o modo em tempo real antes de aplicar uma fala pelo modo convencional." });

        try
        {
            var intent = ResolveUtteranceIntent(request.Intent, session);
            var initialRevision = session.ImportedRevision;
            var instruction = request.Transcript.Trim();
            if (request.InteractiveChoices)
            {
                var sourceIds = session.ImportedDocumentJson is not null;
                var document = sourceIds ? ImportedVoiceEditor.Document(session) : StudioVoiceSelection.FromFields(session.CamposScriptJson);
                var selection = request.Selection is { } input
                    ? StudioVoiceSelection.Validate(document, new(input.Revision, input.SectionId, input.ItemId), initialRevision, sourceIds)
                    : null;
                instruction = StudioVoiceSelection.Instruction(instruction, document, selection);
            }
            ConversorHtml.Application.Interfaces.VoiceApplyResult result;
            if (session.ImportedDocumentJson is not null)
            {
                var models = HttpContext.RequestServices.GetRequiredService<MdwConteudos.Api.Modules.FormulasModelos.IFormulasModelosService>();
                var catalog = await models.ListVariaveisAsync(cancellationToken);
                var revision = session.ImportedRevision;
                var plan = await _voiceService.PlanStructureAsync(MdwConteudos.Api.Modules.StudioDrafts.ImportedVoiceEditor.Document(session),
                    catalog.Select(v => new { v.CodVariavel, v.Nome, v.Sigla, v.Unidade, v.Grupo }), instruction, cancellationToken);
                if (plan.MeasureQuery is { } query)
                {
                    if (!request.InteractiveChoices) return Conflict(new { message = "A medida precisa de confirmação. Repita com o nome completo ou use a edição guiada." });
                    return Conflict(StudioMeasureQueries.Review(HttpContext.RequestServices.GetRequiredService<StudioChoices>(), query,
                        id.ToString(), int.Parse(session.OwnerUserId), revision, catalog, ImportedVoiceEditor.Document(session).Secoes));
                }
                result = MdwConteudos.Api.Modules.StudioDrafts.ImportedVoiceEditor.Apply(session, plan, revision, catalog);
            }
            else
            {
                if (request.InteractiveChoices && _voiceService is ConversorHtml.Application.Services.CursorVoiceLaudoService)
                {
                    var document = System.Text.Json.Nodes.JsonNode.Parse(session.CamposScriptJson)!;
                    var catalog = await HttpContext.RequestServices.GetRequiredService<IFormulasModelosService>().ListVariaveisAsync(cancellationToken);
                    var plan = await _voiceService.PlanStructureAsync(document, catalog.Select(v => new { v.CodVariavel, v.Nome, v.Sigla, v.Unidade, v.Grupo }),
                        instruction, cancellationToken);
                    if (plan.MeasureQuery is { } query)
                    {
                        var sections = document["camposScript"]!.AsArray().OfType<System.Text.Json.Nodes.JsonObject>()
                            .Where(field => StudioJsonImport.Text(field, "tipo") == "etiqueta" && field["id"] is not null)
                            .Select(field => new StudioSection(field["id"]!.ToString(), StudioJsonImport.Text(field, "descricao"), StudioJsonImport.Number(field, "coluna", 1), [])).ToArray();
                        return Conflict(StudioMeasureQueries.Review(HttpContext.RequestServices.GetRequiredService<StudioChoices>(), query,
                            id.ToString(), int.Parse(session.OwnerUserId), initialRevision, catalog, sections));
                    }
                }
                result = await _voiceService.ApplyUtteranceAsync(session, instruction, intent, cancellationToken);
            }
            if (session.ImportedDocumentJson is null)
            {
                var models = HttpContext.RequestServices?.GetService<MdwConteudos.Api.Modules.FormulasModelos.IFormulasModelosService>();
                var catalog = models is null ? [] : await models.ListVariaveisAsync(cancellationToken);
                MdwConteudos.Api.Modules.StudioDrafts.StudioDependencyGuard.EnsureVoice(session.CamposScriptJson, result.CamposScriptJson, catalog);
            }
            // Nunca grave uma resposta inválida ou vazia sobre um laudo existente.
            using (var model = System.Text.Json.JsonDocument.Parse(result.CamposScriptJson))
            {
                if (model.RootElement.ValueKind != System.Text.Json.JsonValueKind.Object
                    || !model.RootElement.TryGetProperty("camposScript", out var fields)
                    || fields.ValueKind != System.Text.Json.JsonValueKind.Array
                    || (!IsEmptyModel(session.CamposScriptJson) && fields.GetArrayLength() == 0))
                {
                    throw new InvalidOperationException("O processamento retornou um modelo inválido ou vazio. O laudo anterior foi preservado.");
                }
            }
            lock (session.EditGate)
            {
                if (request.InteractiveChoices && session.ImportedDocumentJson is null && initialRevision != session.ImportedRevision)
                    return Conflict(new { message = "O modelo mudou durante a gravação. Confira a versão atual e aplique novamente." });
                if (session.ImportedDocumentJson is null) { session.CamposScriptJson = result.CamposScriptJson; session.ImportedRevision++; }
                session.TranscriptHistory.Add(new VoiceTranscriptEntry
                {
                    At = DateTime.UtcNow,
                    Transcript = request.Transcript.Trim(),
                    SttSource = request.SttSource,
                    Summary = result.Summary
                });
                _store.Update(session);
            }

            return Ok(new VoiceUtteranceResponseDto
            {
                Revision = result.Revision ?? session.ImportedRevision,
                DocumentHash = result.DocumentHash ?? MdwConteudos.Api.Modules.StudioDrafts.StudioDraftService.Hash(result.CamposScriptJson),
                CamposScriptJson = result.CamposScriptJson,
                Summary = result.Summary,
                Warnings = result.Warnings.ToList()
            });
        }
        catch (MdwConteudos.Api.Modules.StudioDrafts.MeasureInUseException ex)
        {
            return Conflict(new {code = ex.Code, message = ex.Message, details = ex.Details});
        }
        catch (MdwConteudos.Api.Modules.StudioDrafts.StudioException ex)
        {
            return StatusCode(ex.Status, new { message = ex.Message });
        }
        catch (Exception ex)
        {
            if (session.ImportedDocumentJson is not null) _logger.LogWarning("Falha na edição estruturada session={SessionId} type={ErrorType}", id, ex.GetType().Name);
            else _logger.LogError(ex, "Falha ao aplicar utterance na sessão {SessionId}", id);
            return StatusCode(StatusCodes.Status502BadGateway, new { message = "Não foi possível aplicar a fala. O laudo anterior foi preservado. Tente novamente.", traceId = HttpContext.TraceIdentifier });
        }
    }

    [HttpPost("sessions/{id:guid}/generate")]
    [EnableRateLimiting("studio")]
    public async Task<ActionResult<ConversionResponseDto>> Generate(
        Guid id,
        [FromBody] VoiceGenerateRequestDto request,
        CancellationToken cancellationToken)
    {
        _store.RemoveExpired();
        var session = GetOwnedSession(id);
        if (session is null)
        {
            return NotFound(new { message = "Sessão não encontrada ou expirada." });
        }

        var format = ConversionFormatParser.Parse(request.Format);
        if (session.ImportedDocumentJson is not null && format != ConversionOutputFormat.JsonStudio)
            return BadRequest(new { message = "Este modelo importado só pode ser baixado como JSON completo; TXT e HTML perderiam componentes." });

        try
        {
            if (format == ConversionOutputFormat.JsonStudio)
            {
                if (IsEmptyModel(session.CamposScriptJson))
                    return BadRequest(new { message = "Gere um modelo com campos antes de exportar o JSON Studio." });

                var imported = session.ImportedDocumentJson is null ? null : ImportedVoiceEditor.Document(session);
                var needCatalog = imported?.Secoes.SelectMany(s=>s.Itens).Any(i=>i.Normality?.Origem=="referencia")==true || session.NormalitySettings.Count>0;
                IReadOnlyList<VariavelOpcao> current = needCatalog ? await HttpContext.RequestServices.GetRequiredService<IFormulasModelosService>().ListVariaveisAsync(cancellationToken) : [];
                string output;
                lock(session.EditGate)
                    output = imported!=null ? StudioJsonImport.Export(imported,current)
                        : session.NormalitySettings.Count>0 ? TemporaryNormality.Export(session,current) : session.CamposScriptJson;
                using var model = System.Text.Json.JsonDocument.Parse(output);
                return Ok(new ConversionResponseDto
                {
                    Format = format,
                    Text = System.Text.Json.JsonSerializer.Serialize(model.RootElement, new System.Text.Json.JsonSerializerOptions { WriteIndented = true }),
                    SourceFileName = session.SourceFileName ?? "laudo-voz",
                    ConvertedAt = DateTime.UtcNow,
                    Provider = "VoiceSession",
                    Validation = new ValidationResponseDto { IsValid = true, Errors = [], Warnings = [] }
                });
            }

            if (session.NormalitySettings.Count > 0) return BadRequest(new { message="Escolha JSON Studio para preservar as normalidades personalizadas desta sessão." });
            var exported = await _voiceService.ExportAsync(session, format, cancellationToken);
            var validation = format == ConversionOutputFormat.ModoTexto
                ? _modoTextoValidator.Validate(exported.Content)
                : _htmlValidator.Validate(exported.Content);

            var response = new ConversionResponseDto
            {
                Format = format,
                SourceFileName = session.SourceFileName ?? "laudo-voz",
                ConvertedAt = DateTime.UtcNow,
                Provider = _voiceService.GetType().Name.Replace("VoiceLaudoService", "", StringComparison.Ordinal),
                Validation = new ValidationResponseDto
                {
                    IsValid = validation.IsValid,
                    Errors = validation.Errors,
                    Warnings = validation.Warnings
                }
            };

            if (format == ConversionOutputFormat.ModoTexto)
            {
                response.Text = exported.Content;
            }
            else
            {
                response.Html = exported.Content;
            }

            return Ok(response);
        }
        catch (StudioException ex)
        {
            return StatusCode(ex.Status, new { message = ex.Message });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Falha ao gerar laudo da sessão {SessionId}", id);
            return StatusCode(StatusCodes.Status502BadGateway, new { message = ex.Message });
        }
    }

    [HttpPost("transcribe")]
    [EnableRateLimiting("studio")]
    [RequestSizeLimit(MaxAudioSize)]
    public async Task<ActionResult<TranscribeResponseDto>> Transcribe(IFormFile? audio, CancellationToken cancellationToken)
    {
        if (audio is null || audio.Length == 0)
        {
            return BadRequest(new { message = "Áudio não enviado." });
        }

        if (audio.Length > MaxAudioSize)
        {
            return BadRequest(new { message = "Áudio excede 25MB." });
        }

        if (!AllowedAudioTypes.Contains(audio.ContentType, StringComparer.OrdinalIgnoreCase))
        {
            return BadRequest(new { message = $"Tipo de áudio não suportado: {audio.ContentType}" });
        }

        try
        {
            await using var stream = audio.OpenReadStream();
            var transcript = await _transcriptionService.TranscribeAsync(stream, audio.ContentType, cancellationToken);
            return Ok(new TranscribeResponseDto { Transcript = transcript });
        }
        catch (InvalidOperationException ex)
        {
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = ex.Message });
        }
    }

    private VoiceSession? GetOwnedSession(Guid id)
    {
        var ownerUserId = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (User.Identity?.IsAuthenticated != true || string.IsNullOrWhiteSpace(ownerUserId))
            return null;
        var session = _store.Get(id);
        return session is not null && session.OwnerUserId == ownerUserId ? session : null;
    }

    private static VoiceUtteranceIntent ResolveUtteranceIntent(VoiceUtteranceIntent requested, VoiceSession session)
    {
        // Do zero (sem imagem/bootstrap): sempre criar modelo, nunca editar vazio
        if (IsEmptyModel(session.CamposScriptJson))
        {
            return VoiceUtteranceIntent.Build;
        }

        // Parar outra gravação não deve reconstruir nem substituir o modelo aberto.
        return VoiceUtteranceIntent.Edit;
    }

    private static bool IsEmptyModel(string camposScriptJson)
    {
        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(camposScriptJson);
            if (!doc.RootElement.TryGetProperty("camposScript", out var arr) || arr.ValueKind != System.Text.Json.JsonValueKind.Array)
            {
                return true;
            }

            return arr.GetArrayLength() == 0;
        }
        catch
        {
            return true;
        }
    }

    private static VoiceSessionResponseDto MapSession(VoiceSession session) => new()
    {
        DocumentHash = MdwConteudos.Api.Modules.StudioDrafts.StudioDraftService.Hash(session.ImportedDocumentJson??session.CamposScriptJson),
        Dependencies = session.ImportedDocumentJson is not null ? MdwConteudos.Api.Modules.StudioDrafts.StudioDependencyGuard.Graph(MdwConteudos.Api.Modules.StudioDrafts.ImportedVoiceEditor.Document(session),[]) : MdwConteudos.Api.Modules.StudioDrafts.StudioDependencyGuard.VoiceGraph(session.CamposScriptJson,[]),
        IsImported = session.ImportedDocumentJson is not null,
        Revision = session.ImportedRevision,
        Id = session.Id,
        Mode = session.Mode,
        CamposScriptJson = session.CamposScriptJson,
        SourceFileName = session.SourceFileName,
        CreatedAt = session.CreatedAt,
        UpdatedAt = session.UpdatedAt,
        TranscriptHistory = session.TranscriptHistory.Select(e => new VoiceTranscriptEntryDto
        {
            At = e.At,
            Transcript = e.Transcript,
            SttSource = e.SttSource,
            Summary = e.Summary
        }).ToList()
    };
}
