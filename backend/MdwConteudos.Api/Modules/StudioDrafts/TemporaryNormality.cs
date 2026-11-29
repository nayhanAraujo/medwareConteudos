using System.Text.Json;
using System.Text.Json.Nodes;
using ConversorHtml.Domain.Models;
using MdwConteudos.Api.Modules.FormulasModelos;

namespace MdwConteudos.Api.Modules.StudioDrafts;

public static class TemporaryNormality
{
    private sealed record Entry(string Token, int? Code, JsonObject Original, StudioNormality Setting);
    private static readonly string[] Keys = ["referenciaNormalidade","normalidades","normalidade","classificacoes","comentario"];
    private static Entry? Read(VoiceSession session,string id) => session.NormalitySettings.TryGetValue(id,out var json)
        ? JsonSerializer.Deserialize<Entry>(json,StudioDocumentEditor.Json) : null;
    public static int? Binding(VoiceSession session,string id) => Read(session,id)?.Code;
    public static StudioNormality? Setting(VoiceSession session,string id) => Read(session,id)?.Setting;
    private static JsonObject Find(JsonObject root,string id) => root["camposScript"]!.AsArray().OfType<JsonObject>()
        .FirstOrDefault(f => f["tipo"]?.ToString()=="numero" && f["id"]?.ToString()==id) ?? throw new StudioException(409,"A medida mudou. Reveja o modelo.");
    public static void Apply(VoiceSession session,string id,int? code,StudioNormality? setting,IReadOnlyList<VariavelOpcao> catalog)
    {
        var root=JsonNode.Parse(session.CamposScriptJson)!.AsObject();
        var field=Find(root,id);
        var token=field["nome"]?.ToString() ?? "";
        var previous=Read(session,id);
        if(previous!=null && previous.Token!=token) throw new StudioException(409,"O campo foi substituído.");
        var original=previous?.Original ?? new JsonObject(field.Where(p=>Keys.Contains(p.Key)).Select(p=>KeyValuePair.Create(p.Key,p.Value?.DeepClone())));
        string? encoded=null;
        if(setting!=null)
        {
            var resolved=StudioNormalities.Resolve(setting,catalog.FirstOrDefault(v=>v.CodVariavel==code)?.Referencias);
            StudioNormalities.WriteJson(field,resolved);
            encoded=JsonSerializer.Serialize(new Entry(token,code,original,setting),StudioDocumentEditor.Json);
        }
        else
        {
            foreach(var key in Keys) field.Remove(key);
            foreach(var pair in original) field[pair.Key]=pair.Value?.DeepClone();
        }
        var after=root.ToJsonString();
        session.NormalityUndo=(session.CamposScriptJson,new(session.NormalitySettings),session.ImportedRevision+1);
        if(encoded==null) session.NormalitySettings.Remove(id); else session.NormalitySettings[id]=encoded;
        session.CamposScriptJson=after; session.ImportedRevision++;
    }
    public static string Export(VoiceSession session,IReadOnlyList<VariavelOpcao> catalog)
    {
        var root=JsonNode.Parse(session.CamposScriptJson)!.AsObject();
        foreach(var id in session.NormalitySettings.Keys)
        {
            var field=root["camposScript"]!.AsArray().OfType<JsonObject>().FirstOrDefault(f=>f["id"]?.ToString()==id);
            var entry=Read(session,id)!;
            if(field==null || field["nome"]?.ToString()!=entry.Token) continue;
            StudioNormalities.WriteJson(field, StudioNormalities.Resolve(entry.Setting,catalog.FirstOrDefault(v=>v.CodVariavel==entry.Code)?.Referencias));
        }
        return root.ToJsonString();
    }
}
