using System.Security.Claims;
using System.Text.Json;
using System.Text.RegularExpressions;
using ConversorHtml.Application.Interfaces;
using Microsoft.AspNetCore.Authorization;
using Dapper;
using MdwConteudos.Api.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using MdwConteudos.Api.Modules.FormulasModelos;
using MdwConteudos.Api.Modules.Permissions;

namespace MdwConteudos.Api.Modules.StudioDrafts;

[Authorize, ApiController, StudioErrors, RequirePermission("studio","visualizar")]
[Route("api/studio/assistente/{id:guid}")]
public sealed class StudioAssistantController(StudioDraftService drafts, IFirebirdConnectionFactory database,
    IConfiguration configuration) : ControllerBase
{
    private int Owner => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);
    private static readonly SemaphoreSlim Gate = new(1);
    private string Folder => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Medware","Studio","Conversas",Owner.ToString());
    public record Archive(Guid Version, JsonElement Threads);

    [HttpGet]
    public async Task<IActionResult> Load(Guid id,CancellationToken ct)
    {
        await drafts.Get(id.ToString(),Owner,ct);
        await using var connection=await database.OpenConnectionAsync(ct);
        var record=await connection.QuerySingleOrDefaultAsync<ChatRow>(new CommandDefinition(
            "SELECT C.VERSAO,C.CONVERSAS FROM STUDIOCONVERSA C JOIN STUDIORASCUNHO R ON R.CODRASCUNHO=C.CODRASCUNHO WHERE C.CODRASCUNHO=@work AND R.CODUSUARIO=@owner",
            new {work=id.ToString(),owner=Owner},cancellationToken:ct));
        return Ok(new Archive(record==null?Guid.Empty:Guid.Parse(record.Versao),
            JsonSerializer.Deserialize<JsonElement>(record?.Conversas ?? "[]")));
    }
    private sealed class ChatRow
    {
        public string Versao {get;set;}="";
        public string Conversas {get;set;}="";
    }

    [HttpPost,RequestSizeLimit(2_000_000)]
    public async Task<IActionResult> Save(Guid id,Archive archive,CancellationToken ct)
    {
        await drafts.Get(id.ToString(),Owner,ct);
        if(archive.Threads.ValueKind!=JsonValueKind.Array || archive.Threads.EnumerateArray().Any(t=>
            t.ValueKind!=JsonValueKind.Object || !t.TryGetProperty("title",out var title) || title.ValueKind!=JsonValueKind.String ||
            !t.TryGetProperty("messages",out var messages) || messages.ValueKind!=JsonValueKind.Array))
            return BadRequest();
        await using var connection=await database.OpenConnectionAsync(ct);
        using var tx=connection.BeginTransaction();
        var work=id.ToString();
        var locked=await connection.ExecuteScalarAsync<string>(new CommandDefinition(
            "SELECT CODRASCUNHO FROM STUDIORASCUNHO WHERE CODRASCUNHO=@work AND CODUSUARIO=@owner WITH LOCK",
            new {work,owner=Owner},tx,cancellationToken:ct));
        if(locked==null) return NotFound();
        var current=await connection.ExecuteScalarAsync<string>(new CommandDefinition(
            "SELECT VERSAO FROM STUDIOCONVERSA WHERE CODRASCUNHO=@work",new {work},tx,cancellationToken:ct));
        if((current==null?Guid.Empty:Guid.Parse(current))!=archive.Version)
            return Conflict(new {message="Conversa alterada em outra janela. Reabra o trabalho antes de continuar."});
        var version=Guid.NewGuid();
        var sql=current==null
            ? "INSERT INTO STUDIOCONVERSA(CODRASCUNHO,VERSAO,CONVERSAS,DTHRCRIACAO,DTHRULTMODIFICACAO) VALUES(@work,@stamp,@body,@now,@now)"
            : "UPDATE STUDIOCONVERSA SET VERSAO=@stamp,CONVERSAS=@body,DTHRULTMODIFICACAO=@now WHERE CODRASCUNHO=@work";
        await connection.ExecuteAsync(new CommandDefinition(sql,new {work,stamp=version.ToString(),body=new FirebirdTextBlob(archive.Threads.GetRawText()),now=DateTime.UtcNow},tx,cancellationToken:ct));
        tx.Commit();
        return Ok(new {version});
    }
    private static readonly Regex Sensitive=new(
        @"@|https?://|\d{6}|\d{2,3}[./-]\d{2,3}[./-]\d{2,4}|senha|token|cpf|prontu[aá]rio|api.key|credencial|bearer|password|paciente\s*[:=]|[a-z0-9_-]{36,}",
        RegexOptions.IgnoreCase|RegexOptions.CultureInvariant,TimeSpan.FromMilliseconds(100));
    private static string SafeLabel(string? value) =>
        string.IsNullOrWhiteSpace(value) || Sensitive.IsMatch(value) ? "[campo]" : value;
    public record Question(string Instruction,long Revision,string? ItemId,string? Previous);
    [HttpPost("proposta"),RequirePermission("studio","voz"),EnableRateLimiting("studio")]
    public async Task<IActionResult> Plan(Guid id, Question question,[FromServices] IVoiceLaudoService planner,
        [FromServices] IFormulasModelosService models,CancellationToken ct)
    {
        var draft=await drafts.Get(id.ToString(),Owner,ct);
        if(draft.Revision!=question.Revision || draft.Archived) throw new StudioException(409,"Confira a revisão atual.");
        var text=question.Instruction;
        if(string.IsNullOrWhiteSpace(text) || text.Length>1200 || question.Previous?.Length>1200 ||
            Sensitive.IsMatch(text+" "+question.Previous))
            throw new StudioException(400,"Use apenas nomes de medidas e instruções estruturais.");
        var catalog=await models.ListVariaveisAsync(ct);
        var boundCodes=draft.Document.Secoes.SelectMany(s=>s.Itens).Select(i=>i.CodVariavel).ToHashSet();
        var structure=draft.Document.Secoes.Select(s=>new {s.Id,Nome=SafeLabel(s.Nome),s.Coluna,
            itens=s.Itens.Select(i=>new {i.Id,i.CodVariavel,selecionado=i.Id==question.ItemId})});
        var options=catalog.Where(v=>boundCodes.Contains(v.CodVariavel)
            || !string.IsNullOrWhiteSpace(v.Nome) && text.Contains(v.Nome,StringComparison.OrdinalIgnoreCase)).Select(v=>new {v.CodVariavel,Nome=SafeLabel(v.Nome)});
        var limit=configuration.GetValue<int?>($"StudioDrafts:ChatPorDia:{Owner}") ??
            configuration.GetValue("StudioDrafts:ChatPorDia:Padrao",100);
        Directory.CreateDirectory(Folder);
        await Gate.WaitAsync(ct);
        try
        {
            var path=Path.Combine(Folder,"uso-"+DateTime.UtcNow.ToString("yyyyMMdd"));
            var used=System.IO.File.Exists(path)?int.Parse(await System.IO.File.ReadAllTextAsync(path,ct)):0;
            if(used>=limit) throw new StudioException(429,"Limite diário de propostas do chat atingido.");
            await System.IO.File.WriteAllTextAsync(path,(used+1).ToString(),ct);
        }
        finally { Gate.Release(); }
        if(planner is not ConversorHtml.Application.Services.CursorVoiceLaudoService cursor)
            throw new StudioException(503,"O provedor de conversa está indisponível.");
        VoiceStructurePlan plan;
        try
        {
            plan=await cursor.ChatAsync(new {document=new {secoes=structure},catalog=options,transcript=text,previous=question.Previous},ct);
        }
        catch(Exception e) when(e is not OperationCanceledException)
        {
            throw new StudioException(502,"A IA não respondeu. As consultas locais continuam disponíveis.");
        }
        if(plan.Commands is {Count:0})
            return Ok(new {answer=plan.Summary,commands=Array.Empty<object>()});
        if(plan.Commands is not {Count: >0 and <=20}) throw new StudioException(400,"Informe a medida, a seção e a alteração desejada.");
        var commands=plan.Commands.Select(call=>{
            var (type,payload)=StudioRealtimeAdapter.Map(call.Name,call.Arguments);
            if(type is not ("createSection" or "editSection" or "moveItem" or "addMeasures" or "rename"))
                throw new StudioException(400,"Use os comandos do editor para essa operação.");
            return new DraftCommand(Guid.NewGuid().ToString(),draft.Revision,type,JsonSerializer.SerializeToElement(payload));
        }).ToArray();
        var validation=commands.Length==1 ? commands[0] : new DraftCommand(Guid.NewGuid().ToString(),
            draft.Revision,"batch",JsonSerializer.SerializeToElement(new {commands},StudioDocumentEditor.Json));
        StudioDocumentEditor.Apply(draft.Document,validation,catalog);
        return Ok(new {commands,answer=plan.Summary});
    }
}
