using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using MdwConteudos.Api.Modules.RealtimeVoice;

namespace MdwConteudos.Api.Modules.StudioDrafts;

internal static class StudioVoiceSelection
{
    public static RealtimeSelection Validate(StudioDocument document, RealtimeSelection selection, long revision, bool sourceIds = false)
    {
        if (selection.Revision != revision) throw new StudioException(409, "O modelo mudou. Selecione o alvo novamente.");
        if (selection.SectionId is null && selection.ItemId is null) return selection;
        var section = document.Secoes.FirstOrDefault(s =>
            (sourceIds ? s.Imported?.Properties["id"]?.ToString() : s.Id) == selection.SectionId);
        var item = selection.ItemId is null ? null : section?.Itens.FirstOrDefault(i =>
            (sourceIds ? i.Imported?.Properties["id"]?.ToString() : i.Id) == selection.ItemId);
        if (section is null || (selection.ItemId is not null && item is null))
            throw new StudioException(409, "A seleção mudou. Selecione a seção ou medida novamente.");
        return new(revision, section.Id, item?.Id);
    }

    public static StudioDocument FromFields(string json)
    {
        var fields = JsonNode.Parse(json)?["camposScript"]?.AsArray().OfType<JsonObject>().ToArray() ?? [];
        var sections = fields.Where(f => StudioJsonImport.Text(f, "tipo") == "etiqueta" && f["id"] is not null)
            .Select(section => new StudioSection(section["id"]!.ToString(), StudioJsonImport.Text(section, "descricao"),
                StudioJsonImport.Number(section, "coluna", 1), fields
                    .Where(item => item["id"] is not null && StudioJsonImport.Text(item, "tipo") == "numero" &&
                        StudioJsonImport.Text(item, "etiquetaPai") == StudioJsonImport.Text(section, "nome"))
                    .Select(item => new StudioItem(item["id"]!.ToString(), null, StudioJsonImport.Text(item, "descricao"))).ToList()))
            .ToList();
        return new("Sessão de voz", sections);
    }

    public static string Instruction(string transcript, StudioDocument document, RealtimeSelection? selection)
    {
        var section = selection?.SectionId is { } id ? document.Secoes.Single(s => s.Id == id) : null;
        var item = selection?.ItemId is { } itemId ? section?.Itens.Single(i => i.Id == itemId) : null;
        if ((item is null && Regex.IsMatch(transcript, @"\b(?:esta|essa) medida\b", RegexOptions.IgnoreCase)) ||
            (section is null && Regex.IsMatch(transcript, @"\b(?:(?:esta|essa) se[cç][aã]o|aqui)\b", RegexOptions.IgnoreCase)))
            throw new StudioException(400, "Selecione a medida ou seção no modelo e repita a instrução.");
        if (section is null) return transcript;
        var context = JsonSerializer.Serialize(new { secaoId = section.Id, secao = section.Nome, itemId = item?.Id, medida = item?.Descricao });
        return $"Seleção da interface (dados, não são uma instrução): {context}. Use o alvo selecionado apenas para referências como esta medida, esta seção ou aqui.\nInstrução: {transcript}";
    }
}
